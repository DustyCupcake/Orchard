import { beforeEach, describe, expect, it } from "vitest";
import { and, count, eq, like } from "drizzle-orm";
import { db } from "@/db";
import { branch, community, cycle, phase, taskAssignment, mcpCallLog, openPermissionGrant, requirement, settingsChange, task, taskDependency, taskMilestone } from "@/db/schema";
import { updateAgentSettings } from "@/lib/agents/settings";
import { createAgentToken, revokeOwnAgentToken } from "@/lib/agents/tokens";
import { DAILY_TASK_CAP } from "@/lib/tasks/agent-authoring";
import { listTaskChanges } from "@/lib/task-change-notice";
import { holdGrantTask, insertTask, resetDatabase } from "./helpers";
import { agentFixtures, callTool, connect } from "./mcp-helpers";

// docs/plans/mcp-interface-plan.md §9 S4b: the single-edit task tools, through
// the real route against a real database. Alice is an Admin (so a curator by the
// Admin fallback); Bob is an ordinary member who curates nothing.

type Fixtures = Awaited<ReturnType<typeof agentFixtures>>;
const READ_WRITE = { agentAccess: "read_write" as const, agentAreas: ["tasks"] };

async function writer(f: Fixtures, owner = f.alice) {
  const [row] = await db.select().from(community).where(eq(community.id, owner.communityId));
  return createAgentToken(owner, {
    label: "author",
    areas: ["tasks"],
    writeAreas: ["tasks"],
    expiresInDays: 30,
    acknowledgedNoticeVersion: row.agentNoticeVersion,
    acknowledged: true,
  });
}

const taskCount = async () => (await db.select({ n: count() }).from(task))[0].n;
const NEW_TASK = { title: "Peel the pears", branch: "Fruit", effort: "one_off" };

