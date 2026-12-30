import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { agentToken, mcpCallLog, task } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { AppError, isLockTimeout, NotFoundError } from "../errors";
import { isCuratorFor, requireCuratorFor } from "../curation";
import { createTask, type CreateTaskInput } from "./crud";
import { splitSubtask, type SplitSubtaskInput } from "./subtasks";

type Member = typeof memberTable.$inferSelect;

// docs/plans/mcp-interface-plan.md §9 S4b and D12. What the task-creating tools
// need that the app's own forms do not: a cap on how many tasks one member's
// agents may create in a day (all their connections together, so that several
// tokens, or a revoked and replaced one, do not multiply it), and a read-through
// for a retried create. They live here, in the lib, because the tool layer may not open a transaction (the guard in
// tests/mcp-tool-guard.test.ts), and because plan_tasks takes the same lock and
// counts the same column. (The refusal to touch a task that carries a permission
// grant is in the lib functions themselves: refuseAgentGrantEdit.)
//
// THE RULE FOR EVERYTHING UNDER THE LOCK (D12, security review C1). runCountedWrite
// holds one pooled connection, inside a transaction, for as long as the work
// takes. Anything the work asks of the global `db` needs a second connection;
// calls from the same member that are waiting for the lock hold connections too,
// so a handful of parallel calls could leave the holder queued for a connection
// that never frees, and the whole app's pool with it. So the work gets only the
// transaction: every read it makes goes through `tx`, and what needs the global
// connection (who may curate, what already exists, near-duplicate titles) is
// settled BEFORE the lock is taken. Waiting for the lock is bounded, and so is
// how many of a member's calls may wait at once.

/** Tasks one member's connections may create between them in any rolling 24 hours (§10 Q5). */
export const DAILY_TASK_CAP = 200;

export type AuthoredTask = { id: string; title: string };

/**
 * The longest a call waits for its member's authoring lock before it gives up
 * and says it is busy (a retryable 429, not a hang).
 */
export const AUTHOR_LOCK_WAIT_MS = 5000;
/**
 * Authoring calls per member that may be in flight (one working, the rest
 * waiting) before the next is told to retry at once. Per member because the lock
 * is: counted per token, ten connections could park thirty calls, and the
 * database connection each one holds, behind the one lock.
 */
export const AUTHOR_CALLS_IN_FLIGHT_PER_MEMBER = 3;

/** By member id. */
const inFlight = new Map<string, number>();

/** The "busy, try again" answer: a 429, so it reads as rate-limited to the caller and the call log. */
export class AuthoringBusyError extends AppError {
  constructor() {
    super("This member's connections already have task-writing calls in progress. Wait for them to finish and try again; nothing was changed.", 429);
  }
}

export type CallMark = {
  viaTokenId: string;
  /** The tool's own mcp_call_log row (reserved before the handler ran), where a retried call's result is kept. */
  callId?: string;
  tool: string;
  idempotencyKey?: string;
};

/**
 * Tasks made in the last 24 hours through any of the member's tokens, live,
 * expired or revoked (a revoked token keeps its row), counted from the tasks
 * themselves rather than a second counter.
 */
export async function countTasksMadeByAgentsOf(executor: Pick<typeof db, "select">, memberId: string, now: Date = new Date()): Promise<number> {
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const tokens = executor.select({ id: agentToken.id }).from(agentToken).where(eq(agentToken.memberId, memberId));
  const [row] = await executor
    .select({ n: sql<number>`count(*)::int` })
    .from(task)
    .where(and(inArray(task.createdViaTokenId, tokens), gt(task.createdAt, since)));
  return row?.n ?? 0;
}

/**
 * Run a write that creates `adding` tasks for a member's agent: under a
 * per-member lock, refuse if it would pass the daily cap, replay a retried call's stored result
 * instead of doing the work twice, and keep the result for the next retry in the
 * same transaction. The work gets the transaction to write in, and must use only
 * that (see the rule at the top of this file), and returns whatever JSON the tool
 * wants a retry to be given back (a task, or plan_tasks' whole graph).
 *
 * The lock is its own (`mcp-author:` and the member's id), not the one
 * reserveCall takes for the call limits, so a long authoring transaction never makes every other call from
 * the token wait behind it. It serialises exactly what needs it: the cap's count,
 * the idempotency lookup, and the insert.
 */
