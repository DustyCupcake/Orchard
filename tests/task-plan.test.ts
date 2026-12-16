import { beforeEach, describe, expect, it } from "vitest";
import { count, eq } from "drizzle-orm";
import { db } from "@/db";
import { community, cycle, mcpCallLog, phase, task } from "@/db/schema";
import { createAgentToken } from "@/lib/agents/tokens";
import { MAX_TASKS_PER_PLAN, planTaskGraph, validateTaskGraph, type ExistingTaskFact, type PlanDraft, type PlanTaskDraft } from "@/lib/tasks/plan";
import { resetDatabase } from "./helpers";
import { agentFixtures } from "./mcp-helpers";

// docs/plans/mcp-interface-plan.md §9 S4c, the lib half: the pure graph checks,
// and the transaction's all-or-nothing, against a real database.

const draftTask = (ref: string, extra: Partial<PlanTaskDraft> = {}): PlanTaskDraft => ({
  ref,
  title: `Task ${ref}`,
  effort: "one_off",
  effortMagnitude: { duration: "few_hours" },
  branchId: "b1",
  dependsOn: [],
  requirements: [],
  milestones: [],
  ...extra,
});
const plan = (...tasks: PlanTaskDraft[]): PlanDraft => ({ cycleId: null, tasks });
const messages = (d: PlanDraft, existing = new Map<string, ExistingTaskFact>()) => validateTaskGraph(d, existing).issues.map((i) => i.message);

describe("validateTaskGraph (pure)", () => {
  it("accepts a good graph and orders a parent before its subtasks", () => {
    const check = validateTaskGraph(plan(draftTask("sub", { parent: "main", branchId: undefined }), draftTask("main"), draftTask("later", { dependsOn: ["main", "sub"] })), new Map());
    expect(check.issues).toEqual([]);
    expect(check.order.indexOf("main")).toBeLessThan(check.order.indexOf("sub"));
    expect(check.placements.get("sub")).toMatchObject({ branchId: "b1" });
  });

  it("names the refs on a dependency cycle", () => {
    const m = messages(plan(draftTask("a", { dependsOn: ["c"] }), draftTask("b", { dependsOn: ["a"] }), draftTask("c", { dependsOn: ["b"] })));
    expect(m.join(" ")).toMatch(/cycle.*a -> c -> b -> a/);
  });

  it("refuses a dangling reference, a self-dependency, a duplicate ref and a parent loop", () => {
    expect(messages(plan(draftTask("a", { dependsOn: ["nope"] }))).join(" ")).toMatch(/"nope".*not a task in this community/);
    expect(messages(plan(draftTask("a", { dependsOn: ["a"] })))).toContain("A task cannot depend on itself.");
    expect(messages(plan(draftTask("a"), draftTask("a"))).join(" ")).toMatch(/used more than once/);
    expect(messages(plan(draftTask("a", { parent: "b" }), draftTask("b", { parent: "a" }))).join(" ")).toMatch(/Parents form a loop/);
  });

  it("refuses more than the per-call cap", () => {
    const tasks = Array.from({ length: MAX_TASKS_PER_PLAN + 1 }, (_, i) => draftTask(`t${i}`));
    expect(messages(plan(...tasks)).join(" ")).toMatch(/at most 100 tasks/);
    expect(messages(plan(...tasks.slice(0, MAX_TASKS_PER_PLAN)))).toEqual([]);
  });

  it("makes a subtask take its parent's placement, and refuses another", () => {
    const parentFact = { id: "p", branchId: "b9", cycleId: null, phaseId: null, hasGrant: false };
    const ok = validateTaskGraph(plan(draftTask("s", { parent: "p", branchId: undefined })), new Map([["p", parentFact]]));
    expect(ok.issues).toEqual([]);
    expect(ok.placements.get("s")?.branchId).toBe("b9");
    expect(messages(plan(draftTask("s", { parent: "p", branchId: "b1" })), new Map([["p", parentFact]])).join(" ")).toMatch(/takes the parent's branch/);
  });

  it("refuses a task that carries a grant, a second deadline, and an endorsed task with no window", () => {
    const granted = new Map([["g", { id: "g", branchId: "b1", cycleId: null, phaseId: null, hasGrant: true }]]);
    expect(messages(plan(draftTask("a", { dependsOn: ["g"] })), granted).join(" ")).toMatch(/permission grant/);
    const ms = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `m${i}`, date: { type: "absolute" as const, date: "2027-01-01" }, isDeadline: true }));
    expect(messages(plan(draftTask("a", { milestones: ms(2) }))).join(" ")).toMatch(/Only one milestone/);
    expect(messages(plan(draftTask("a", { openness: "community_endorsed" }))).join(" ")).toMatch(/browse period end/);
  });
});

describe("planTaskGraph: all or nothing", () => {
  beforeEach(resetDatabase);

  it("a failure on a later step rolls back every task, and stores no idempotency key", async () => {
    const f = await agentFixtures({ agentAccess: "read_write", agentAreas: ["tasks"] });
    const [c] = await db.select().from(community);
    const { token } = await createAgentToken(f.alice, {
      label: "t",
      areas: ["tasks"],
      writeAreas: ["tasks"],
      expiresInDays: 30,
      acknowledgedNoticeVersion: c.agentNoticeVersion,
      acknowledged: true,
    });
    const [a] = await db.insert(cycle).values({ communityId: f.community.id, name: "A" } as never).returning();
    const [b] = await db.insert(cycle).values({ communityId: f.community.id, name: "B" } as never).returning();
    const [otherPhase] = await db.insert(phase).values({ cycleId: b.id, name: "Elsewhere", order: 1 } as never).returning();
    const before = (await db.select({ n: count() }).from(task))[0].n;

    const draft: PlanDraft = {
      cycleId: a.id,
      tasks: [
        draftTask("one", { branchId: f.branch.id }),
        // Valid on its face; the commit finds the phase is not in this task's event.
        draftTask("two", {
          branchId: f.branch.id,
          milestones: [{ label: "m", date: { type: "relative", date: "2027-06-01", parent: "phase", phaseId: otherPhase.id } }],
        }),
      ],
    };
    await expect(
      planTaskGraph(f.alice, draft, { dryRun: false, viaTokenId: token.id, idempotencyKey: "boom" }),
    ).rejects.toThrow(/Phase must belong/);
    expect((await db.select({ n: count() }).from(task))[0].n).toBe(before);
    expect(await db.select().from(mcpCallLog).where(eq(mcpCallLog.idempotencyKey, "boom"))).toHaveLength(0);
  });
});
