import { and, desc, eq, inArray, lt, gte, sql } from "drizzle-orm";
import { db } from "@/db";
import { agentToken, mcpCallLog } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { isLockTimeout } from "../errors";

type Member = typeof memberTable.$inferSelect;
export type McpCallOutcome = (typeof mcpCallLog.$inferSelect)["outcome"];

// docs/plans/mcp-interface-plan.md D4 and D12. One row per tool call, written
// whether it worked or not, read back by the member who made it and counted by
// the rate limit.

/** Longest string kept from an argument. The log is a record of what was asked, not a copy of the answer. */
const SUMMARY_STRING_CAP = 80;
const SUMMARY_TOTAL_CAP = 1000;

/**
 * A bounded rendering of a tool's arguments: argument names, short scalar
 * values, counts for lists, a marker for objects. Never member-authored text
 * beyond a length cap, and never the whole of a large argument.
 */
export function summarizeInput(input: unknown): Record<string, unknown> {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>).slice(0, 20)) {
    if (typeof value === "string") out[key] = value.length > SUMMARY_STRING_CAP ? `${value.slice(0, SUMMARY_STRING_CAP)}…` : value;
    else if (typeof value === "number" || typeof value === "boolean" || value === null) out[key] = value;
    else if (Array.isArray(value)) out[key] = `[${value.length} items]`;
    else if (value !== undefined) out[key] = "{…}";
  }
  const text = JSON.stringify(out);
  return text.length > SUMMARY_TOTAL_CAP ? { truncated: true } : out;
}

export async function logMcpCall(entry: {
  tokenId: string;
  memberId: string;
  tool: string;
  isWrite: boolean;
  outcome: McpCallOutcome;
  input?: unknown;
}) {
  await db.insert(mcpCallLog).values({
    tokenId: entry.tokenId,
    memberId: entry.memberId,
    tool: entry.tool,
    isWrite: entry.isWrite,
    outcome: entry.outcome,
    summary: summarizeInput(entry.input),
  });
}

/** The member's own recent calls, newest first. Nobody else's. */
export async function listOwnMcpCalls(actor: Member, limit = 25) {
  return db
    .select({
      id: mcpCallLog.id,
      tokenId: mcpCallLog.tokenId,
      tool: mcpCallLog.tool,
      isWrite: mcpCallLog.isWrite,
      outcome: mcpCallLog.outcome,
      summary: mcpCallLog.summary,
      createdAt: mcpCallLog.createdAt,
    })
    .from(mcpCallLog)
    .where(eq(mcpCallLog.memberId, actor.id))
    .orderBy(desc(mcpCallLog.createdAt))
    .limit(limit);
}

/** How long a call is kept: the plan's 90 days, purged by the scheduler. */
export const CALL_LOG_RETENTION_DAYS = 90;

