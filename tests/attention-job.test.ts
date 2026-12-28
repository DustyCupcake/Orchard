import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { community, cycle, phase, task, taskAssignment, taskComment, taskDependency, taskMilestone } from "@/db/schema";
import { listComingUpTasks, recomputeAttentionLevels } from "@/lib/attention";
import { loadTaskDates } from "@/lib/attention/task-dates";
import { getCommunitySnapshot, getPersonalFeed } from "@/lib/dashboard";
import { claimTask, deescalateTask, escalateTask, getTask, listTasks, releaseTask } from "@/lib/tasks";
import { listCoordinationScopeTasks, quietestFirst } from "@/lib/tasks/coordination-dashboard";
import { createTaskMilestone, setTaskDeadline, setTaskMilestoneDone } from "@/lib/tasks/milestones";
import { createFixtures, grantPermission, resetDatabase } from "./helpers";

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
      title: "Some task",
      effort: "one_off",
      effortMagnitude: { duration: "few_hours" },
      createdBy,
      ...overrides,
    })
    .returning();
  return row;
}

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

describe("recomputeAttentionLevels", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("flags a stale unclaimed task and leaves a fresh one alone", async () => {
    const { branch, alice } = await createFixtures();
    const stale = await insertTask(alice.communityId, branch.id, alice.id, {
      statusChangedAt: daysAgo(20),
    });
    const fresh = await insertTask(alice.communityId, branch.id, alice.id);

    const result = await recomputeAttentionLevels();
    expect(result.updated).toBe(1);

    const [staleRow] = await db.select().from(task).where(eq(task.id, stale.id));
    const [freshRow] = await db.select().from(task).where(eq(task.id, fresh.id));
    expect(staleRow.attentionLevel).toBe("hard");
    expect(freshRow.attentionLevel).toBe("ok");
  });

  it("is idempotent — a second run with nothing changed updates nothing", async () => {
    const { branch, alice } = await createFixtures();
    await insertTask(alice.communityId, branch.id, alice.id, { statusChangedAt: daysAgo(20) });

    await recomputeAttentionLevels();
    const second = await recomputeAttentionLevels();
    expect(second.updated).toBe(0);
  });

  it("never flags a done task", async () => {
    const { branch, alice } = await createFixtures();
    const done = await insertTask(alice.communityId, branch.id, alice.id, {
      status: "done",
      statusChangedAt: daysAgo(90),
    });

    await recomputeAttentionLevels();
    const [row] = await db.select().from(task).where(eq(task.id, done.id));
    expect(row.attentionLevel).toBe("ok");
  });

  it("exempts a task blocked on an unfinished dependency, even if old", async () => {
    const { branch, alice } = await createFixtures();
    const prerequisite = await insertTask(alice.communityId, branch.id, alice.id);
    const blocked = await insertTask(alice.communityId, branch.id, alice.id, {
      statusChangedAt: daysAgo(90),
    });
    await db.insert(taskDependency).values({
      taskId: blocked.id,
      dependsOnTaskId: prerequisite.id,
    });

    await recomputeAttentionLevels();
    const [blockedRow] = await db.select().from(task).where(eq(task.id, blocked.id));
    expect(blockedRow.attentionLevel).toBe("ok");

    // Finish the prerequisite — the dependent should now be eligible for
    // staleness on the very next tick, since it's been old the whole time.
    await db.update(task).set({ status: "done" }).where(eq(task.id, prerequisite.id));
    await recomputeAttentionLevels();
    const [unblockedRow] = await db.select().from(task).where(eq(task.id, blocked.id));
    expect(unblockedRow.attentionLevel).toBe("hard");
  });

  it("respects each community's own staleness thresholds", async () => {
    const { community: testCommunity, branch, alice } = await createFixtures();
    await db
      .update(community)
      .set({ stalenessSoftDays: 30, stalenessHardDays: 60 })
      .where(eq(community.id, testCommunity.id));

    const notYetStale = await insertTask(alice.communityId, branch.id, alice.id, {
      statusChangedAt: daysAgo(20), // would be "hard" under the default 7/14, but not under 30/60
    });

    await recomputeAttentionLevels();
    const [row] = await db.select().from(task).where(eq(task.id, notYetStale.id));
    expect(row.attentionLevel).toBe("ok");
  });

  it("flags a task whose phase deadline has passed, only when phases are enabled", async () => {
    const { community: testCommunity, branch, alice } = await createFixtures();
    const [testCycle] = await db
      .insert(cycle)
      .values({ communityId: testCommunity.id, name: "2026 Season" })
      .returning();
    const [pastPhase] = await db
      .insert(phase)
      .values({
        cycleId: testCycle.id,
        name: "Build",
        order: 1,
        endDate: daysAgo(1).toISOString().slice(0, 10),
      })
      .returning();
    const brandNewTask = await insertTask(alice.communityId, branch.id, alice.id, {
      cycleId: testCycle.id,
      phaseId: pastPhase.id,
    });

    // Phases off: the passed phase deadline shouldn't matter yet.
    await recomputeAttentionLevels();
    const [beforeEnabling] = await db.select().from(task).where(eq(task.id, brandNewTask.id));
    expect(beforeEnabling.attentionLevel).toBe("ok");

    await db
      .update(community)
      .set({ phasesEnabled: true })
      .where(eq(community.id, testCommunity.id));

    await recomputeAttentionLevels();
    const [afterEnabling] = await db.select().from(task).where(eq(task.id, brandNewTask.id));
    expect(afterEnabling.attentionLevel).toBe("hard");
  });

  const isoDay = (offset: number) => daysAgo(-offset).toISOString().slice(0, 10);
  const reload = async (id: string) => (await db.select().from(task).where(eq(task.id, id)))[0];

  async function heldTask(overrides: Partial<typeof task.$inferInsert> = {}) {
    const fixtures = await createFixtures();
    const { branch, alice } = fixtures;
    const row = await insertTask(alice.communityId, branch.id, alice.id, {
      status: "claimed",
      statusChangedAt: daysAgo(400),
      ...overrides,
    });
    await db.insert(taskAssignment).values({ taskId: row.id, memberId: alice.id });
    return { ...fixtures, row };
  }

  async function insertEvent(communityId: string, overrides: Partial<typeof cycle.$inferInsert> = {}) {
    const [row] = await db.insert(cycle).values({ communityId, name: "Summer", ...overrides }).returning();
    return row;
  }

  it("leaves a held task with no date alone, however long it has been quiet", async () => {
    const { row } = await heldTask({ effort: "ongoing", effortMagnitude: { hours_per_week: 2 } });
    await recomputeAttentionLevels();
    expect((await reload(row.id)).attentionLevel).toBe("ok");
  });

  it("clears the age flag an earlier version left on a held task", async () => {
    const { row } = await heldTask({ attentionLevel: "hard" });
    await recomputeAttentionLevels();
    expect((await reload(row.id)).attentionLevel).toBe("ok");
  });

  it("keeps an escalation until it is de-escalated", async () => {
    const { row, alice, branch } = await heldTask();
    const coordination = await insertTask(alice.communityId, branch.id, alice.id, { status: "claimed" });
    await db.insert(taskAssignment).values({ taskId: coordination.id, memberId: alice.id });
    await grantPermission(alice.communityId, "community_coordination", coordination.id);
    await escalateTask(alice, row.id);
    await recomputeAttentionLevels();
    expect((await reload(row.id)).attentionLevel).toBe("escalated");
    await deescalateTask(alice, row.id);
    await recomputeAttentionLevels();
    expect((await reload(row.id)).attentionLevel).toBe("ok");
  });

  it("counts an unclaimed task from when it was handed back, not from when it was made", async () => {
    const { row, alice } = await heldTask({ createdAt: daysAgo(400) });
    await releaseTask(alice, row.id);
    await recomputeAttentionLevels();
    expect((await reload(row.id)).attentionLevel).toBe("ok");
  });

  describe("which date decides", () => {
    it("is the deadline, else the phase, else the event, and the last day still belongs to the task", async () => {
      const { community: home, row, alice } = await heldTask();
      await db.update(community).set({ phasesEnabled: true }).where(eq(community.id, home.id));
      const event = await insertEvent(home.id, { endDate: "2026-08-31", timeZone: "Europe/Brussels" });
      await db.update(task).set({ cycleId: event.id }).where(eq(task.id, row.id));
      const due = async () => (await loadTaskDates([await reload(row.id)])).get(row.id)!.due;

      // Midnight after the 31st in Brussels, which is 22:00 UTC in summer.
      expect(await due()).toEqual({
        source: "event",
        label: "Summer",
        date: "2026-08-31",
        overAt: new Date("2026-08-31T22:00:00Z"),
      });

      const [build] = await db
        .insert(phase)
        .values({ cycleId: event.id, name: "Build", order: 1, startDate: "2026-06-01", endDate: "2026-06-10" })
        .returning();
      await db.update(task).set({ phaseId: build.id }).where(eq(task.id, row.id));
      expect(await due()).toMatchObject({ source: "phase", label: "Build", date: "2026-06-10" });

      // Three days before the phase ends: resolved from its recipe.
      const deadline = await createTaskMilestone(alice, row.id, {
        label: "Deposit",
        date: { type: "relative", date: "2026-06-07", parent: "phase", basis: "end", value: -3 },
        isDeadline: true,
      });
      expect(await due()).toMatchObject({ source: "deadline", label: "Deposit", date: "2026-06-07" });

      await setTaskMilestoneDone(alice, deadline.id, true);
      expect(await due()).toMatchObject({ source: "phase" });
    });

    it("ignores a deadline nobody on the task has confirmed", async () => {
      const { row, alice } = await heldTask();
      await db.insert(taskMilestone).values({
        taskId: row.id,
        label: "Suggested",
        absoluteDate: isoDay(-30),
        isDeadline: true,
        status: "pending",
        proposedBy: alice.id,
        createdBy: alice.id,
      });
      await recomputeAttentionLevels();
      expect((await reload(row.id)).attentionLevel).toBe("ok");
    });
  });

  describe("setting a new date", () => {
    it("clears the flag at once and outranks the phase or event that ended", async () => {
      const { row, alice, bob } = await heldTask();
      const event = await insertEvent(alice.communityId, { endDate: isoDay(-30) });
      await db.update(task).set({ cycleId: event.id }).where(eq(task.id, row.id));
      await recomputeAttentionLevels();
      expect(await reload(row.id)).toMatchObject({
        attentionLevel: "hard",
        attentionReason: { kind: "date_passed", source: "event", label: "Summer" },
      });

      await expect(setTaskDeadline(bob, row.id, isoDay(30))).rejects.toThrow("Only a current holder");
      await expect(setTaskDeadline(alice, row.id, isoDay(-3))).rejects.toThrow("hasn't passed");
      await setTaskDeadline(alice, row.id, isoDay(30));
      expect((await reload(row.id)).attentionLevel).toBe("ok");
      await recomputeAttentionLevels();
      expect((await reload(row.id)).attentionLevel).toBe("ok");

      // Again: moves the same milestone rather than piling up new ones.
      await setTaskDeadline(alice, row.id, isoDay(60));
      const milestones = await db.select().from(taskMilestone).where(eq(taskMilestone.taskId, row.id));
      expect(milestones.map((m) => m.absoluteDate)).toEqual([isoDay(60)]);
    });
  });

  it("tells only the holders first, and everyone once it turns hard", async () => {
    const { row, alice, bob, branch } = await heldTask();
    const coordination = await insertTask(alice.communityId, branch.id, bob.id);
    await claimTask(bob, coordination.id);
    await grantPermission(alice.communityId, "community_coordination", coordination.id);
    const seen = async () => ({
      holder: (await listTasks(alice)).find((t) => t.id === row.id)!.attentionLevel,
      holderPage: (await getTask(alice, row.id)).attentionLevel,
      holderFeed: (await getPersonalFeed(alice)).flaggedHeldTasks.length,
      other: (await listTasks(bob)).find((t) => t.id === row.id)!.attentionLevel,
      otherReason: (await getTask(bob, row.id)).attentionReason?.kind ?? null,
      coordination: (await listCoordinationScopeTasks(bob, [])).counts.flagged,
      branch: (await getCommunitySnapshot(bob)).branchHealth.find((b) => b.id === branch.id)!.status,
    });

    await db.insert(taskMilestone).values({
      taskId: row.id,
      label: "Deposit",
      absoluteDate: isoDay(-3),
      isDeadline: true,
      proposedBy: alice.id,
      createdBy: alice.id,
    });
    await recomputeAttentionLevels();
    expect(await seen()).toEqual({
      holder: "soft",
      holderPage: "soft",
      holderFeed: 1,
      other: "ok",
      otherReason: null,
      coordination: 0,
      branch: "on_track",
    });

    await db.update(taskMilestone).set({ absoluteDate: isoDay(-20) });
    await recomputeAttentionLevels();
    expect(await seen()).toEqual({
      holder: "hard",
      holderPage: "hard",
      holderFeed: 1,
      other: "hard",
      otherReason: "date_passed",
      coordination: 1,
      branch: "struggling",
    });
  });

  it("lists a held task's date as coming up in its last week only", async () => {
    const { row, alice, bob } = await heldTask();
    await setTaskDeadline(alice, row.id, isoDay(5));
    expect((await listComingUpTasks(alice)).map((t) => t.id)).toEqual([row.id]);
    expect(await listComingUpTasks(bob)).toEqual([]);
    expect(await listComingUpTasks(alice, daysAgo(10))).toEqual([]);
    expect(await listComingUpTasks(alice, daysAgo(-10))).toEqual([]);
  });

  it("gives coordination the last sign of life on a task, and sorts the quietest first", async () => {
    const { row, alice, bob, branch } = await heldTask({ title: "Quiet", statusChangedAt: daysAgo(60) });
    const talkedAbout = await insertTask(alice.communityId, branch.id, alice.id, {
      title: "Talked about",
      status: "claimed",
      statusChangedAt: daysAgo(200),
    });
    await db.insert(taskComment).values({ taskId: talkedAbout.id, memberId: alice.id, body: "On it", createdAt: daysAgo(1) });
    const coordination = await insertTask(alice.communityId, branch.id, bob.id, { title: "Coordination" });
    await claimTask(bob, coordination.id);
    await grantPermission(alice.communityId, "community_coordination", coordination.id);

    const { tasks } = await listCoordinationScopeTasks(bob, []);
    expect(quietestFirst(tasks).map((t) => t.title)).toEqual(["Quiet", "Talked about", "Coordination"]);
    expect(tasks.find((t) => t.id === talkedAbout.id)!.lastActivityAt.getTime()).toBeGreaterThan(daysAgo(2).getTime());
    expect(tasks.find((t) => t.id === row.id)!.lastActivityAt.getTime()).toBeLessThan(daysAgo(59).getTime());
  });
});
