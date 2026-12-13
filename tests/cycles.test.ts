import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { community, cycle, member, permissionGrant, requirement, task, taskDependency, taskMilestone, tier } from "@/db/schema";
import {
  closeCycle,
  createCycle,
  getCycle,
  listCycles,
  previewClonePreviousCycle,
  updateCycleSettings,
  updateCycleSettingsInput,
  updatePhaseHighlight,
} from "@/lib/cycles";
import { claimAsShadow, claimTask, createRequirement } from "@/lib/tasks";
import { ConflictError, ConfirmationRequiredError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { createFixtures, grantPermission, resetDatabase } from "./helpers";
import { listSuggestionsForTasks } from "@/lib/tasks/suggestions";

async function enableCycles(communityId: string, cycleInitiationTierId?: string) {
  await db
    .update(community)
    .set({ cyclesEnabled: true, cycleInitiationTierId: cycleInitiationTierId ?? null })
    .where(eq(community.id, communityId));
}

async function insertTask(
  communityId: string,
  branchId: string,
  createdBy: string,
  overrides: Partial<typeof task.$inferInsert> = {},
) {
  const [row] = await db
    .insert(task)
    .values({
      communityId,
      branchId,
      title: "Order the seedlings",
      effort: "one_off",
      effortMagnitude: { duration: "few_hours" },
      createdBy,
      ...overrides,
    })
    .returning();
  return row;
}

async function suggestedFor(taskId: string) {
  const people = (await listSuggestionsForTasks([taskId])).get(taskId) ?? [];
  return people.map((p) => ({ memberId: p.memberId, reasons: p.reasons }));
}

describe("cycle creation", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("rejects creating a cycle when the Community hasn't turned cycles on", async () => {
    const { alice } = await createFixtures();
    await expect(createCycle(alice, { source: "blank", name: "2027 Season" })).rejects.toThrow(
      ConflictError,
    );
  });

  it("creates a blank cycle, active immediately, with no automated round gating", async () => {
    const { community: testCommunity, alice } = await createFixtures();
    await enableCycles(testCommunity.id);

    const created = await createCycle(alice, { source: "blank", name: "2027 Season" });
    expect(created.status).toBe("active");
    expect(created.sourceType).toBe("blank");
    expect(created.startedBy).toBe(alice.id);
  });

  it("attaches phases defined at creation time", async () => {
    const { community: testCommunity, alice } = await createFixtures();
    await enableCycles(testCommunity.id);

    const created = await createCycle(alice, {
      source: "blank",
      name: "2027 Season",
      phases: [
        { name: "Procurement", order: 1 },
        { name: "Build", order: 2 },
      ],
    });

    const withPhases = await getCycle(alice, created.id);
    expect(withPhases.phases.map((p) => p.name)).toEqual(["Procurement", "Build"]);
    expect(withPhases.phases.every((p) => p.startDate === null)).toBe(true);
  });

  it("gates initiation on the configured Tier, when one is set", async () => {
    const { community: testCommunity, alice } = await createFixtures();
    const [experienced] = await db
      .insert(tier)
      .values({ communityId: testCommunity.id, name: "Experienced" })
      .returning();
    await enableCycles(testCommunity.id, experienced.id);

    await expect(
      createCycle(alice, { source: "blank", name: "2027 Season" }),
    ).rejects.toThrow(ForbiddenError);

    await db.update(member).set({ tierIds: [experienced.id] }).where(eq(member.id, alice.id));
    const [eligibleAlice] = await db.select().from(member).where(eq(member.id, alice.id));

    const created = await createCycle(eligibleAlice, { source: "blank", name: "2027 Season" });
    expect(created.name).toBe("2027 Season");
  });

  it("with no Tier configured, any member may initiate", async () => {
    const { community: testCommunity, bob } = await createFixtures();
    await enableCycles(testCommunity.id);

    const created = await createCycle(bob, { source: "blank", name: "2027 Season" });
    expect(created.startedBy).toBe(bob.id);
  });
});