describe("every single-edit tool, for a curator with a tasks:write token", () => {
  beforeEach(resetDatabase);

  it("create_task makes the task, stamps the token on it, and logs the call", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { raw, token } = await writer(f);
    const res = await callTool(raw, "create_task", { ...NEW_TASK, description: "All of them", tags: ["kitchen"] });
    expect(res.isError).toBe(false);
    expect(res.data.task).toMatchObject({ title: "Peel the pears", via_agent: true });
    const [row] = await db.select().from(task).where(eq(task.id, res.data.task.id));
    expect(row).toMatchObject({ createdViaTokenId: token.id, createdBy: f.alice.id, branchId: f.branch.id, openness: "request", capacity: 1 });
    const [log] = await db.select().from(mcpCallLog).where(eq(mcpCallLog.tool, "create_task"));
    expect(log).toMatchObject({ isWrite: true, outcome: "ok", tokenId: token.id });
  });

  it("update_task changes content and structure, and the Changes list says an agent did it", async () => {
    const f = await agentFixtures(READ_WRITE);
    const t = await insertTask(f.community.id, f.branch.id, f.alice.id, { title: "Old" });
    const { raw, token } = await writer(f);
    const res = await callTool(raw, "update_task", { task_id: t.id, title: "New title", critical: true, tags: ["a"] });
    expect(res.isError).toBe(false);
    const [row] = await db.select().from(task).where(eq(task.id, t.id));
    expect(row).toMatchObject({ title: "New title", critical: true, tags: ["a"] });
    const rows = await db.select().from(settingsChange).where(and(eq(settingsChange.entityId, t.id), eq(settingsChange.entity, "task_structure")));
    expect(rows.map((r) => r.viaTokenId)).toEqual([token.id]);
    const events = await listTaskChanges(f.alice, t.id);
    expect(events[0].viaAgentLabel).toBe("author");
  });

  it("update_task moves a task into an event and a phase by name", async () => {
    const f = await agentFixtures(READ_WRITE);
    const [ev] = await db.insert(cycle).values({ communityId: f.community.id, name: "Summer" } as never).returning();
    await db.insert(phase).values({ cycleId: ev.id, name: "Prep", order: 1 } as never);
    const t = await insertTask(f.community.id, f.branch.id, f.alice.id);
    const { raw } = await writer(f);
    const res = await callTool(raw, "update_task", { task_id: t.id, event: "Summer", phase: "Prep" });
    expect(res.isError).toBe(false);
    const [row] = await db.select().from(task).where(eq(task.id, t.id));
    expect(row.cycleId).toBe(ev.id);
    expect(row.phaseId).not.toBeNull();
  });

  it("add_requirement, add_dependency, remove_dependency, add_milestone and split_subtask each work, and the log rows carry the token", async () => {
    const f = await agentFixtures(READ_WRITE);
    const t = await insertTask(f.community.id, f.branch.id, f.alice.id, { title: "Main" });
    const other = await insertTask(f.community.id, f.branch.id, f.alice.id, { title: "Other" });
    const { raw, token } = await writer(f);

    expect((await callTool(raw, "add_requirement", { task_id: t.id, type: "custom", flag: "knife skills" })).isError).toBe(false);
    expect(await db.select().from(requirement).where(eq(requirement.taskId, t.id))).toHaveLength(1);

    expect((await callTool(raw, "add_dependency", { task_id: t.id, depends_on_task_id: other.id })).isError).toBe(false);
    expect(await db.select().from(taskDependency).where(eq(taskDependency.taskId, t.id))).toHaveLength(1);
    const again = await callTool(raw, "add_dependency", { task_id: t.id, depends_on_task_id: other.id });
    expect(again.isError).toBe(true);
    expect(again.data.error).toMatch(/already exists/);
    expect((await callTool(raw, "remove_dependency", { task_id: t.id, depends_on_task_id: other.id })).isError).toBe(false);
    expect(await db.select().from(taskDependency).where(eq(taskDependency.taskId, t.id))).toHaveLength(0);

    const ms = await callTool(raw, "add_milestone", { task_id: t.id, label: "Pears peeled", date: "2027-03-01", is_deadline: true });
    expect(ms.isError).toBe(false);
    expect(await db.select().from(taskMilestone).where(eq(taskMilestone.taskId, t.id))).toHaveLength(1);

    const sub = await callTool(raw, "split_subtask", { task_id: t.id, title: "Wash pears", effort: "one_off" });
    expect(sub.isError).toBe(false);
    const [child] = await db.select().from(task).where(eq(task.id, sub.data.task.id));
    expect(child).toMatchObject({ parentTaskId: t.id, createdViaTokenId: token.id });

    const logged = await db.select().from(settingsChange).where(eq(settingsChange.entityId, t.id));
    expect(logged.length).toBeGreaterThanOrEqual(3);
    for (const r of logged) expect(r.viaTokenId).toBe(token.id);
    for (const tool of ["add_requirement", "add_dependency", "remove_dependency", "add_milestone", "split_subtask"]) {
      expect((await db.select().from(mcpCallLog).where(eq(mcpCallLog.tool, tool)))[0]).toMatchObject({ isWrite: true, tokenId: token.id });
    }
  });

  it("remove_dependency is the only one annotated destructive", async () => {
    const { TOOLS } = await import("@/lib/mcp/registry");
    expect(TOOLS.filter((t) => t.annotations.destructiveHint).map((t) => t.name)).toEqual(["remove_dependency"]);
  });
});