export async function purgeOldMcpCalls(now: Date = new Date()) {
  const cutoff = new Date(now.getTime() - CALL_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const rows = await db.delete(mcpCallLog).where(lt(mcpCallLog.createdAt, cutoff)).returning({ id: mcpCallLog.id });
  return { purged: rows.length };
}

// ───────────────────────────── the limits ─────────────────────────────

/** Calls a token may make a minute (D12: "e.g. 60 calls/min"). Writes get a tighter one. */
export const READ_CALLS_PER_MINUTE = 60;
export const WRITE_CALLS_PER_MINUTE = 20;
/**
 * Writes a member's tokens may make between them in any rolling 24 hours (D12).
 * Per member, so that several tokens, or a revoked and replaced one, do not
 * multiply it; the per-minute limits are each token's own. The per-minute limit stops a burst; this stops a slow
 * runaway, 20 writes a minute for an afternoon, from filling the community's
 * review queue and threads.
 */
export const DAILY_WRITE_BUDGET = 100;

/**
 * The longest a call waits for its token's call-limit lock (held only while
 * another call of the token counts and takes its slot, so normally for
 * milliseconds). Past it the call is told the server is busy, not left holding
 * a pooled connection (D12, security review C1).
 */
export const CALL_LOCK_WAIT_MS = 5000;

export type CallSlot = { id: string };
/** What executeTool keeps while a call is in flight: its slot, or that its refusal has already been recorded. */
export type CallTracker = { id?: string; refusalLogged?: boolean };

/**
 * Take one slot against the token's limits, or say it has none. This is the
 * limit: it is not a count made beforehand and acted on afterwards.
 *
 * Counting and taking are one step under a per-token advisory lock, in one
 * transaction. The lock is what makes it hold when calls arrive at the same
 * moment (parallel requests, or many calls in one): the second to arrive
 * waits for the first's row to exist, then counts it. A plain count followed
 * by an insert after the handler had run lets every call of a burst read the
 * same "N so far". A write also takes its member's lock, after the token's and
 * always in that order, because the daily budget is counted over all of the
 * member's tokens. Reads never wait for it.
 *
 * The slot is a real row in the call log, written as `error`: if the process
 * dies mid-call that is what it was. executeTool settles it to the call's
 * true outcome with settleCall once the call is over.
 *
 * What counts: for the per-minute limit, every call in the last minute except
 * those that were themselves refused for the limit (or a looping agent would
 * keep itself limited for ever by being limited); writes have their own, lower
 * count. For the daily budget, the member's writes in the last 24 hours, through any
 * token (a revoked one keeps its rows), that were allowed to
 * run (an `ok` or an unfinished one), so a loop of invalid calls does not use
 * up a day.
 */
export async function reserveCall(
  entry: { tokenId: string; memberId: string; tool: string; isWrite: boolean },
  now: Date = new Date(),
): Promise<{ ok: true; slot: CallSlot } | { ok: false; reason: "minute" | "day" | "busy" }> {
  try {
    return await takeSlot(entry, now);
  } catch (err) {
    if (isLockTimeout(err)) return { ok: false, reason: "busy" };
    throw err;
  }
}

async function takeSlot(
  entry: { tokenId: string; memberId: string; tool: string; isWrite: boolean },
  now: Date,
): Promise<{ ok: true; slot: CallSlot } | { ok: false; reason: "minute" | "day" }> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('lock_timeout', ${`${CALL_LOCK_WAIT_MS}ms`}, true)`);
    // hashtext is stable for a given string; a collision between two tokens
    // only makes them wait for each other briefly.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`mcp-call:${entry.tokenId}`}))`);
    if (entry.isWrite) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`mcp-write:${entry.memberId}`}))`);

    const minuteAgo = new Date(now.getTime() - 60_000);
    const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const [row] = await tx
      .select({
        minute: sql<number>`count(*) filter (where ${mcpCallLog.createdAt} >= ${minuteAgo.toISOString()}::timestamptz and ${mcpCallLog.outcome} <> 'rate_limited' and (${mcpCallLog.isWrite} or ${entry.isWrite ? sql`false` : sql`true`}))::int`,
      })
      .from(mcpCallLog)
      .where(and(eq(mcpCallLog.tokenId, entry.tokenId), gte(mcpCallLog.createdAt, minuteAgo)));
    let writesToday = 0;
    if (entry.isWrite) {
      // By the member's tokens rather than member_id: the log is indexed on (token, time).
      const tokens = tx.select({ id: agentToken.id }).from(agentToken).where(eq(agentToken.memberId, entry.memberId));
      const [day] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(mcpCallLog)
        .where(
          and(
            inArray(mcpCallLog.tokenId, tokens),
            gte(mcpCallLog.createdAt, dayAgo),
            eq(mcpCallLog.isWrite, true),
            inArray(mcpCallLog.outcome, ["ok", "error"]),
          ),
        );
      writesToday = day?.n ?? 0;
    }

    const reason =
      (row?.minute ?? 0) >= (entry.isWrite ? WRITE_CALLS_PER_MINUTE : READ_CALLS_PER_MINUTE)
        ? ("minute" as const)
        : entry.isWrite && writesToday >= DAILY_WRITE_BUDGET
          ? ("day" as const)
          : null;
    if (reason) {
      // A refusal is recorded once a minute, not once per refused call (a
      // runaway loop would otherwise make the log the thing that grows). Done
      // here, under the same lock, so a burst of refused calls writes one row
      // between them rather than each finding none.
      const [recent] = await tx
        .select({ id: mcpCallLog.id })
        .from(mcpCallLog)
        .where(and(eq(mcpCallLog.tokenId, entry.tokenId), eq(mcpCallLog.outcome, "rate_limited"), gte(mcpCallLog.createdAt, minuteAgo)))
        .limit(1);
      if (!recent) {
        await tx
          .insert(mcpCallLog)
          .values({ tokenId: entry.tokenId, memberId: entry.memberId, tool: entry.tool, isWrite: entry.isWrite, outcome: "rate_limited", summary: {} });
      }
      return { ok: false, reason } as const;
    }

    const [slot] = await tx
      .insert(mcpCallLog)
      .values({ tokenId: entry.tokenId, memberId: entry.memberId, tool: entry.tool, isWrite: entry.isWrite, outcome: "error", summary: {} })
      .returning({ id: mcpCallLog.id });
    return { ok: true, slot } as const;
  });
}

/** Record how a reserved call ended, and what it was asked. */
export async function settleCall(slot: CallSlot, outcome: McpCallOutcome, input?: unknown) {
  await db.update(mcpCallLog).set({ outcome, summary: summarizeInput(input) }).where(eq(mcpCallLog.id, slot.id));
}

/**
 * Whether a row with this outcome has already been written for the token in
 * the last minute. A runaway loop is the realistic failure (D12), and writing
 * a row for every refused call would make the log the thing that grows, so a
 * refusal is recorded once a minute rather than every time.
 */
export async function hasRecentRow(tokenId: string, outcome: McpCallOutcome, now: Date = new Date()): Promise<boolean> {
  const since = new Date(now.getTime() - 60_000);
  const [row] = await db
    .select({ id: mcpCallLog.id })
    .from(mcpCallLog)
    .where(and(eq(mcpCallLog.tokenId, tokenId), eq(mcpCallLog.outcome, outcome), gte(mcpCallLog.createdAt, since)))
    .limit(1);
  return Boolean(row);
}
