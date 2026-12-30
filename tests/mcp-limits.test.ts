import { beforeEach, describe, expect, it } from "vitest";
import { and, count, eq } from "drizzle-orm";
import { db } from "@/db";
import { community, mcpCallLog, taskComment, taskProposal } from "@/db/schema";
import { createAgentToken, revokeOwnAgentToken } from "@/lib/agents/tokens";
import {
  DAILY_WRITE_BUDGET,
  READ_CALLS_PER_MINUTE,
  WRITE_CALLS_PER_MINUTE,
  reserveCall,
} from "@/lib/agents/call-log";
import { insertTask, resetDatabase } from "./helpers";
import { agentFixtures, callTool, connect, rawPost } from "./mcp-helpers";

// docs/plans/mcp-interface-plan.md D12, against a real database and the real
// route: the per-minute limit holds when calls arrive together, a batch is not
// a way round it, and the daily write budget exists.

const READ_WRITE = { agentAccess: "read_write" as const, agentAreas: ["tasks"] };
type Fixtures = Awaited<ReturnType<typeof agentFixtures>>;

async function writer(f: Fixtures) {
  const [row] = await db.select().from(community).where(eq(community.id, f.bob.communityId));
  return createAgentToken(f.bob, {
    label: "writing connection",
    areas: ["tasks"],
    writeAreas: ["tasks"],
    expiresInDays: 30,
    acknowledgedNoticeVersion: row.agentNoticeVersion,
    acknowledged: true,
  });
}

const proposals = async () => (await db.select({ n: count() }).from(taskProposal))[0].n;
const comments = async () => (await db.select({ n: count() }).from(taskComment))[0].n;
const logRows = (tokenId: string) => db.select().from(mcpCallLog).where(eq(mcpCallLog.tokenId, tokenId));

describe("JSON-RPC batches", () => {
  beforeEach(resetDatabase);

  const call = (id: number, name: string, args: unknown) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });

  it("are refused whole with a JSON-RPC error, and none of the calls inside runs", async () => {
    const f = await agentFixtures(READ_WRITE);
    const target = await insertTask(f.community.id, f.branch.id, f.alice.id);
    const { raw, token } = await writer(f);

    const batch = Array.from({ length: 100 }, (_, i) => call(i + 1, "add_comment", { task_id: target.id, body: `spam ${i}` }));
    const res = await rawPost(raw, JSON.stringify(batch));

    expect(res.status).toBe(400);
    expect(res.body.jsonrpc).toBe("2.0");
    expect(res.body.id).toBeNull();
    expect(res.body.error.code).toBe(-32600);
    expect(res.body.error.message).toMatch(/batch/i);
    expect(await comments()).toBe(0);
    // Refused before the guard, so it did not use any of the token's calls either.
    expect(await logRows(token.id)).toHaveLength(0);
  });

  it("are refused when the array has leading whitespace, holds one call, or is empty", async () => {
    const f = await agentFixtures();
    const { raw } = await connect(f.bob);
    for (const body of [`\n  [${JSON.stringify(call(1, "whoami", {}))}]`, `[${JSON.stringify(call(1, "whoami", {}))}]`, "[]"]) {
      const res = await rawPost(raw, body);
      expect(res.status, body).toBe(400);
      expect(res.body.error.code, body).toBe(-32600);
    }
  });

  it("do not stop a single call being made, and a bad token still gets 401 first", async () => {
    const f = await agentFixtures();
    const { raw } = await connect(f.bob);
    const single = await rawPost(raw, JSON.stringify(call(1, "whoami", {})));
    expect(single.status).toBe(200);
    expect(single.body.result.isError).toBeFalsy();
    expect((await rawPost("orch_notarealtoken", JSON.stringify([call(1, "whoami", {})]))).status).toBe(401);
  });
});

describe("the per-minute limit under concurrency", () => {
  beforeEach(resetDatabase);

  it("lets exactly the limit of parallel writes through, and nothing more happens", async () => {
    const f = await agentFixtures(READ_WRITE);
    const target = await insertTask(f.community.id, f.branch.id, f.alice.id);
    const { raw, token } = await writer(f);

    const N = 50;
    const results = await Promise.all(
      Array.from({ length: N }, (_, i) => callTool(raw, "add_comment", { task_id: target.id, body: `parallel ${i}` })),
    );

    const ok = results.filter((r) => !r.isError);
    const limited = results.filter((r) => r.isError && r.data.code === "rate_limited");
    expect(ok).toHaveLength(WRITE_CALLS_PER_MINUTE);
    expect(limited).toHaveLength(N - WRITE_CALLS_PER_MINUTE);
    // The side effect is what the limit is for.
    expect(await comments()).toBe(WRITE_CALLS_PER_MINUTE);

    // Every allowed call is one settled row (not an unfinished slot plus a second row), and the limited are recorded once.
    const rows = await logRows(token.id);
    expect(rows.filter((r) => r.outcome === "ok")).toHaveLength(WRITE_CALLS_PER_MINUTE);
    expect(rows.filter((r) => r.outcome === "error")).toHaveLength(0);
    expect(rows.filter((r) => r.outcome === "rate_limited").length).toBeLessThanOrEqual(1);
  });

  it("lets exactly the limit of parallel reads through", async () => {
    const f = await agentFixtures();
    const { raw } = await connect(f.bob);
    const N = READ_CALLS_PER_MINUTE + 20;
    const results = await Promise.all(Array.from({ length: N }, () => callTool(raw, "whoami")));
    expect(results.filter((r) => !r.isError)).toHaveLength(READ_CALLS_PER_MINUTE);
    expect(results.filter((r) => r.data?.code === "rate_limited")).toHaveLength(N - READ_CALLS_PER_MINUTE);
  });

  it("reserveCall itself never hands out more slots than the limit, however many ask at once", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { token } = await writer(f);
    const asks = await Promise.all(
      Array.from({ length: 40 }, () => reserveCall({ tokenId: token.id, memberId: f.bob.id, tool: "propose_task", isWrite: true })),
    );
    expect(asks.filter((a) => a.ok)).toHaveLength(WRITE_CALLS_PER_MINUTE);
    expect(asks.filter((a) => !a.ok && a.reason === "minute")).toHaveLength(40 - WRITE_CALLS_PER_MINUTE);
  });

  it("is per token: one token's burst does not use another's calls", async () => {
    const f = await agentFixtures(READ_WRITE);
    const a = await writer(f);
    const b = await connect(f.alice);
    await Promise.all(Array.from({ length: 30 }, () => callTool(a.raw, "propose_task", { title: "burst" })));
    expect((await callTool(b.raw, "whoami")).isError).toBe(false);
    expect(await proposals()).toBe(WRITE_CALLS_PER_MINUTE);
  });
});