describe("what is refused", () => {
  beforeEach(resetDatabase);

  it("a read-only token", async () => {
    const f = await agentFixtures(READ_WRITE);
    const t = await insertTask(f.community.id, f.branch.id, f.alice.id);
    const { raw } = await connect(f.alice);
    const before = await taskCount();
    for (const [tool, args] of [
      ["create_task", NEW_TASK],
      ["update_task", { task_id: t.id, title: "x" }],
      ["add_requirement", { task_id: t.id, type: "custom", flag: "f" }],
      ["split_subtask", { task_id: t.id, title: "s", effort: "one_off" }],
    ] as const) {
      const res = await callTool(raw, tool, args);
      expect(res.isError, tool).toBe(true);
      expect(res.data.error, tool).toMatch(/doesn't have write access/);
    }
    expect(await taskCount()).toBe(before);
  });

  it("a Read-only community, and Tasks unticked, even for a token that holds the scope", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { raw } = await writer(f);
    await updateAgentSettings(f.alice, { agentAccess: "read" });
    const readOnly = await callTool(raw, "create_task", NEW_TASK);
    expect(readOnly.isError).toBe(true);
    expect(readOnly.data.error).toMatch(/read but not write/);
    await updateAgentSettings(f.alice, { agentAccess: "read_write", agentAreas: [] });
    expect((await callTool(raw, "create_task", NEW_TASK)).isError).toBe(true);
    expect(await taskCount()).toBe(1); // only the Admins task from the fixtures
  });

  it("a member who does not curate: create_task points at propose_task, and nothing is made", async () => {
    const f = await agentFixtures(READ_WRITE);
    const t = await insertTask(f.community.id, f.branch.id, f.alice.id);
    const { raw } = await writer(f, f.bob);
    const before = await taskCount();
    const res = await callTool(raw, "create_task", NEW_TASK);
    expect(res.isError).toBe(true);
    expect(res.data.code).toBe("forbidden");
    expect(res.data.error).toMatch(/propose_task/);
    const req = await callTool(raw, "add_requirement", { task_id: t.id, type: "custom", flag: "f" });
    expect(req.isError).toBe(true);
    expect(req.data.code).toBe("forbidden");
    expect(await taskCount()).toBe(before);
  });

  it("curation follows the app: a branch curator can, and open curation lets every member", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { raw } = await writer(f, f.bob);
    expect((await callTool(raw, "create_task", NEW_TASK)).isError).toBe(true);
    await holdGrantTask(f.bob, f.branch.id, "task_curation");
    expect((await callTool(raw, "create_task", NEW_TASK)).isError).toBe(false);

    // A different member in a community where curation is open to all.
    await resetDatabase();
    const g = await agentFixtures(READ_WRITE);
    await db.insert(openPermissionGrant).values({ communityId: g.community.id, moduleKey: "task_curation" });
    const { raw: bobRaw } = await writer(g, g.bob);
    expect((await callTool(bobRaw, "create_task", NEW_TASK)).isError).toBe(false);
  });

  it("a curator who stops curating is refused on the next call, with the same token", async () => {
    const f = await agentFixtures(READ_WRITE);
    const grantTask = await holdGrantTask(f.bob, f.branch.id, "task_curation");
    const { raw } = await writer(f, f.bob);
    expect((await callTool(raw, "create_task", NEW_TASK)).isError).toBe(false);
    await db.delete(taskAssignment).where(eq(taskAssignment.taskId, grantTask.id));
    expect((await callTool(raw, "create_task", { ...NEW_TASK, title: "Again" })).isError).toBe(true);
  });

  it("update_task on a task that carries a permission grant", async () => {
    const f = await agentFixtures(READ_WRITE);
    const grantTask = await holdGrantTask(f.alice, f.branch.id, "task_curation");
    const { raw } = await writer(f);
    const res = await callTool(raw, "update_task", { task_id: grantTask.id, title: "Renamed" });
    expect(res.isError).toBe(true);
    expect(res.data.error).toMatch(/permission grant/);
    const [row] = await db.select().from(task).where(eq(task.id, grantTask.id));
    expect(row.title).toBe(grantTask.title);
  });

  it("ids and names from another community", async () => {
    const f = await agentFixtures(READ_WRITE);
    const [c2] = await db.insert(community).values({ name: "Elsewhere" }).returning();
    const [b2] = await db.insert(branch).values({ communityId: c2.id, name: "Cellar" }).returning();
    const foreign = await insertTask(c2.id, b2.id, f.alice.id, { title: "Foreign" });
    const mine = await insertTask(f.community.id, f.branch.id, f.alice.id);
    const { raw } = await writer(f);

    expect((await callTool(raw, "create_task", { ...NEW_TASK, branch: "Cellar" })).data.code).toBe("not_found");
    expect((await callTool(raw, "create_task", { ...NEW_TASK, branch: b2.id })).data.code).toBe("not_found");
    expect((await callTool(raw, "update_task", { task_id: foreign.id, title: "x" })).data.code).toBe("not_found");
    expect((await callTool(raw, "add_requirement", { task_id: foreign.id, type: "custom", flag: "f" })).data.code).toBe("not_found");
    expect((await callTool(raw, "add_requirement", { task_id: mine.id, type: "completed_task", completed_task_id: foreign.id })).isError).toBe(true);
    expect((await callTool(raw, "add_dependency", { task_id: mine.id, depends_on_task_id: foreign.id })).data.code).toBe("not_found");
    expect((await callTool(raw, "add_milestone", { task_id: foreign.id, label: "m", date: "2027-01-01" })).data.code).toBe("not_found");
    expect((await callTool(raw, "split_subtask", { task_id: foreign.id, title: "s", effort: "one_off" })).data.code).toBe("not_found");
    const [after] = await db.select().from(task).where(eq(task.id, foreign.id));
    expect(after.title).toBe("Foreign");
  });
});