// docs/plans/development-plan.md's Phase 65 — "starting a second Cycle while
// one's already open now shows an explicit confirmation step naming
// the cycle that's already open, rather than silently succeeding."
describe("createCycle's already-open-cycle confirmation", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("rejects a second cycle while one's already open, naming it, unless confirmed", async () => {
    const { community: testCommunity, alice } = await createFixtures();
    await enableCycles(testCommunity.id);
    await createCycle(alice, { source: "blank", name: "2026 Season" });

    await expect(createCycle(alice, { source: "blank", name: "2027 Season" })).rejects.toThrow(
      ConfirmationRequiredError,
    );
    await expect(createCycle(alice, { source: "blank", name: "2027 Season" })).rejects.toThrow(
      /2026 Season/,
    );

    const created = await createCycle(alice, { source: "blank", name: "2027 Season", confirmed: true });
    expect(created.name).toBe("2027 Season");
  });

  it("never blocks the very first cycle, or a fresh one once the only open cycle has closed", async () => {
    const { community: testCommunity, alice } = await createFixtures();
    await enableCycles(testCommunity.id);
    const first = await createCycle(alice, { source: "blank", name: "2026 Season" });

    await closeCycle(alice, first.id);
    const second = await createCycle(alice, { source: "blank", name: "2027 Season" });
    expect(second.name).toBe("2027 Season");
  });
});

