import { and, desc, eq, lt, ne, gte, sql } from "drizzle-orm";
import { db } from "@/db";
import { mcpCallLog } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";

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

// ───────────────────────────── the rate limit ─────────────────────────────

/** Calls a token may make a minute (D12: "e.g. 60 calls/min"). Writes get a tighter one when they exist. */
export const READ_CALLS_PER_MINUTE = 60;
export const WRITE_CALLS_PER_MINUTE = 20;

/**
 * Whether this call would take the token over its limit, counted from the
 * call log (D12: "plain counters in Postgres"). Calls that were themselves
 * refused for the limit are not counted, or a looping agent would keep itself
 * limited for ever by being limited.
 */
export async function isOverRateLimit(tokenId: string, isWrite: boolean, now: Date = new Date()): Promise<boolean> {
  const since = new Date(now.getTime() - 60_000);
  const limit = isWrite ? WRITE_CALLS_PER_MINUTE : READ_CALLS_PER_MINUTE;
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(mcpCallLog)
    .where(
      and(
        eq(mcpCallLog.tokenId, tokenId),
        gte(mcpCallLog.createdAt, since),
        ne(mcpCallLog.outcome, "rate_limited"),
        ...(isWrite ? [eq(mcpCallLog.isWrite, true)] : []),
      ),
    );
  return (row?.n ?? 0) >= limit;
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
