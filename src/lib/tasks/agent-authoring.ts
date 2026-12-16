import { and, eq, gt, sql } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { mcpCallLog, task } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { AppError, ForbiddenError } from "../errors";
import { listModuleKeysGrantedByTask } from "../permissions";
import { createTask, updateTask, type CreateTaskInput, type UpdateTaskInput } from "./crud";
import { splitSubtask, type SplitSubtaskInput } from "./subtasks";
import { requireTaskInCommunity } from "./shared";

type Member = typeof memberTable.$inferSelect;

// docs/plans/mcp-interface-plan.md §9 S4b and D12. What the single-edit task
// tools need that the app's own forms do not: a cap on how many tasks one token
// may create in a day, a read-through for a retried create, and a refusal to
// touch a task that carries a permission grant. They live here, in the lib,
// because the tool layer may not open a transaction or import permissions (the
// guard in tests/mcp-tool-guard.test.ts), and because S4c's plan_tasks takes
// the same lock and counts the same column.

/** Tasks one token may create in any rolling 24 hours (§10 Q5). */
export const DAILY_TASK_CAP = 200;

export type AuthoredTask = { id: string; title: string };

export type CallMark = {
  viaTokenId: string;
  /** The tool's own mcp_call_log row (reserved before the handler ran), where a retried call's result is kept. */
  callId?: string;
  tool: string;
  idempotencyKey?: string;
};

/**
 * Tasks the token has made in the last 24 hours, counted from the tasks
 * themselves rather than a second counter.
 */
export async function countTasksMadeViaToken(executor: Pick<typeof db, "select">, tokenId: string, now: Date = new Date()): Promise<number> {
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const [row] = await executor
    .select({ n: sql<number>`count(*)::int` })
    .from(task)
    .where(and(eq(task.createdViaTokenId, tokenId), gt(task.createdAt, since)));
  return row?.n ?? 0;
}

/**
 * Run a write that creates `adding` tasks for a token: under the same
 * per-token lock reserveCall takes (so a parallel call serialises with it),
 * refuse if it would pass the daily cap, replay a retried call's stored result
 * instead of doing the work twice, and keep the result for the next retry in the
 * same transaction. The work gets the transaction to write in, and returns
 * whatever JSON the tool wants a retry to be given back (a task, or plan_tasks'
 * whole graph).
 */
export async function runCountedWrite<R>(
  mark: CallMark,
  adding: number,
  work: (tx: Tx) => Promise<R>,
): Promise<{ replayed: boolean; result: R }> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`mcp-call:${mark.viaTokenId}`}))`);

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

    const made = await countTasksMadeViaToken(tx, mark.viaTokenId);
    if (made + adding > DAILY_TASK_CAP) {
      throw new AppError(
        `This connection has made ${made} tasks in the last 24 hours, and the limit is ${DAILY_TASK_CAP}. Ask the member to create the rest in Orchard, or try again tomorrow.`,
        429,
      );
    }

    const created = await work(tx);

    if (mark.idempotencyKey && mark.callId) {
      await tx.update(mcpCallLog).set({ idempotencyKey: mark.idempotencyKey, result: created as object }).where(eq(mcpCallLog.id, mark.callId));
    }
    return { replayed: false, result: created };
  });
}

/** runCountedWrite for the single-task tools: the result is the one task. */
export async function runCountedTaskWrite(
  mark: CallMark,
  adding: number,
  work: (tx: Tx) => Promise<AuthoredTask>,
): Promise<{ replayed: boolean; task: AuthoredTask }> {
  const { replayed, result } = await runCountedWrite(mark, adding, work);
  return { replayed, task: result };
}

/** Create a task for a connected agent: the app's createTask (and its curation gate), inside the budget. */
export function authorCreateTask(actor: Member, input: CreateTaskInput, mark: CallMark) {
  return runCountedTaskWrite(mark, 1, async (tx) => {
    const created = await createTask(actor, input, undefined, { viaTokenId: mark.viaTokenId, executor: tx });
    return { id: created.id, title: created.title };
  });
}

/** Split a subtask off a task for a connected agent, inside the same budget. */
export function authorSplitSubtask(actor: Member, parentTaskId: string, input: SplitSubtaskInput, mark: CallMark) {
  return runCountedTaskWrite(mark, 1, async (tx) => {
    const created = await splitSubtask(actor, parentTaskId, input, { viaTokenId: mark.viaTokenId, executor: tx });
    return { id: created.id, title: created.title };
  });
}

/**
 * Change a task for a connected agent. A task that carries a permission grant
 * is refused outright (D7, §10 Q3): what it grants is tiered in the app, and an
 * edit can move who holds the authority, so that stays a person's act.
 */
export async function authorUpdateTask(actor: Member, taskId: string, input: UpdateTaskInput, options: { viaTokenId: string }) {
  await requireTaskInCommunity(actor, taskId);
  const granted = await listModuleKeysGrantedByTask(actor.communityId, taskId);
  if (granted.size > 0) {
    throw new ForbiddenError("This task carries a permission grant, so it can only be changed in Orchard by a person.");
  }
  return updateTask(actor, taskId, input, { viaTokenId: options.viaTokenId });
}