describe("cloning the previous cycle", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("fails with no previous cycle to clone", async () => {
    const { community: testCommunity, alice } = await createFixtures();
    await enableCycles(testCommunity.id);

    await expect(
      createCycle(alice, { source: "clone_previous", name: "2027 Season" }),
    ).rejects.toThrow(NotFoundError);
  });

  it("clones phases, tasks (reset to unclaimed), requirements, and in-set dependencies", async () => {
    const { community: testCommunity, branch, alice } = await createFixtures();
    await enableCycles(testCommunity.id);

    const previous = await createCycle(alice, {
      source: "blank",
      name: "2026 Season",
      phases: [
        { name: "Procurement", order: 1 },
        { name: "Build", order: 2 },
      ],
    });
    const previousWithPhases = await getCycle(alice, previous.id);
    const buildPhase = previousWithPhases.phases.find((p) => p.name === "Build")!;

    const prerequisite = await insertTask(testCommunity.id, branch.id, alice.id, {
      cycleId: previous.id,
      title: "Set up the tool shed",
    });
    const gated = await insertTask(testCommunity.id, branch.id, alice.id, {
      cycleId: previous.id,
      phaseId: buildPhase.id,
      title: "Build the arbor",
      capacity: 3,
    });
    await createRequirement(alice, gated.id, {
      type: "custom",
      value: { flag: "power_tool_cert" },
    });
    await db.insert(taskDependency).values({
      taskId: gated.id,
      dependsOnTaskId: prerequisite.id,
    });

    // Standing task, not part of the cycle — its dependency shouldn't
    // be dragged along, and the task itself shouldn't be cloned.
    const standing = await insertTask(testCommunity.id, branch.id, alice.id, {
      title: "Ongoing: check the mail",
    });
    await db.insert(taskDependency).values({
      taskId: gated.id,
      dependsOnTaskId: standing.id,
    });

    const cloned = await createCycle(alice, { source: "clone_previous", name: "2027 Season", confirmed: true });
    expect(cloned.sourceType).toBe("pack");

    const clonedWithPhases = await getCycle(alice, cloned.id);
    expect(clonedWithPhases.phases.map((p) => p.name)).toEqual(["Procurement", "Build"]);
    const clonedBuildPhase = clonedWithPhases.phases.find((p) => p.name === "Build")!;

    // The Backstop task every cycle is born with (docs/cycle-scope-
    // remediation-plan.md §4.7) clones like any other task.
    const clonedTasks = await db.select().from(task).where(eq(task.cycleId, cloned.id));
    expect(clonedTasks).toHaveLength(3);

    const clonedGated = clonedTasks.find((t) => t.title === "Build the arbor")!;
    expect(clonedGated.status).toBe("unclaimed");
    expect(clonedGated.clonedFromTaskId).toBe(gated.id);
    expect(clonedGated.capacity).toBe(3);
    expect(clonedGated.phaseId).toBe(clonedBuildPhase.id);

    const clonedPrerequisite = clonedTasks.find((t) => t.title === "Set up the tool shed")!;

    const clonedRequirements = await db
      .select()
      .from(requirement)
      .where(eq(requirement.taskId, clonedGated.id));
    expect(clonedRequirements).toHaveLength(1);
    expect((clonedRequirements[0].value as { flag: string }).flag).toBe("power_tool_cert");

    const clonedDeps = await db
      .select()
      .from(taskDependency)
      .where(eq(taskDependency.taskId, clonedGated.id));
    expect(clonedDeps).toHaveLength(1);
    expect(clonedDeps[0].dependsOnTaskId).toBe(clonedPrerequisite.id);

    // The original cycle's tasks are untouched.
    const originalGated = await db.select().from(task).where(eq(task.id, gated.id));
    expect(originalGated[0].cycleId).toBe(previous.id);
  });

  it("clones the most recently started cycle when several exist", async () => {
    const { community: testCommunity, branch, alice } = await createFixtures();
    await enableCycles(testCommunity.id);

    const older = await createCycle(alice, { source: "blank", name: "2025 Season" });
    const newer = await createCycle(alice, { source: "blank", name: "2026 Season", confirmed: true });
    // startedAt is set to `new Date()` on creation, close enough in time
    // that relying on clock granularity alone would be flaky — pin the
    // order explicitly instead.
    await db
      .update(cycle)
      .set({ startedAt: new Date("2025-01-01T00:00:00Z") })
      .where(eq(cycle.id, older.id));
    await db
      .update(cycle)
      .set({ startedAt: new Date("2026-01-01T00:00:00Z") })
      .where(eq(cycle.id, newer.id));

    await insertTask(testCommunity.id, branch.id, alice.id, {
      cycleId: older.id,
      title: "Only in the older cycle",
    });
    await insertTask(testCommunity.id, branch.id, alice.id, {
      cycleId: newer.id,
      title: "Only in the newer cycle",
    });

    const cloned = await createCycle(alice, { source: "clone_previous", name: "2027 Season", confirmed: true });
    const clonedTasks = await db.select().from(task).where(eq(task.cycleId, cloned.id));
    // The newer cycle's own Backstop task clones over too.
    expect(clonedTasks.map((t) => t.title).sort()).toEqual(["Backstop", "Only in the newer cycle"]);

    // listCycles should reflect the same most-recent-first ordering.
    const all = await listCycles(alice);
    expect(all.map((c) => c.name)).toEqual(["2027 Season", "2026 Season", "2025 Season"]);
  });

  it("suggests a shadow of the source task for the cloned one, and only that", async () => {
    const { community: testCommunity, branch, alice, bob } = await createFixtures();
    await enableCycles(testCommunity.id);

    const previous = await createCycle(alice, { source: "blank", name: "2026 Season" });
    const shadowed = await insertTask(testCommunity.id, branch.id, alice.id, {
      cycleId: previous.id,
      title: "Water the trees",
    });
    const unshadowed = await insertTask(testCommunity.id, branch.id, alice.id, {
      cycleId: previous.id,
      title: "Prune the hedges",
    });
    await claimTask(alice, shadowed.id);
    await claimAsShadow(bob, shadowed.id);
    await claimTask(alice, unshadowed.id);

    const cloned = await createCycle(alice, { source: "clone_previous", name: "2027 Season", confirmed: true });
    const clonedTasks = await db.select().from(task).where(eq(task.cycleId, cloned.id));

    const clonedShadowed = clonedTasks.find((t) => t.title === "Water the trees")!;
    expect(await suggestedFor(clonedShadowed.id)).toEqual([{ memberId: bob.id, reasons: ["shadowed"] }]);

    const clonedUnshadowed = clonedTasks.find((t) => t.title === "Prune the hedges")!;
    expect(await suggestedFor(clonedUnshadowed.id)).toEqual([]);
  });

  it("suggests every shadow when a task had more than one, earliest first", async () => {
    const { community: testCommunity, branch, alice, bob } = await createFixtures();
    const [carol] = await db
      .insert(member)
      .values({ communityId: testCommunity.id, name: "Carol" })
      .returning();
    await enableCycles(testCommunity.id);

    const previous = await createCycle(alice, { source: "blank", name: "2026 Season" });
    const t = await insertTask(testCommunity.id, branch.id, alice.id, {
      cycleId: previous.id,
      capacity: 1,
    });
    await claimTask(alice, t.id);
    await claimAsShadow(bob, t.id);
    await claimAsShadow(carol, t.id);

    const cloned = await createCycle(alice, { source: "clone_previous", name: "2027 Season", confirmed: true });
    const [clonedTask] = await db
      .select()
      .from(task)
      .where(and(eq(task.cycleId, cloned.id), eq(task.clonedFromTaskId, t.id)));
    expect(await suggestedFor(clonedTask.id)).toEqual([
      { memberId: bob.id, reasons: ["shadowed"] },
      { memberId: carol.id, reasons: ["shadowed"] },
    ]);
  });

  it("copies permission grants from cloned tasks", async () => {
    const { community: testCommunity, branch, alice } = await createFixtures();
    await enableCycles(testCommunity.id);

    const previous = await createCycle(alice, { source: "blank", name: "2026 Season" });
    const adminTask = await insertTask(testCommunity.id, branch.id, alice.id, {
      cycleId: previous.id,
      title: "Admins",
    });
    await grantPermission(testCommunity.id, "kitchen", adminTask.id);
    // Sensitive modules (admin here) are never carried by a clone.
    await grantPermission(testCommunity.id, "admin", adminTask.id);

    const cloned = await createCycle(alice, { source: "clone_previous", name: "2027 Season", confirmed: true });
    const clonedTasks = await db.select().from(task).where(eq(task.cycleId, cloned.id));
    // The new cycle's own fresh Backstop task sits alongside the clone of "Admins".
    expect(clonedTasks).toHaveLength(2);

    const clonedAdmin = clonedTasks.find((ct) => ct.title === "Admins")!;
    const clonedGrants = await db
      .select()
      .from(permissionGrant)
      .where(eq(permissionGrant.taskId, clonedAdmin.id));
    expect(clonedGrants.map((g) => g.moduleKey)).toEqual(["kitchen"]);
  });
});

