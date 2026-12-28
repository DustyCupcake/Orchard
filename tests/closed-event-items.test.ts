import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { community, cycle, member, shiftOccurrence, task, taskNomination } from "@/db/schema";
import { recomputeAttentionLevels } from "@/lib/attention";
import { getBudgetCycleForCycle, submitBudgetProposal } from "@/lib/budget";
import { closeCycle, createCycle } from "@/lib/cycles";
import { getPersonalFeed } from "@/lib/dashboard";
import { updateCommunity } from "@/lib/settings";
import { createShiftSeries, generateShiftOccurrences, openCycleShiftSignups, signUpForShift } from "@/lib/shifts";
import {
  claimOrRequestToJoin,
  claimTask,
  nominateForTask,
  parkTask,
  remindPendingNominations,
  resolveTaskNominationDeadlines,
} from "@/lib/tasks";
import { createFixtures, grantPermission, grantShiftManagementTo, resetDatabase } from "./helpers";

// Closing an event locks it read-only, so nothing tied to it is an action
// item any more: the dashboard, the badges built from the same feed, and the
// reminder jobs all leave it out. The rows themselves are never changed.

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
      title: "Water the trees",
      effort: "one_off",
      effortMagnitude: { duration: "few_hours" },
      createdBy,
      ...overrides,
    })
    .returning();
  return row;
}

async function insertEvent(communityId: string, name: string) {
  const [row] = await db.insert(cycle).values({ communityId, name, startedAt: new Date() }).returning();
  return row;
}

async function markClosed(cycleId: string) {
  await db.update(cycle).set({ closedAt: new Date() }).where(eq(cycle.id, cycleId));
}

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