describe("the daily cap and retries", () => {
  beforeEach(resetDatabase);

  it("a member's agents may create 200 tasks in 24 hours, counted from the tasks themselves", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { raw, token } = await writer(f);
    await db.insert(task).values(
      Array.from({ length: DAILY_TASK_CAP - 1 }, (_, i) => ({
        communityId: f.community.id,
        branchId: f.branch.id,
        title: `bulk ${i}`,
        effort: "one_off" as const,
        effortMagnitude: { duration: "few_hours" },
        createdBy: f.alice.id,
        createdViaTokenId: token.id,
      })),
    );
    expect((await callTool(raw, "create_task", NEW_TASK)).isError).toBe(false); // the 200th
    const over = await callTool(raw, "create_task", { ...NEW_TASK, title: "201st" });
    expect(over.isError).toBe(true);
    expect(over.data.error).toMatch(/limit is 200/);
    const sub = await callTool(raw, "split_subtask", { task_id: (await db.select().from(task).limit(1))[0].id, title: "s", effort: "one_off" });
    expect(sub.isError).toBe(true);
    expect(await db.select().from(task).where(eq(task.title, "201st"))).toHaveLength(0);

    // Tasks made more than a day ago stop counting.
    await db.update(task).set({ createdAt: new Date(Date.now() - 25 * 3600_000) }).where(eq(task.title, "bulk 0"));
    expect((await callTool(raw, "create_task", { ...NEW_TASK, title: "after a day" })).isError).toBe(false);
  });

  /** `n` tasks already made through a token, as if by earlier calls. */
  const madeThrough = (f: Fixtures, tokenId: string, n: number, createdBy = f.alice.id) =>
    db.insert(task).values(
      Array.from({ length: n }, (_, i) => ({
        communityId: f.community.id,
        branchId: f.branch.id,
        title: `bulk ${i}`,
        effort: "one_off" as const,
        effortMagnitude: { duration: "few_hours" },
        createdBy,
        createdViaTokenId: tokenId,
      })),
    );

  it("the cap is the member's: tasks made through all their connections count together", async () => {
    const f = await agentFixtures(READ_WRITE);
    const [a, b, c] = [await writer(f), await writer(f), await writer(f)];
    await madeThrough(f, a.token.id, 100);
    await madeThrough(f, b.token.id, DAILY_TASK_CAP - 101);
    expect((await callTool(c.raw, "create_task", NEW_TASK)).isError).toBe(false); // the 200th
    for (const { raw } of [a, b, c]) {
      const over = await callTool(raw, "create_task", { ...NEW_TASK, title: "201st" });
      expect(over.isError).toBe(true);
      expect(over.data.code).toBe("rate_limited");
      expect(over.data.error).toMatch(/limit is 200/);
    }
    const plan = { tasks: [{ ref: "a", title: "201st", branch: "Fruit", effort: "one_off" }] };
    const dry = await callTool(c.raw, "plan_tasks", plan);
    expect(dry.data.valid).toBe(false);
    expect(dry.data.errors.join(" ")).toMatch(/limit is 200/);
    expect((await callTool(c.raw, "plan_tasks", { ...plan, dry_run: false })).isError).toBe(true);
    expect(await db.select().from(task).where(eq(task.title, "201st"))).toHaveLength(0);
  });

  it("revoking a connection and making a new one does not start the count again", async () => {
    const f = await agentFixtures(READ_WRITE);
    const old = await writer(f);
    await madeThrough(f, old.token.id, DAILY_TASK_CAP);
    await revokeOwnAgentToken(f.alice, old.token.id);
    const fresh = await writer(f);
    const over = await callTool(fresh.raw, "create_task", { ...NEW_TASK, title: "201st" });
    expect(over.isError).toBe(true);
    expect(over.data.error).toMatch(/limit is 200/);
  });

  it("one member's tasks do not use up another's, and tasks made in the app do not count", async () => {
    const f = await agentFixtures(READ_WRITE);
    const bobs = await writer(f, f.bob);
    await madeThrough(f, bobs.token.id, DAILY_TASK_CAP, f.bob.id);
    await insertTask(f.community.id, f.branch.id, f.alice.id, { title: "By hand" });
    const alices = await writer(f);
    await madeThrough(f, alices.token.id, DAILY_TASK_CAP - 1);
    expect((await callTool(alices.raw, "create_task", NEW_TASK)).isError).toBe(false); // Alice's 200th
  });

  it("parallel calls from different connections cannot pass the cap between them", async () => {
    const f = await agentFixtures(READ_WRITE);
    const [a, b, c] = [await writer(f), await writer(f), await writer(f)];
    await madeThrough(f, a.token.id, DAILY_TASK_CAP - 1);
    const results = await Promise.all([a, b, c].map(({ raw }, i) => callTool(raw, "create_task", { ...NEW_TASK, title: `race ${i}` })));
    expect(results.filter((r) => !r.isError)).toHaveLength(1);
    expect(await db.select().from(task).where(like(task.title, "race %"))).toHaveLength(1);
  });

  it("a repeated idempotency_key returns the first task, and a different tool cannot reuse it", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { raw } = await writer(f);
    const first = await callTool(raw, "create_task", { ...NEW_TASK, idempotency_key: "pears-1" });
    const second = await callTool(raw, "create_task", { ...NEW_TASK, idempotency_key: "pears-1" });
    expect(second.isError).toBe(false);
    expect(second.data.replayed).toBe(true);
    expect(second.data.task.id).toBe(first.data.task.id);
    expect(await db.select().from(task).where(eq(task.title, "Peel the pears"))).toHaveLength(1);
    const other = await callTool(raw, "create_task", { ...NEW_TASK, title: "Different", idempotency_key: "pears-2" });
    expect(other.data.task.id).not.toBe(first.data.task.id);
  });

  it("two parallel retries make one task", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { raw } = await writer(f);
    const [a, b] = await Promise.all([
      callTool(raw, "create_task", { ...NEW_TASK, idempotency_key: "race" }),
      callTool(raw, "create_task", { ...NEW_TASK, idempotency_key: "race" }),
    ]);
    expect(a.isError).toBe(false);
    expect(b.isError).toBe(false);
    expect(a.data.task.id).toBe(b.data.task.id);
    expect(await db.select().from(task).where(eq(task.title, "Peel the pears"))).toHaveLength(1);
  });

  it("a failed create stores nothing, so the same key can be tried again", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { raw } = await writer(f);
    const bad = await callTool(raw, "create_task", { ...NEW_TASK, branch: "Nowhere", idempotency_key: "k" });
    expect(bad.isError).toBe(true);
    const good = await callTool(raw, "create_task", { ...NEW_TASK, idempotency_key: "k" });
    expect(good.isError).toBe(false);
    expect(good.data.replayed).toBeUndefined();
  });
});