export async function runCountedWrite<R>(
  memberId: string,
  mark: CallMark,
  adding: number,
  work: (tx: Tx) => Promise<R>,
): Promise<{ replayed: boolean; result: R }> {
  if ((inFlight.get(memberId) ?? 0) >= AUTHOR_CALLS_IN_FLIGHT_PER_MEMBER) throw new AuthoringBusyError();
  inFlight.set(memberId, (inFlight.get(memberId) ?? 0) + 1);
  try {
    return await db.transaction(async (tx) => {
      // Waiting is bounded: past this the lock request fails (55P03) and the
      // call answers busy. SET LOCAL, so it ends with the transaction.
      await tx.execute(sql`select set_config('lock_timeout', ${`${AUTHOR_LOCK_WAIT_MS}ms`}, true)`);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`mcp-author:${memberId}`}))`);

      if (mark.idempotencyKey) {
        const [prior] = await tx
          .select({ tool: mcpCallLog.tool, result: mcpCallLog.result })
          .from(mcpCallLog)
          .where(and(eq(mcpCallLog.tokenId, mark.viaTokenId), eq(mcpCallLog.idempotencyKey, mark.idempotencyKey)));
        if (prior) {
          if (prior.tool !== mark.tool) throw new AppError("That idempotency_key was already used for a different tool. Use a fresh key.");
          return { replayed: true, result: prior.result as R };
        }
      }

      const made = await countTasksMadeByAgentsOf(tx, memberId);
      if (made + adding > DAILY_TASK_CAP) {
        throw new AppError(
          `This member's connections have made ${made} tasks in the last 24 hours, and the limit is ${DAILY_TASK_CAP} across all of them. Ask the member to create the rest in Orchard, or try again tomorrow.`,
          429,
        );
      }

      const created = await work(tx);

      if (mark.idempotencyKey && mark.callId) {
        await tx.update(mcpCallLog).set({ idempotencyKey: mark.idempotencyKey, result: created as object }).where(eq(mcpCallLog.id, mark.callId));
      }
      return { replayed: false, result: created };
    });
  } catch (err) {
    if (isLockTimeout(err)) throw new AuthoringBusyError();
    throw err;
  } finally {
    const left = (inFlight.get(memberId) ?? 1) - 1;
    if (left <= 0) inFlight.delete(memberId);
    else inFlight.set(memberId, left);
  }
}

/** runCountedWrite for the single-task tools: the result is the one task. */
export async function runCountedTaskWrite(
  memberId: string,
  mark: CallMark,
  adding: number,
  work: (tx: Tx) => Promise<AuthoredTask>,
): Promise<{ replayed: boolean; task: AuthoredTask }> {
  const { replayed, result } = await runCountedWrite(memberId, mark, adding, work);
  return { replayed, task: result };
}

/**
 * Create a task for a connected agent: the app's createTask, inside the budget.
 * The curation gate is the app's own (requireCuratorFor), asked before the lock
 * is taken because it reads through the global connection; the task is then made
 * with the gate marked as already passed.
 */
export async function authorCreateTask(actor: Member, input: CreateTaskInput, mark: CallMark) {
  await requireCuratorFor(actor, { branchId: input.branchId, cycleId: input.cycleId ?? null });
  return runCountedTaskWrite(actor.id, mark, 1, async (tx) => {
    const created = await createTask(actor, input, undefined, { skipCurationGate: true, viaTokenId: mark.viaTokenId, executor: tx });
    return { id: created.id, title: created.title };
  });
}

/** Split a subtask off a task for a connected agent, inside the same budget. */
export async function authorSplitSubtask(actor: Member, parentTaskId: string, input: SplitSubtaskInput, mark: CallMark) {
  // The one thing splitSubtask would ask the global connection: does the actor
  // curate the parent's placement? Settled here, before the lock.
  const [parent] = await db
    .select({ branchId: task.branchId, cycleId: task.cycleId })
    .from(task)
    .where(and(eq(task.id, parentTaskId), eq(task.communityId, actor.communityId)));
  if (!parent) throw new NotFoundError("Task not found");
  const curates = await isCuratorFor(actor, parent);
  return runCountedTaskWrite(actor.id, mark, 1, async (tx) => {
    const created = await splitSubtask(actor, parentTaskId, input, { viaTokenId: mark.viaTokenId, executor: tx, curates });
    return { id: created.id, title: created.title };
  });
}