// docs/plans/development-plan.md's Phase 44 — the Pack import date preview,
// a pure non-mutating computation the Calendar view's "start a new
// cycle" flow calls before anything actually clones.
describe("previewClonePreviousCycle", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("returns null with no previous cycle to clone", async () => {
    const { alice, community: testCommunity } = await createFixtures();
    await enableCycles(testCommunity.id);
    expect(await previewClonePreviousCycle(alice, "2027-01-01", "2027-12-31")).toBeNull();
  });

  it("resolves phase and milestone dates against the hypothetical destination, matching what a real clone produces", async () => {
    const { alice, branch, community: testCommunity } = await createFixtures();
    await enableCycles(testCommunity.id);

    const previous = await createCycle(alice, {
      source: "blank",
      name: "2026 Season",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      phases: [{ name: "Build", order: 0, startDate: "2026-02-01", endDate: "2026-03-01" }],
    });
    const withPhases = await getCycle(alice, previous.id);
    const build = withPhases.phases[0];

    const gated = await insertTask(testCommunity.id, branch.id, alice.id, {
      cycleId: previous.id,
      phaseId: build.id,
      title: "Build the arbor",
    });
    await db.insert(taskMilestone).values({
      taskId: gated.id,
      phaseId: build.id,
      label: "Halfway check-in",
      dateType: "relative",
      relativeBasis: "between",
      relativeValue: 5000,
      parentType: "phase",
      status: "confirmed",
      proposedBy: alice.id,
      createdBy: alice.id,
    });

    const preview = await previewClonePreviousCycle(alice, "2027-03-01", "2027-11-30");
    expect(preview?.sourceCycleName).toBe("2026 Season");
    expect(preview?.phases).toEqual([{ name: "Build", order: 0, start: "2027-03-24", end: "2027-04-14" }]);
    expect(preview?.milestones).toEqual([
      { taskTitle: "Build the arbor", label: "Halfway check-in", phaseName: "Build", date: "2027-04-04" },
    ]);

    // The preview promises to match what a real clone + a real
    // updateCycleSettings call actually produces — prove it.
    const cloned = await createCycle(alice, { source: "clone_previous", name: "2027 Season", confirmed: true });
    await updateCycleSettings(alice, cloned.id, { startDate: "2027-03-01", endDate: "2027-11-30" });
    const clonedWithPhases = await getCycle(alice, cloned.id);
    expect(clonedWithPhases.phases[0].startDate).toBe(preview?.phases[0].start);
    expect(clonedWithPhases.phases[0].endDate).toBe(preview?.phases[0].end);
  });

  it("drops an absolute or still-pending milestone from the preview, same as a real clone", async () => {
    const { alice, bob, branch, community: testCommunity } = await createFixtures();
    await enableCycles(testCommunity.id);
    const previous = await createCycle(alice, { source: "blank", name: "2026 Season" });
    const t = await insertTask(testCommunity.id, branch.id, alice.id, { cycleId: previous.id });
    await claimTask(alice, t.id);

    await db.insert(taskMilestone).values({
      taskId: t.id,
      label: "Pinned",
      dateType: "absolute",
      absoluteDate: "2026-06-15",
      status: "confirmed",
      proposedBy: alice.id,
      createdBy: alice.id,
    });
    await db.insert(taskMilestone).values({
      taskId: t.id,
      label: "Unreviewed",
      dateType: "relative",
      relativeBasis: "start",
      relativeValue: 1,
      parentType: "cycle",
      status: "pending",
      proposedBy: bob.id,
      createdBy: bob.id,
    });

    const preview = await previewClonePreviousCycle(alice, "2027-01-01", "2027-12-31");
    expect(preview?.milestones).toHaveLength(0);
  });
});

