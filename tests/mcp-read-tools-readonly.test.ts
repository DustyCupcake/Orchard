import { beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { taskAssignment, taskDependency } from "@/db/schema";
import { TOOLS } from "@/lib/mcp/registry";
import { insertTask, resetDatabase } from "./helpers";
import { agentFixtures, callTool, connect } from "./mcp-helpers";

// docs/plans/mcp-interface-plan.md D6. A tool's verb is a declaration; this is
// the check that a tool declared `read` leaves the database as it found it.
// It runs every read tool against a populated community and compares a digest
// of every table before and after. (The static half is in
// tests/mcp-tool-guard.test.ts: what a read tool's code is allowed to call.)
//
// Only the call log and the token's own "last used" are allowed to move: they
// are the guard's own bookkeeping, not what the tool did.

const BOOKKEEPING = new Set(["mcp_call_log", "agent_token"]);

/** A digest per table, over every row's text. Generic on purpose: a new table is covered without anyone remembering it. */
async function digest(): Promise<Record<string, string>> {
  const tables = await db.execute<{ table_name: string }>(
    sql`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name`,
  );
  const out: Record<string, string> = {};
  for (const { table_name: name } of tables) {
    if (BOOKKEEPING.has(name)) continue;
    const [row] = await db.execute<{ d: string }>(
      sql`select md5(coalesce(string_agg(t::text, '|' order by t::text), '')) as d from ${sql.identifier(name)} t`,
    );
    out[name] = row.d;
  }
  return out;
}

describe("every read tool leaves the database as it found it", () => {
  beforeEach(resetDatabase);

  it("runs each registered read tool, with arguments the test supplies for it", async () => {
    const f = await agentFixtures({ agentAccess: "read", agentAreas: ["tasks", "calendar", "dashboard", "programme", "shifts", "kitchen", "budget"], modulesEnabled: ["event_scheduling", "shifts", "kitchen", "budget"] });
    const a = await insertTask(f.community.id, f.branch.id, f.alice.id, { title: "Alpha", tags: ["x"] });
    const b = await insertTask(f.community.id, f.branch.id, f.alice.id, { title: "Bravo" });
    await db.insert(taskDependency).values({ taskId: b.id, dependsOnTaskId: a.id });
    await db.insert(taskAssignment).values({ taskId: a.id, memberId: f.alice.id });
    const { raw } = await connect(f.alice, { areas: ["tasks", "calendar", "dashboard", "programme", "shifts", "kitchen", "budget"] });

    // One entry per read tool. A new read tool without an entry fails below,
    // so it cannot be added without being run here.
    const SAMPLES: Record<string, Record<string, unknown>[]> = {
      whoami: [{}],
      describe_community: [{}],
      list_tasks: [{}, { branch: "Fruit", status: "unclaimed" }, { event: "none", tag: "x" }],
      search_tasks: [{ query: "alp" }],
      get_task: [{ task_id: a.id }, { task_id: b.id }],
      get_calendar: [{}, { from: "2027-01-01", to: "2027-03-01", limit: 5 }],
      list_my_calendar_entries: [{}],
      get_needs_action: [{}],
      get_programme: [{}],
      list_shifts: [{}, { event_id: "standing", limit: 5 }],
      list_my_shifts: [{}],
      get_shift_management: [{}],
      get_kitchen: [{}],
      get_budget: [{}, { event_id: "community" }],
    };
    const reads = TOOLS.filter((t) => t.verb === "read");
    expect(reads.map((t) => t.name).sort()).toEqual(Object.keys(SAMPLES).sort());

    const before = await digest();
    expect(Object.keys(before).length).toBeGreaterThan(20);
    for (const tool of reads) {
      for (const args of SAMPLES[tool.name]) {
        const res = await callTool(raw, tool.name, args);
        expect(res.isError, `${tool.name} ${JSON.stringify(args)} should have run`).toBe(false);
      }
    }
    expect(await digest()).toEqual(before);
  });

  it("the digest notices a change (guards against it comparing nothing)", async () => {
    const f = await agentFixtures();
    const before = await digest();
    await insertTask(f.community.id, f.branch.id, f.alice.id, { title: "new" });
    const after = await digest();
    expect(after.task).not.toBe(before.task);
  });
});