describe("the daily write budget", () => {
  beforeEach(resetDatabase);

  const hoursAgo = (h: number) => new Date(Date.now() - h * 60 * 60 * 1000);

  async function seedWrites(f: Fixtures, tokenId: string, n: number, over: Partial<typeof mcpCallLog.$inferInsert> = {}) {
    await db.insert(mcpCallLog).values(
      Array.from({ length: n }, () => ({
        tokenId,
        memberId: f.bob.id,
        tool: "propose_task",
        isWrite: true,
        outcome: "ok" as const,
        createdAt: hoursAgo(3),
        ...over,
      })),
    );
  }

  it("refuses a write once the token has made its budget in the last 24 hours, and says why", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { raw, token } = await writer(f);
    await seedWrites(f, token.id, DAILY_WRITE_BUDGET - 1);

    expect((await callTool(raw, "propose_task", { title: "the last one" })).isError).toBe(false);
    const refused = await callTool(raw, "propose_task", { title: "one over" });
    expect(refused.isError).toBe(true);
    expect(refused.data.code).toBe("rate_limited");
    expect(refused.data.error).toMatch(/for the day/);
    expect(await proposals()).toBe(1);
    // Reads are not writes: they are unaffected.
    expect((await callTool(raw, "list_tasks")).isError).toBe(false);
  });

  it("stops counting a write 24 hours after it was made", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { raw, token } = await writer(f);
    await seedWrites(f, token.id, DAILY_WRITE_BUDGET, { createdAt: hoursAgo(25) });
    expect((await callTool(raw, "propose_task", { title: "yesterday's budget is spent, today's is not" })).isError).toBe(false);
  });

  it("does not count calls that were refused or invalid: a loop of bad calls cannot use up the day", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { raw, token } = await writer(f);
    await seedWrites(f, token.id, 60, { outcome: "invalid" });
    await seedWrites(f, token.id, 60, { outcome: "forbidden" });
    await seedWrites(f, token.id, 60, { outcome: "rate_limited" });
    expect((await callTool(raw, "propose_task", { title: "still allowed" })).isError).toBe(false);
  });

  it("is the member's: writes through all their connections count together, a revoked one's included", async () => {
    const f = await agentFixtures(READ_WRITE);
    const [old, b, c] = [await writer(f), await writer(f), await writer(f)];
    await seedWrites(f, old.token.id, 60);
    await seedWrites(f, b.token.id, DAILY_WRITE_BUDGET - 61);
    await revokeOwnAgentToken(f.bob, old.token.id);
    const fresh = await writer(f);

    expect((await callTool(c.raw, "propose_task", { title: "the last one" })).isError).toBe(false);
    for (const { raw } of [b, c, fresh]) {
      const refused = await callTool(raw, "propose_task", { title: "one over" });
      expect(refused.isError).toBe(true);
      expect(refused.data.error).toMatch(/for the day/);
      expect((await callTool(raw, "list_tasks")).isError).toBe(false);
    }
    expect(await proposals()).toBe(1);
  });

  it("holds when calls from different connections arrive together", async () => {
    const f = await agentFixtures(READ_WRITE);
    const tokens = [await writer(f), await writer(f), await writer(f)];
    await seedWrites(f, tokens[0].token.id, DAILY_WRITE_BUDGET - 2);
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) => callTool(tokens[i % 3].raw, "propose_task", { title: `race ${i}` })),
    );
    expect(results.filter((r) => !r.isError)).toHaveLength(2);
    expect(await proposals()).toBe(2);
  });

  it("does not count another member's writes", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { token } = await writer(f);
    const other = await createAgentToken(f.alice, {
      label: "alice",
      areas: ["tasks"],
      writeAreas: ["tasks"],
      expiresInDays: 30,
      acknowledgedNoticeVersion: 1,
      acknowledged: true,
    });
    await seedWrites(f, token.id, DAILY_WRITE_BUDGET);
    expect((await callTool(other.raw, "propose_task", { title: "alice is fine" })).isError).toBe(false);
  });

  it("the daily refusal is recorded once, like the minute one", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { raw, token } = await writer(f);
    await seedWrites(f, token.id, DAILY_WRITE_BUDGET);
    for (let i = 0; i < 3; i++) await callTool(raw, "propose_task", { title: "no" });
    const rows = await db.select().from(mcpCallLog).where(and(eq(mcpCallLog.tokenId, token.id), eq(mcpCallLog.outcome, "rate_limited")));
    expect(rows).toHaveLength(1);
  });
});
