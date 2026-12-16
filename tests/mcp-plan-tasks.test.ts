import { beforeEach, describe, expect, it } from "vitest";
import { count, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { branch, community, cycle, mcpCallLog, phase, requirement, task, taskDependency, taskMilestone } from "@/db/schema";
import { updateAgentSettings } from "@/lib/agents/settings";
import { createAgentToken } from "@/lib/agents/tokens";
import { DAILY_TASK_CAP } from "@/lib/tasks/agent-authoring";
import { holdGrantTask, insertTask, resetDatabase } from "./helpers";
import { agentFixtures, callTool, connect } from "./mcp-helpers";

// docs/plans/mcp-interface-plan.md §5.2 and §9 S4c: plan_tasks through the real
// route against a real database. Alice is an Admin (a curator by the Admin
// fallback); Bob curates nothing.

type Fixtures = Awaited<ReturnType<typeof agentFixtures>>;
const READ_WRITE = { agentAccess: "read_write" as const, agentAreas: ["tasks"] };

async function writer(f: Fixtures, owner = f.alice) {
  const [row] = await db.select().from(community).where(eq(community.id, owner.communityId));
  return createAgentToken(owner, {
    label: "planner",
    areas: ["tasks"],
    writeAreas: ["tasks"],
    expiresInDays: 30,
    acknowledgedNoticeVersion: row.agentNoticeVersion,
    acknowledged: true,
  });
}
const taskCount = async () => (await db.select({ n: count() }).from(task))[0].n;

async function world(f: Fixtures) {
  const [kitchen] = await db.insert(branch).values({ communityId: f.community.id, name: "Kitchen" }).returning();
  const [ev] = await db.insert(cycle).values({ communityId: f.community.id, name: "Peach Please 2027" } as never).returning();
  await db.insert(phase).values({ cycleId: ev.id, name: "Build", order: 1 } as never);
  const existing = await insertTask(f.community.id, kitchen.id, f.alice.id, { title: "Book the van", cycleId: ev.id });
  return { kitchen, ev, existing };
}

// The §5.2 example, with its "existing-task-id" filled in.
const example = (existingId: string, extra: Record<string, unknown> = {}) => ({
  event: "Peach Please 2027",
  ...extra,
  tasks: [
    {
      ref: "loadin",
      title: "Kitchen tent load-in",
      branch: "Kitchen",
      phase: "Build",
      effort: "one_off",
      duration: "half_day",
      capacity: 4,
      openness: "request",
      critical: false,
      tags: ["heavy-lifting"],
      requirements: [{ type: "custom", mode: "soft_priority", flag: "forklift" }],
      milestones: [{ label: "Gear on site", date: { type: "absolute", date: "2027-06-02" }, is_deadline: true }],
      description: "Get the tent up.",
    },
    { ref: "rig", title: "Rig overhead lighting", branch: "Kitchen", effort: "one_off", dependsOn: ["loadin"] },
    { ref: "light", title: "Lighting check", branch: "Kitchen", effort: "one_off", dependsOn: ["rig", existingId] },
    { ref: "tent-sub", title: "Order tent pegs", parent: "loadin", effort: "one_off" },
  ],
});

describe("the §5.2 example", () => {
  beforeEach(resetDatabase);

  it("is a dry run unless told otherwise, and writes nothing", async () => {
    const f = await agentFixtures(READ_WRITE);
    const w = await world(f);
    const { raw } = await writer(f);
    const before = await taskCount();
    for (const args of [example(w.existing.id), example(w.existing.id, { dry_run: true })]) {
      const res = await callTool(raw, "plan_tasks", args);
      expect(res.isError).toBe(false);
      expect(res.data).toMatchObject({ dry_run: true, valid: true, would_create: 4, errors: [] });
      expect(res.data.created.map((c: { ref: string; id: unknown }) => [c.ref, c.id])).toEqual([["loadin", null], ["rig", null], ["light", null], ["tent-sub", null]]);
      expect(res.data.edges).toHaveLength(3);
    }
    expect(await taskCount()).toBe(before);
  });

  it("creates the whole graph in a real run, marked, placed and linked", async () => {
    const f = await agentFixtures(READ_WRITE);
    const w = await world(f);
    const { raw, token } = await writer(f);
    const res = await callTool(raw, "plan_tasks", example(w.existing.id, { dry_run: false, idempotency_key: "kitchen-tent-1" }));
    expect(res.isError).toBe(false);
    expect(res.data.dry_run).toBe(false);
    const ids = Object.fromEntries(res.data.created.map((c: { ref: string; id: string; url: string }) => [c.ref, c.id]));
    expect(res.data.created[0].url).toBe(`/tasks/${ids.loadin}`);

    const rows = await db.select().from(task).where(inArray(task.id, Object.values(ids) as string[]));
    expect(rows).toHaveLength(4);
    for (const r of rows) expect(r).toMatchObject({ createdViaTokenId: token.id, createdBy: f.alice.id, branchId: w.kitchen.id, cycleId: w.ev.id });
    const sub = rows.find((r) => r.id === ids["tent-sub"])!;
    expect(sub.parentTaskId).toBe(ids.loadin);
    expect(sub.phaseId).toBe(rows.find((r) => r.id === ids.loadin)!.phaseId);
    expect(rows.find((r) => r.id === ids.loadin)).toMatchObject({ capacity: 4, tags: ["heavy-lifting"] });

    const deps = await db.select().from(taskDependency);
    expect(deps.map((d) => `${d.taskId}>${d.dependsOnTaskId}`).sort()).toEqual(
      [`${ids.rig}>${ids.loadin}`, `${ids.light}>${ids.rig}`, `${ids.light}>${w.existing.id}`].sort(),
    );
    expect(await db.select().from(requirement).where(eq(requirement.taskId, ids.loadin))).toHaveLength(1);
    const [ms] = await db.select().from(taskMilestone).where(eq(taskMilestone.taskId, ids.loadin));
    expect(ms).toMatchObject({ label: "Gear on site", isDeadline: true });
    const [log] = await db.select().from(mcpCallLog).where(eq(mcpCallLog.tool, "plan_tasks"));
    expect(log).toMatchObject({ isWrite: true, outcome: "ok", idempotencyKey: "kitchen-tent-1" });
  });

  it("a retry with the same key creates nothing twice, even in parallel", async () => {
    const f = await agentFixtures(READ_WRITE);
    const w = await world(f);
    const { raw } = await writer(f);
    const args = example(w.existing.id, { dry_run: false, idempotency_key: "k" });
    const [a, b] = await Promise.all([callTool(raw, "plan_tasks", args), callTool(raw, "plan_tasks", args)]);
    expect(a.isError).toBe(false);
    expect(b.isError).toBe(false);
    expect(a.data.created.map((c: { id: string }) => c.id)).toEqual(b.data.created.map((c: { id: string }) => c.id));
    expect([a.data.replayed, b.data.replayed].filter(Boolean)).toHaveLength(1);
    const again = await callTool(raw, "plan_tasks", args);
    expect(again.data.replayed).toBe(true);
    expect(await taskCount()).toBe(1 + 1 + 4); // Admins task, the existing one, four new
    expect(await db.select().from(taskDependency)).toHaveLength(3);
  });

  it("a different tool cannot reuse the key", async () => {
    const f = await agentFixtures(READ_WRITE);
    const w = await world(f);
    const { raw } = await writer(f);
    await callTool(raw, "create_task", { title: "x", branch: "Kitchen", effort: "one_off", idempotency_key: "shared" });
    const res = await callTool(raw, "plan_tasks", example(w.existing.id, { dry_run: false, idempotency_key: "shared" }));
    expect(res.isError).toBe(true);
    expect(res.data.error).toMatch(/different tool/);
  });
});

describe("validation, reported by a dry run and enforced by a real one", () => {
  beforeEach(resetDatabase);

  const bad = (tasks: unknown[], extra: Record<string, unknown> = {}) => ({ event: "Peach Please 2027", tasks, ...extra });
  const t = (ref: string, extra: Record<string, unknown> = {}) => ({ ref, title: `T ${ref}`, branch: "Kitchen", effort: "one_off", ...extra });

  it("reports every error at once: a cycle, a dangling reference, a duplicate ref, an unknown branch", async () => {
    const f = await agentFixtures(READ_WRITE);
    await world(f);
    const { raw } = await writer(f);
    const args = bad([t("a", { dependsOn: ["b"] }), t("b", { dependsOn: ["a"] }), t("c", { dependsOn: ["ghost"] }), t("c"), t("d", { branch: "Nowhere" })]);
    const dry = await callTool(raw, "plan_tasks", args);
    expect(dry.isError).toBe(false);
    expect(dry.data.valid).toBe(false);
    const text = dry.data.errors.join("\n");
    expect(text).toMatch(/cycle/);
    expect(text).toMatch(/"ghost"/);
    expect(text).toMatch(/more than once/);
    expect(text).toMatch(/No branch named "Nowhere"/);
    const real = await callTool(raw, "plan_tasks", { ...args, dry_run: false });
    expect(real.isError).toBe(true);
    expect(real.data.error).toMatch(/Nothing was created/);
    expect(await taskCount()).toBe(2);
  });

  it("refuses more than 100 tasks in a call", async () => {
    const f = await agentFixtures(READ_WRITE);
    await world(f);
    const { raw } = await writer(f);
    const tasks = Array.from({ length: 101 }, (_, i) => t(`t${i}`));
    const dry = await callTool(raw, "plan_tasks", bad(tasks));
    expect(dry.data.valid).toBe(false);
    expect(dry.data.errors.join(" ")).toMatch(/at most 100/);
    const real = await callTool(raw, "plan_tasks", bad(tasks, { dry_run: false }));
    expect(real.isError).toBe(true);
    expect(await taskCount()).toBe(2);
    const hundred = await callTool(raw, "plan_tasks", bad(tasks.slice(0, 100), { dry_run: false }));
    expect(hundred.isError).toBe(false);
    expect(await taskCount()).toBe(102);
  });

  it("holds the daily cap, in a dry run and a real one", async () => {
    const f = await agentFixtures(READ_WRITE);
    const w = await world(f);
    const { raw, token } = await writer(f);
    await db.insert(task).values(
      Array.from({ length: DAILY_TASK_CAP - 1 }, (_, i) => ({
        communityId: f.community.id,
        branchId: w.kitchen.id,
        title: `bulk ${i}`,
        effort: "one_off" as const,
        effortMagnitude: { duration: "few_hours" },
        createdBy: f.alice.id,
        createdViaTokenId: token.id,
      })),
    );
    const two = bad([t("a"), t("b")]);
    const dry = await callTool(raw, "plan_tasks", two);
    expect(dry.data.valid).toBe(false);
    expect(dry.data.errors.join(" ")).toMatch(/limit is 200/);
    const before = await taskCount();
    const real = await callTool(raw, "plan_tasks", { ...two, dry_run: false });
    expect(real.isError).toBe(true);
    expect(real.data.error).toMatch(/limit is 200/);
    expect(await taskCount()).toBe(before);
    expect((await callTool(raw, "plan_tasks", { ...bad([t("a")]), dry_run: false })).isError).toBe(false); // the 200th
  });

  it("makes a subtask take its parent's placement, and refuses another", async () => {
    const f = await agentFixtures(READ_WRITE);
    const w = await world(f);
    await db.insert(branch).values({ communityId: f.community.id, name: "Bar" });
    const { raw } = await writer(f);
    const dry = await callTool(raw, "plan_tasks", bad([t("p"), t("s", { parent: "p", branch: "Bar" })]));
    expect(dry.data.errors.join(" ")).toMatch(/takes the parent's branch/);
    const onExisting = await callTool(raw, "plan_tasks", bad([{ ref: "s", title: "Sub", parent: w.existing.id, effort: "one_off" }], { dry_run: false }));
    expect(onExisting.isError).toBe(false);
    const [row] = await db.select().from(task).where(eq(task.title, "Sub"));
    expect(row).toMatchObject({ parentTaskId: w.existing.id, branchId: w.kitchen.id });
  });

  it("warns about a near-duplicate title without refusing", async () => {
    const f = await agentFixtures(READ_WRITE);
    await world(f);
    const { raw } = await writer(f);
    const dry = await callTool(raw, "plan_tasks", bad([t("a", { title: "Book the vans" })]));
    expect(dry.data.valid).toBe(true);
    expect(dry.data.warnings.join(" ")).toMatch(/close to the title/);
  });
});

describe("what is refused", () => {
  beforeEach(resetDatabase);
  const small = { event: "Peach Please 2027", dry_run: false, tasks: [{ ref: "a", title: "A", branch: "Kitchen", effort: "one_off" }] };

  it("a read-only token, a Read-only community, and Tasks unticked", async () => {
    const f = await agentFixtures(READ_WRITE);
    await world(f);
    const { raw: readRaw } = await connect(f.alice);
    const r1 = await callTool(readRaw, "plan_tasks", small);
    expect(r1.isError).toBe(true);
    expect(r1.data.error).toMatch(/doesn't have write access/);
    const { raw } = await writer(f);
    await updateAgentSettings(f.alice, { agentAccess: "read" });
    expect((await callTool(raw, "plan_tasks", small)).data.error).toMatch(/read but not write/);
    await updateAgentSettings(f.alice, { agentAccess: "read_write", agentAreas: [] });
    expect((await callTool(raw, "plan_tasks", small)).isError).toBe(true);
    expect(await taskCount()).toBe(2);
  });

  it("a member who does not curate gets a plain refusal pointing at propose_task, and no fallback", async () => {
    const f = await agentFixtures(READ_WRITE);
    await world(f);
    const { raw } = await writer(f, f.bob);
    const real = await callTool(raw, "plan_tasks", small);
    expect(real.isError).toBe(true);
    expect(real.data.code).toBe("forbidden");
    expect(real.data.error).toMatch(/propose_task/);
    const dry = await callTool(raw, "plan_tasks", { ...small, dry_run: true });
    expect(dry.data.valid).toBe(false);
    expect(dry.data.errors.join(" ")).toMatch(/Kitchen.*Peach Please 2027.*propose_task/);
    expect(await taskCount()).toBe(2);
  });

  it("curation is per placement: a curator of one branch cannot plan into another", async () => {
    const f = await agentFixtures(READ_WRITE);
    const w = await world(f);
    await holdGrantTask(f.bob, f.branch.id, "task_curation");
    const { raw } = await writer(f, f.bob);
    const both = { ...small, tasks: [{ ref: "a", title: "A", branch: "Fruit", effort: "one_off" }, { ref: "b", title: "B", branch: "Kitchen", effort: "one_off" }] };
    const res = await callTool(raw, "plan_tasks", both);
    expect(res.isError).toBe(true);
    expect(res.data.error).toMatch(/Kitchen/);
    expect(res.data.error).not.toMatch(/branch "Fruit"/);
    expect(await taskCount()).toBe(3); // Admins, the grant task, the existing one
    const ok = await callTool(raw, "plan_tasks", { event: undefined, dry_run: false, tasks: [{ ref: "a", title: "A", branch: "Fruit", effort: "one_off" }] });
    expect(ok.isError).toBe(false);
    void w;
  });

  it("a reference to a task that carries a permission grant", async () => {
    const f = await agentFixtures(READ_WRITE);
    await world(f);
    const grantTask = await holdGrantTask(f.alice, f.branch.id, "task_curation");
    const { raw } = await writer(f);
    const before = await taskCount();
    const args = { ...small, tasks: [{ ...small.tasks[0], dependsOn: [grantTask.id] }] };
    const dry = await callTool(raw, "plan_tasks", { ...args, dry_run: true });
    expect(dry.data.valid).toBe(false);
    expect(dry.data.errors.join(" ")).toMatch(/permission grant/);
    expect((await callTool(raw, "plan_tasks", args)).isError).toBe(true);
    const parent = await callTool(raw, "plan_tasks", { ...small, tasks: [{ ref: "s", title: "S", parent: grantTask.id, effort: "one_off" }] });
    expect(parent.isError).toBe(true);
    expect(await taskCount()).toBe(before);
  });

  it("ids and names from another community", async () => {
    const f = await agentFixtures(READ_WRITE);
    await world(f);
    const [c2] = await db.insert(community).values({ name: "Elsewhere" }).returning();
    const [b2] = await db.insert(branch).values({ communityId: c2.id, name: "Cellar" }).returning();
    const [ev2] = await db.insert(cycle).values({ communityId: c2.id, name: "Their fair" } as never).returning();
    const foreign = await insertTask(c2.id, b2.id, f.alice.id, { title: "Foreign" });
    const { raw } = await writer(f);
    const before = await taskCount();
    const cases: Record<string, unknown>[] = [
      { ...small, tasks: [{ ...small.tasks[0], dependsOn: [foreign.id] }] },
      { ...small, tasks: [{ ref: "s", title: "S", parent: foreign.id, effort: "one_off" }] },
      { ...small, tasks: [{ ...small.tasks[0], branch: b2.id }] },
      { ...small, tasks: [{ ...small.tasks[0], branch: "Cellar" }] },
      { ...small, event: ev2.id },
      { ...small, tasks: [{ ...small.tasks[0], requirements: [{ type: "completed_task", completed_task_id: foreign.id }] }] },
    ];
    for (const args of cases) {
      const res = await callTool(raw, "plan_tasks", args);
      expect(res.isError, JSON.stringify(args)).toBe(true);
    }
    expect(await taskCount()).toBe(before);
  });
});