describe("updatePhaseHighlight", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("sets and clears a phase's highlighted module", async () => {
    const { community: testCommunity, alice } = await createFixtures();
    await enableCycles(testCommunity.id);
    const cyc = await createCycle(alice, {
      source: "blank",
      name: "2027 Season",
      phases: [{ name: "Build", order: 0 }],
    });
    const withPhases = await getCycle(alice, cyc.id);
    const buildPhase = withPhases.phases[0];

    const updated = await updatePhaseHighlight(alice, buildPhase.id, "recruitment");
    expect(updated.highlightModuleKey).toBe("recruitment");

    const cleared = await updatePhaseHighlight(alice, buildPhase.id, null);
    expect(cleared.highlightModuleKey).toBeNull();
  });
});

// The event's own wall-clock, overriding Community.timeZone — see
// src/lib/dates/timezone.ts.
describe("updateCycleSettings time zone", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("sets an event's zone and clears it back to inheriting the Community's", async () => {
    const { community: testCommunity, alice } = await createFixtures();
    await enableCycles(testCommunity.id);
    const cyc = await createCycle(alice, { source: "blank", name: "2027 Reunion" });

    expect((await getCycle(alice, cyc.id)).timeZone).toBeNull();

    const updated = await updateCycleSettings(alice, cyc.id, { timeZone: "Asia/Tokyo" });
    expect(updated.timeZone).toBe("Asia/Tokyo");

    // Null means "inherit", not "UTC" — a community that later changes
    // its default shouldn't have every past event pinned to the old one.
    expect((await updateCycleSettings(alice, cyc.id, { timeZone: null })).timeZone).toBeNull();
  });

  // updateCycleSettings takes an already-parsed input; the Participation
  // action parses before calling it. Refused here rather than stored and
  // quietly read back as UTC, which would leave every time on this
  // event's programme an hour out from what was typed.
  it("refuses a zone that isn't one", () => {
    expect(() => updateCycleSettingsInput.parse({ timeZone: "Not/AZone" })).toThrow();
    expect(() => updateCycleSettingsInput.parse({ timeZone: "" })).toThrow();
    // Null clears it back to inheriting, and is not a bad value.
    expect(updateCycleSettingsInput.parse({ timeZone: null }).timeZone).toBeNull();
  });

  it("leaves the zone untouched when a save doesn't mention it", async () => {
    const { community: testCommunity, alice } = await createFixtures();
    await enableCycles(testCommunity.id);
    const cyc = await createCycle(alice, { source: "blank", name: "2027 Reunion" });
    await updateCycleSettings(alice, cyc.id, { timeZone: "Asia/Tokyo" });

    // Capacity and dates are the other fields on this same form.
    const afterDates = await updateCycleSettings(alice, cyc.id, { startDate: "2027-06-01", endDate: "2027-06-05" });
    expect(afterDates.timeZone).toBe("Asia/Tokyo");
  });

  // docs/plans/development-plan.md's Phase 65 — "closing locks everything
  // about that cycle, no exception," scoped to this phase's own owned
  // functions.
  it("rejects once the cycle is closed", async () => {
    const { community: testCommunity, alice } = await createFixtures();
    await enableCycles(testCommunity.id);
    const cyc = await createCycle(alice, {
      source: "blank",
      name: "2027 Season",
      phases: [{ name: "Build", order: 0 }],
    });
    const withPhases = await getCycle(alice, cyc.id);
    const buildPhase = withPhases.phases[0];
    await closeCycle(alice, cyc.id);

    await expect(updatePhaseHighlight(alice, buildPhase.id, "recruitment")).rejects.toThrow(ConflictError);
  });

  // Closing locks the event's settings too, not just its phases — an
  // event that has ended doesn't get its programme retimed after the
  // fact.
  it("rejects a settings change once the cycle is closed", async () => {
    const { community: testCommunity, alice } = await createFixtures();
    await enableCycles(testCommunity.id);
    const cyc = await createCycle(alice, { source: "blank", name: "2027 Reunion" });
    await closeCycle(alice, cyc.id);

    await expect(updateCycleSettings(alice, cyc.id, { timeZone: "Asia/Tokyo" })).rejects.toThrow(ConflictError);
  });
});