describe("a closed event's items leave the dashboard", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("drops a closed event's held, flagged and check-in tasks, keeping open-event and event-less ones", async () => {
    const { alice, branch, community: testCommunity } = await createFixtures();
    await db.update(community).set({ cyclesEnabled: true }).where(eq(community.id, testCommunity.id));
    const last = await createCycle(alice, { source: "blank", name: "Last season" });
    const next = await createCycle(alice, { source: "blank", name: "Next season", confirmed: true });

    const oldTask = await insertTask(alice.communityId, branch.id, alice.id, { title: "Old", cycleId: last.id });
    const oldParked = await insertTask(alice.communityId, branch.id, alice.id, { title: "Old parked", cycleId: last.id });
    const newTask = await insertTask(alice.communityId, branch.id, alice.id, { title: "New", cycleId: next.id });
    const evergreen = await insertTask(alice.communityId, branch.id, alice.id, { title: "Evergreen" });
    for (const t of [oldTask, oldParked, newTask, evergreen]) await claimTask(alice, t.id);
    await parkTask(alice, oldParked.id, { nextCheckinAt: new Date(Date.now() + 86400000) });
    // Claiming clears a flag, so flag it once it is held.
    await db.update(task).set({ attentionLevel: "hard" }).where(eq(task.id, oldTask.id));

    // Each event also auto-assigns its backstop task; only the three above matter here.
    const mine = (titles: string[]) => titles.filter((t) => t !== "Backstop");
    const before = await getPersonalFeed(alice);
    expect(mine(before.heldTasks.map((t) => t.title))).toEqual(["Evergreen", "New", "Old", "Old parked"]);
    expect(before.flaggedHeldTasks.map((t) => t.title)).toEqual(["Old"]);
    expect(before.upcomingCheckins.map((t) => t.title)).toEqual(["Old parked"]);

    await closeCycle(alice, last.id, { overrideBudgetWarning: true });

    const after = await getPersonalFeed(alice);
    expect(mine(after.heldTasks.map((t) => t.title))).toEqual(["Evergreen", "New"]);
    expect(after.flaggedHeldTasks).toEqual([]);
    expect(after.upcomingCheckins).toEqual([]);

    // The task itself is untouched: still held, still not done, still flagged.
    const [stillThere] = await db.select().from(task).where(eq(task.id, oldTask.id));
    expect(stillThere.status).not.toBe("done");
    expect(stillThere.attentionLevel).toBe("hard");
  });

  it("drops join requests on a closed event's tasks", async () => {
    const { alice, branch } = await createFixtures();
    const event = await insertEvent(alice.communityId, "Last season");
    const held = await insertTask(alice.communityId, branch.id, alice.id, {
      capacity: 2,
      openness: "request",
      cycleId: event.id,
    });
    await claimTask(alice, held.id);
    const [carol] = await db.insert(member).values({ communityId: alice.communityId, name: "Carol" }).returning();
    await claimOrRequestToJoin(carol, held.id);
    expect((await getPersonalFeed(alice)).pendingJoinRequests).toHaveLength(1);

    await markClosed(event.id);
    expect((await getPersonalFeed(alice)).pendingJoinRequests).toEqual([]);
  });

  it("drops nominations on a closed event's tasks, and stops reminding or expiring them", async () => {
    const { alice, bob, branch } = await createFixtures();
    const event = await insertEvent(alice.communityId, "Last season");
    const coordTask = await insertTask(alice.communityId, branch.id, alice.id, {
      title: "Coordinate the branch",
      effort: "owns_a_thing",
      effortMagnitude: { hours_per_week: 2 },
    });
    await grantPermission(alice.communityId, "branch_coordination", coordTask.id);
    await claimTask(alice, coordTask.id);
    const target = await insertTask(alice.communityId, branch.id, alice.id, { cycleId: event.id });
    const { nomination } = await nominateForTask(alice, target.id, { memberId: bob.id }, "http://localhost:3000");
    expect((await getPersonalFeed(bob)).pendingNominations).toHaveLength(1);

    await markClosed(event.id);
    expect((await getPersonalFeed(bob)).pendingNominations).toEqual([]);

    // Halfway through its window: due a reminder, were the event open.
    await db
      .update(taskNomination)
      .set({ createdAt: daysAgo(2), respondByDeadline: new Date(Date.now() + 86400000) })
      .where(eq(taskNomination.id, nomination.id));
    await remindPendingNominations();
    const [notReminded] = await db.select().from(taskNomination).where(eq(taskNomination.id, nomination.id));
    expect(notReminded.remindedAt).toBeNull();

    // Past its deadline: left pending rather than expired into the nominator's feed.
    await db
      .update(taskNomination)
      .set({ respondByDeadline: new Date(Date.now() - 1000) })
      .where(eq(taskNomination.id, nomination.id));
    await resolveTaskNominationDeadlines();
    const [notExpired] = await db.select().from(taskNomination).where(eq(taskNomination.id, nomination.id));
    expect(notExpired.status).toBe("pending");
    expect((await getPersonalFeed(alice)).expiredNominations).toEqual([]);
  });

  it("drops a closed event's past shifts for both the coordinator and the member", async () => {
    const { alice, bob, branch: testBranch, community: testCommunity } = await createFixtures();
    await db.update(community).set({ cyclesEnabled: true }).where(eq(community.id, testCommunity.id));
    await updateCommunity(alice, { modulesEnabled: ["shifts"] });
    const event = await createCycle(alice, { source: "blank", name: "Season" });
    await grantShiftManagementTo(alice, testBranch.id, event.id);
    const series = await createShiftSeries(alice, { title: "Dish duty", defaultCapacity: 2, cycleId: event.id });
    const [occurrence] = await generateShiftOccurrences(alice, series.id, {
      mode: "explicit",
      slots: [{ startsAt: new Date(Date.now() + 3600_000).toISOString(), endsAt: new Date(Date.now() + 7200_000).toISOString() }],
    });
    await openCycleShiftSignups(alice, event.id);
    await signUpForShift(bob, occurrence.id);
    await db
      .update(shiftOccurrence)
      .set({ startsAt: new Date(Date.now() - 7200_000), endsAt: new Date(Date.now() - 3600_000) })
      .where(eq(shiftOccurrence.id, occurrence.id));
    expect((await getPersonalFeed(alice)).shiftCoordinatorNeedsAction.personal).toHaveLength(1);
    expect((await getPersonalFeed(bob)).myShiftsNeedingCompletion).toHaveLength(1);

    await markClosed(event.id);
    expect((await getPersonalFeed(alice)).shiftCoordinatorNeedsAction.personal).toEqual([]);
    expect((await getPersonalFeed(bob)).myShiftsNeedingCompletion).toEqual([]);
  });

  it("stops asking a closed event's budget holder to decide proposals, and asks them to settle instead", async () => {
    const { alice, bob, branch, community: testCommunity } = await createFixtures();
    await db.update(community).set({ cyclesEnabled: true }).where(eq(community.id, testCommunity.id));
    await updateCommunity(alice, { modulesEnabled: ["budget"] });
    const event = await createCycle(alice, { source: "blank", name: "Season" });
    const ownerTask = await insertTask(alice.communityId, branch.id, alice.id, {
      title: "Budget owner",
      cycleId: event.id,
      effort: "owns_a_thing",
      effortMagnitude: { hours_per_week: 2 },
    });
    await grantPermission(alice.communityId, "budget", ownerTask.id);
    await claimTask(alice, ownerTask.id);
    const budget = (await getBudgetCycleForCycle(alice, event.id))!;
    await submitBudgetProposal(bob, budget.id, { title: "Kettle", lineItems: [{ label: "Kettle", amount: 30 }] });
    expect((await getPersonalFeed(alice)).budgetNeedsAction.personal.map((b) => b.kind)).toEqual(["decide_proposals"]);

    await closeCycle(alice, event.id, { overrideBudgetWarning: true });
    expect((await getPersonalFeed(alice)).budgetNeedsAction.personal.map((b) => b.kind)).toEqual(["settle_budget"]);
  });
});

describe("the attention job leaves a closed event's tasks alone", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("does not flag a stale task in a closed event", async () => {
    const { alice, branch } = await createFixtures();
    const event = await insertEvent(alice.communityId, "Last season");
    await markClosed(event.id);
    const stale = await insertTask(alice.communityId, branch.id, alice.id, { statusChangedAt: daysAgo(20), cycleId: event.id });
    const staleOpen = await insertTask(alice.communityId, branch.id, alice.id, { statusChangedAt: daysAgo(20) });

    await recomputeAttentionLevels();
    const [closedRow] = await db.select().from(task).where(eq(task.id, stale.id));
    const [openRow] = await db.select().from(task).where(eq(task.id, staleOpen.id));
    expect(closedRow.attentionLevel).toBe("ok");
    expect(openRow.attentionLevel).toBe("hard");
  });
});
