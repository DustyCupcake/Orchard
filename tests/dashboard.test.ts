import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import {
  branch as branchTable,
  community,
  conflictReport,
  member,
  shiftOccurrence,
  task,
  taskAssignment,
  taskNomination,
} from "@/db/schema";
import { claimTask, claimOrRequestToJoin, nominateForTask, parkTask, resolveTaskNominationDeadlines } from "@/lib/tasks";
import { createTier, updateCommunity } from "@/lib/settings";
import { closeCycle, createCycle, getCycle } from "@/lib/cycles";
import { declareParticipation } from "@/lib/participation";
import { getCommunitySnapshot, getPersonalFeed } from "@/lib/dashboard";
import { approveBudgetProposal, getBudgetCycleForCycle, submitBudgetProposal } from "@/lib/budget";
import { addPermissionGrant, type PermissionModuleKey } from "@/lib/permissions";
import { createEventProposal } from "@/lib/event-scheduling";
import { createShiftSeries, generateShiftOccurrences, openCycleShiftSignups, signUpForShift } from "@/lib/shifts";
import { fileConflictReport } from "@/lib/conflict";
import { actorFor, createFixtures, grantPermission, grantShiftManagementTo, resetDatabase } from "./helpers";

async function enableCycles(communityId: string) {
  await db.update(community).set({ cyclesEnabled: true }).where(eq(community.id, communityId));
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
      title: "Water the trees",
      effort: "one_off",
      effortMagnitude: { duration: "few_hours" },
      createdBy,
      ...overrides,
    })
    .returning();
  return row;
}

describe("getPersonalFeed", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("is empty for a member holding nothing", async () => {
    const { alice } = await createFixtures();
    const feed = await getPersonalFeed(alice);
    expect(feed).toEqual({
      // The plain "what am I holding" inventory — every not-Done
      // assignment, flagged or not. Nothing here for a member holding
      // nothing; see the tests below for the populated shape.
      heldTasks: [],
      pendingJoinRequests: [],
      upcomingCheckins: [],
      flaggedHeldTasks: [],
      recruitmentNeedsAction: { personal: [], shared: [] },
      declinesToTell: { personal: [], shared: [] },
      // §2.6's duty item — a standing objection is the *mediation body's*
      // obligation to go and talk to somebody, not the recruitment
      // holder's, so it gets its own feed section rather than being
      // folded into recruitmentNeedsAction (which would tell a
      // recruitment holder that a concern is theirs to wave through).
      mediationNeedsAction: { personal: [], shared: [] },
      placementInvites: [],
      myLinkedPendingPlacements: [],
      placementRevertNotices: [],
      placementPendingReviews: [],
      calendarEventInvites: [],
      emergencyAccessActivity: [],
      budgetNeedsAction: { personal: [], shared: [] },
      eventSchedulingNeedsAction: { personal: [], shared: [] },
      shiftCoordinatorNeedsAction: { personal: [], shared: [] },
      myShiftsNeedingCompletion: [],
      conflictNeedsAction: { personal: [], shared: [] },
      // Manual-tier requests this member may confirm; none for someone who is
      // neither an Admin nor in any tier.
      tierRequestsToConfirm: [],
      // Kitchen's own needs-action surface (docs/plans/archive/food-drinks-module-plan.md's
      // D2/D5) — empty here because this member holds no kitchen grant.
      kitchenNeedsAction: { personal: [], shared: [] },
      contentDocumentNeedsAction: { personal: [], shared: [] },
      myFailedEmails: [],
      arrivalEmailsFailed: { personal: [], shared: [] },
      pendingNominations: [],
      expiredNominations: [],
      // The Communication Inbox surfaces, added when the feed became
      // the single source for both sidebar badges (see src/lib/nav.ts).
      inboxUnansweredQuestions: [],
      inboxVisibleMessages: [],
      inboxFeedbackOpen: false,
      inboxFeedbackReviewCount: 0,
      inboxPollsNeedingMe: [],
    });
  });

  it("excludes shadow assignments and done tasks", async () => {
    const { alice, branch } = await createFixtures();
    const shadowed = await insertTask(alice.communityId, branch.id, alice.id, {
      status: "claimed",
      attentionLevel: "hard",
    });
    await db.insert(taskAssignment).values({ taskId: shadowed.id, memberId: alice.id, isShadow: true });

    const done = await insertTask(alice.communityId, branch.id, alice.id, {
      status: "done",
      attentionLevel: "hard",
      title: "Finished",
    });
    await db.insert(taskAssignment).values({ taskId: done.id, memberId: alice.id });

    const feed = await getPersonalFeed(alice);
    expect(feed.flaggedHeldTasks).toHaveLength(0);
  });

  it("lists a currently-held flagged task", async () => {
    const { alice, branch } = await createFixtures();
    const t = await insertTask(alice.communityId, branch.id, alice.id, {
      status: "claimed",
      attentionLevel: "soft",
    });
    await db.insert(taskAssignment).values({ taskId: t.id, memberId: alice.id });

    const feed = await getPersonalFeed(alice);
    expect(feed.flaggedHeldTasks).toEqual([
      {
        id: t.id,
        title: t.title,
        branchName: branch.name,
        status: "claimed",
        cycleId: null,
        phaseId: null,
        attentionLevel: "soft",
        attentionReason: null,
      },
    ]);
  });

  it("lists upcoming check-ins for parked (Waiting) held tasks, soonest first", async () => {
    const { alice, branch } = await createFixtures();
    const t1 = await insertTask(alice.communityId, branch.id, alice.id, { title: "Later check-in" });
    const t2 = await insertTask(alice.communityId, branch.id, alice.id, { title: "Sooner check-in" });
    await claimTask(alice, t1.id);
    await claimTask(alice, t2.id);

    const later = new Date(Date.now() + 7 * 86400000);
    const sooner = new Date(Date.now() + 1 * 86400000);
    await parkTask(alice, t1.id, { nextCheckinAt: later });
    await parkTask(alice, t2.id, { nextCheckinAt: sooner });

    const feed = await getPersonalFeed(alice);
    expect(feed.upcomingCheckins.map((c) => c.title)).toEqual(["Sooner check-in", "Later check-in"]);
  });

  it("carries a check-in task's own event and phase, so its date can be read in terms of them", async () => {
    const { alice, branch, community: testCommunity } = await createFixtures();
    await db.update(community).set({ cyclesEnabled: true, phasesEnabled: true }).where(eq(community.id, testCommunity.id));
    const event = await createCycle(alice, {
      source: "blank",
      name: "Season",
      startDate: "2027-06-01",
      endDate: "2027-06-04",
      phases: [{ name: "Build", order: 0, startDate: "2027-06-01", endDate: "2027-06-02" }],
    });
    const [build] = (await getCycle(alice, event.id)).phases;
    const inPhase = await insertTask(alice.communityId, branch.id, alice.id, { title: "In a phase", cycleId: event.id, phaseId: build.id });
    const standing = await insertTask(alice.communityId, branch.id, alice.id, { title: "Standing" });
    await claimTask(alice, inPhase.id);
    await claimTask(alice, standing.id);
    await parkTask(alice, inPhase.id, { nextCheckinAt: new Date(Date.now() + 86400000) });
    await parkTask(alice, standing.id, { nextCheckinAt: new Date(Date.now() + 2 * 86400000) });

    const feed = await getPersonalFeed(alice);
    expect(feed.upcomingCheckins).toMatchObject([
      { title: "In a phase", cycleId: event.id, phaseId: build.id },
      { title: "Standing", cycleId: null, phaseId: null },
    ]);
  });

  it("lists every not-Done assignment as a held task, flagged or not", async () => {
    const { alice, branch } = await createFixtures();
    const calm = await insertTask(alice.communityId, branch.id, alice.id, { title: "A calm task" });
    const flagged = await insertTask(alice.communityId, branch.id, alice.id, {
      title: "B flagged task",
      attentionLevel: "soft",
    });
    await db.insert(taskAssignment).values([
      { taskId: calm.id, memberId: alice.id },
      { taskId: flagged.id, memberId: alice.id },
    ]);

    const feed = await getPersonalFeed(alice);
    expect(feed.heldTasks).toEqual([
      { id: calm.id, title: "A calm task", status: "unclaimed", cycleId: null, branchName: branch.name, attentionLevel: "ok" },
      { id: flagged.id, title: "B flagged task", status: "unclaimed", cycleId: null, branchName: branch.name, attentionLevel: "soft" },
    ]);
    // The unflagged half is the point: the old needs-action-only surface
    // would have shown just the second of these two.
    expect(feed.flaggedHeldTasks.map((t) => t.id)).toEqual([flagged.id]);
  });

  it("excludes done tasks and shadow assignments from heldTasks", async () => {
    const { alice, branch } = await createFixtures();
    const done = await insertTask(alice.communityId, branch.id, alice.id, { status: "done", title: "Finished" });
    const shadowed = await insertTask(alice.communityId, branch.id, alice.id, { title: "Shadowed" });
    await db.insert(taskAssignment).values([
      { taskId: done.id, memberId: alice.id },
      { taskId: shadowed.id, memberId: alice.id, isShadow: true },
    ]);

    const feed = await getPersonalFeed(alice);
    expect(feed.heldTasks).toEqual([]);
  });

  // The feed is community-wide on purpose (it feeds the nav on every
  // page, so it can't take a per-view-scope argument without re-running
  // the whole feed); the Dashboard narrows it to the viewer's current
  // scope. This test fixes the data the narrowing depends on — every
  // held task's cycleId, including null for an unscoped one.
  it("carries each held task's cycleId so the page can narrow to the view scope", async () => {
    const { alice, branch } = await createFixtures();
    await enableCycles(alice.communityId);
    const cyc = await createCycle(alice, { source: "blank", name: "Season" });

    const cycleless = await insertTask(alice.communityId, branch.id, alice.id, { title: "Not event-scoped" });
    const scoped = await insertTask(alice.communityId, branch.id, alice.id, {
      title: "In the season",
      cycleId: cyc.id,
    });
    await db.insert(taskAssignment).values([
      { taskId: cycleless.id, memberId: alice.id },
      { taskId: scoped.id, memberId: alice.id },
    ]);

    const feed = await getPersonalFeed(alice);
    const byTitle = new Map(feed.heldTasks.map((t) => [t.title, t.cycleId]));
    expect(byTitle.get("Not event-scoped")).toBeNull();
    expect(byTitle.get("In the season")).toBe(cyc.id);
  });

  it("lists pending join requests only on tasks the actor currently holds", async () => {
    const { alice, bob, branch } = await createFixtures();
    const held = await insertTask(alice.communityId, branch.id, alice.id, {
      capacity: 2,
      openness: "request",
    });
    const notHeld = await insertTask(alice.communityId, branch.id, alice.id, {
      capacity: 2,
      openness: "request",
      title: "Not alice's",
    });
    await claimTask(alice, held.id);
    await claimTask(bob, notHeld.id);

    const [carol] = await db
      .insert(member)
      .values({ communityId: alice.communityId, name: "Carol" })
      .returning();

    await claimOrRequestToJoin(carol, held.id);
    await claimOrRequestToJoin(carol, notHeld.id);

    const feed = await getPersonalFeed(alice);
    expect(feed.pendingJoinRequests).toHaveLength(1);
    expect(feed.pendingJoinRequests[0].taskId).toBe(held.id);
    expect(feed.pendingJoinRequests[0].requestedByName).toBe("Carol");
  });
});

describe("getCommunitySnapshot", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("counts members per tier", async () => {
    const { alice } = await createFixtures();
    const experienced = await createTier(alice, { name: "Experienced" });
    await db.update(member).set({ tierIds: [experienced.id] }).where(eq(member.id, alice.id));

    const refetched = (await db.select().from(member).where(eq(member.id, alice.id)))[0];
    const snapshot = await getCommunitySnapshot(refetched);
    expect(snapshot.tierCounts).toEqual([{ id: experienced.id, name: "Experienced", count: 1 }]);
  });

  it("branch spread counts distinct current holders, excluding shadows and done tasks", async () => {
    const { alice, bob, branch } = await createFixtures();
    const t1 = await insertTask(alice.communityId, branch.id, alice.id, { capacity: 3 });
    await claimTask(alice, t1.id);
    await claimTask(bob, t1.id);

    const done = await insertTask(alice.communityId, branch.id, alice.id, { status: "done", title: "Old" });
    await db.insert(taskAssignment).values({ taskId: done.id, memberId: alice.id });

    const [otherBranch] = await db
      .insert(branchTable)
      .values({ communityId: alice.communityId, name: "Wood" })
      .returning();
    const shadowedTask = await insertTask(alice.communityId, otherBranch.id, alice.id);
    await db.insert(taskAssignment).values({ taskId: shadowedTask.id, memberId: alice.id, isShadow: true });

    const snapshot = await getCommunitySnapshot(alice);
    const fruit = snapshot.branchSpread.find((b) => b.id === branch.id)!;
    const wood = snapshot.branchSpread.find((b) => b.id === otherBranch.id)!;
    expect(fruit.memberCount).toBe(2);
    expect(wood.memberCount).toBe(0);
  });

  it("derives branch health status from the worst flag present, active tasks only", async () => {
    const { alice, branch } = await createFixtures();
    await insertTask(alice.communityId, branch.id, alice.id, { attentionLevel: "soft" });

    let snapshot = await getCommunitySnapshot(alice);
    expect(snapshot.branchHealth.find((b) => b.id === branch.id)?.status).toBe("attention_needed");

    await insertTask(alice.communityId, branch.id, alice.id, { attentionLevel: "escalated", title: "Escalated" });
    snapshot = await getCommunitySnapshot(alice);
    expect(snapshot.branchHealth.find((b) => b.id === branch.id)?.status).toBe("struggling");

    // A done task's stale attention_level shouldn't count — a fresh
    // branch with only a done+escalated task should still read "on
    // track", not "struggling".
    const [freshBranch] = await db
      .insert(branchTable)
      .values({ communityId: alice.communityId, name: "Wood" })
      .returning();
    await insertTask(alice.communityId, freshBranch.id, alice.id, {
      status: "done",
      attentionLevel: "escalated",
      title: "Done but flagged",
    });
    const freshSnapshot = await getCommunitySnapshot(alice);
    expect(freshSnapshot.branchHealth.find((b) => b.id === freshBranch.id)?.status).toBe("on_track");
  });

  it("shows real flag counts only to a coordination-view holder", async () => {
    const { community: testCommunity, alice, bob, branch } = await createFixtures();
    await insertTask(alice.communityId, branch.id, alice.id, { attentionLevel: "hard" });

    let snapshot = await getCommunitySnapshot(bob);
    expect(snapshot.branchHealth.find((b) => b.id === branch.id)?.counts).toBeNull();

    const coordTask = await insertTask(testCommunity.id, branch.id, alice.id, {
      title: "Coordination",
    });
    await grantPermission(testCommunity.id, "branch_coordination", coordTask.id);
    await claimTask(bob, coordTask.id);

    snapshot = await getCommunitySnapshot(bob);
    const health = snapshot.branchHealth.find((b) => b.id === branch.id)!;
    expect(health.counts).toEqual({ soft: 0, hard: 1, escalated: 0 });
  });

  // docs/plans/development-plan.md's Phase 69: the flat single-cycle count
  // this section used to show became a general/this-cycle split, since
  // there's no honest single answer once more than one cycle can be
  // open at once.
  it("active member count is null (both fields) when this Community has no Participation concept at all", async () => {
    const { alice } = await createFixtures();
    const snapshot = await getCommunitySnapshot(alice);
    expect(snapshot.activeMemberCount).toEqual({ general: null, thisCycle: null });
  });

  it("general active member count is a real zero (not null) once cycles are on but none are currently open", async () => {
    const { community: testCommunity, alice } = await createFixtures();
    await enableCycles(testCommunity.id);
    const snapshot = await getCommunitySnapshot(alice);
    expect(snapshot.activeMemberCount).toEqual({ general: 0, thisCycle: null });
  });

  it("general active member count unions distinct members declared coming across every currently-open cycle", async () => {
    const { community: testCommunity, alice, bob } = await createFixtures();
    await enableCycles(testCommunity.id);
    const cycA = await createCycle(alice, { source: "blank", name: "Cycle A" });
    const cycB = await createCycle(alice, { source: "blank", name: "Cycle B", confirmed: true });
    await declareParticipation(alice, cycA.id, { status: "coming" });
    await declareParticipation(bob, cycA.id, { status: "maybe" });
    await declareParticipation(bob, cycB.id, { status: "coming" });

    const snapshot = await getCommunitySnapshot(alice);
    expect(snapshot.activeMemberCount.general).toBe(2);
    expect(snapshot.activeMemberCount.thisCycle).toBeNull();
  });

  it("general active member count excludes a closed cycle's declarations", async () => {
    const { community: testCommunity, alice } = await createFixtures();
    await enableCycles(testCommunity.id);
    const cyc = await createCycle(alice, { source: "blank", name: "Old season" });
    await declareParticipation(alice, cyc.id, { status: "coming" });
    await closeCycle(alice, cyc.id);

    const snapshot = await getCommunitySnapshot(alice);
    expect(snapshot.activeMemberCount.general).toBe(0);
  });

  it("this-cycle active member count is scoped to the resolved single cycle only, distinct from general's union", async () => {
    const { community: testCommunity, alice, bob } = await createFixtures();
    await enableCycles(testCommunity.id);
    const cycA = await createCycle(alice, { source: "blank", name: "Cycle A" });
    const cycB = await createCycle(alice, { source: "blank", name: "Cycle B", confirmed: true });
    await declareParticipation(alice, cycA.id, { status: "coming" });
    await declareParticipation(bob, cycB.id, { status: "coming" });

    const snapshot = await getCommunitySnapshot(alice, { cycleIds: [cycA.id], singleCycleId: cycA.id });
    expect(snapshot.activeMemberCount.thisCycle).toBe(1);
    expect(snapshot.activeMemberCount.general).toBe(2);
  });

  it("branch health reflects only the active view-scope cycle's own tasks, plus cycle-less tasks, not another open cycle's", async () => {
    const { community: testCommunity, alice, branch } = await createFixtures();
    await enableCycles(testCommunity.id);
    const cycA = await createCycle(alice, { source: "blank", name: "Cycle A" });
    const cycB = await createCycle(alice, { source: "blank", name: "Cycle B", confirmed: true });
    await insertTask(alice.communityId, branch.id, alice.id, {
      attentionLevel: "hard",
      cycleId: cycA.id,
      title: "Cycle A task",
    });
    await insertTask(alice.communityId, branch.id, alice.id, {
      attentionLevel: "escalated",
      cycleId: cycB.id,
      title: "Cycle B task",
    });
    await insertTask(alice.communityId, branch.id, alice.id, {
      attentionLevel: "soft",
      title: "Cycle-less task",
    });

    const coordTask = await insertTask(testCommunity.id, branch.id, alice.id, { title: "Coordination" });
    await grantPermission(testCommunity.id, "branch_coordination", coordTask.id);
    await claimTask(alice, coordTask.id);

    const scopedToA = await getCommunitySnapshot(alice, { cycleIds: [cycA.id], singleCycleId: cycA.id });
    expect(scopedToA.branchHealth.find((b) => b.id === branch.id)?.counts).toEqual({
      soft: 1,
      hard: 1,
      escalated: 0,
    });

    const scopedToB = await getCommunitySnapshot(alice, { cycleIds: [cycB.id], singleCycleId: cycB.id });
    expect(scopedToB.branchHealth.find((b) => b.id === branch.id)?.counts).toEqual({
      soft: 1,
      hard: 0,
      escalated: 1,
    });
  });
});

// docs/plans/development-plan.md's Phase 49: Budget/Event scheduling/Shifts/
// Conflict management never got wired into getPersonalFeed the way
// Recruitment/Spatial planning/Calendar events/Emergency access did as
// each landed. Each test below calls getPersonalFeed exactly once —
// getPersonalFeed is wrapped in React's cache(), so calling it twice
// with the *same* actor object reference within one test (state
// mutated in between) risks reading back a stale memoized result
// rather than the fresh DB state; every existing test above already
// avoids this by construction, followed here too.
describe("getPersonalFeed: Budget/Event scheduling/Shifts/Conflict management needs-action (Phase 49)", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  async function insertOwnerTask(
    communityId: string,
    branchId: string,
    createdBy: string,
    title: string,
    grantModule?: PermissionModuleKey,
    cycleId: string | null = null,
  ) {
    const [row] = await db
      .insert(task)
      .values({
        communityId,
        branchId,
        cycleId,
        title,
        effort: "owns_a_thing",
        effortMagnitude: { hours_per_week: 2 },
        createdBy,
      })
      .returning();
    if (grantModule) {
      await addPermissionGrant(await actorFor(communityId), grantModule, row.id);
    }
    return row;
  }

  it("Budget: the community budget's owner sees how many proposals are waiting, and a non-owner sees nothing", async () => {
    const { alice, bob, branch } = await createFixtures();
    await updateCommunity(alice, { modulesEnabled: ["budget"] });
    const ownerTask = await insertOwnerTask(alice.communityId, branch.id, alice.id, "Budget owner", "budget");
    await claimTask(alice, ownerTask.id);
    await submitBudgetProposal(bob, null, { title: "Kettle", lineItems: [{ label: "Kettle", amount: 30 }] });
    await submitBudgetProposal(bob, null, { title: "Urn", lineItems: [{ label: "Urn", amount: 80 }] });

    expect((await getPersonalFeed(alice)).budgetNeedsAction.personal).toEqual([
      { scopeCycleId: null, title: "Community budget", kind: "decide_proposals", count: 2 },
    ]);
    expect((await getPersonalFeed(bob)).budgetNeedsAction.personal).toEqual([]);
  });

  it("Budget: a decided proposal stops counting, and nothing waiting means no row", async () => {
    const { alice, bob, branch } = await createFixtures();
    await updateCommunity(alice, { modulesEnabled: ["budget"] });
    const ownerTask = await insertOwnerTask(alice.communityId, branch.id, alice.id, "Budget owner", "budget");
    await claimTask(alice, ownerTask.id);
    const p = await submitBudgetProposal(bob, null, { title: "Kettle", lineItems: [{ label: "Kettle", amount: 30 }] });
    expect((await getPersonalFeed(alice)).budgetNeedsAction.personal).toHaveLength(1);

    await approveBudgetProposal(alice, p.id);
    expect((await getPersonalFeed(alice)).budgetNeedsAction.personal).toEqual([]);
  });

  it("Budget: every running event's budget is read, each pointing at its own event", async () => {
    const { alice, bob, branch } = await createFixtures();
    await updateCommunity(alice, { modulesEnabled: ["budget"], cyclesEnabled: true });
    const a = await createCycle(alice, { source: "blank", name: "Reunion" });
    const b = await createCycle(alice, { source: "blank", name: "Harvest", confirmed: true });
    // One owner grant per event, both held by Alice.
    for (const ev of [a, b]) {
      const t = await insertOwnerTask(alice.communityId, branch.id, alice.id, `Owner of ${ev.name}`, "budget", ev.id);
      await claimTask(alice, t.id);
    }
    const budgetA = (await getBudgetCycleForCycle(alice, a.id))!;
    const budgetB = (await getBudgetCycleForCycle(alice, b.id))!;
    await submitBudgetProposal(bob, budgetA.id, { title: "Marquee", lineItems: [{ label: "Marquee", amount: 400 }] });
    await submitBudgetProposal(bob, budgetB.id, { title: "Crates", lineItems: [{ label: "Crates", amount: 60 }] });

    const feed = await getPersonalFeed(alice);
    expect(feed.budgetNeedsAction.personal).toHaveLength(2);
    expect(feed.budgetNeedsAction.personal.map((n) => n.scopeCycleId).sort()).toEqual([a.id, b.id].sort());
    expect(feed.budgetNeedsAction.personal.every((n) => n.count === 1 && n.kind === "decide_proposals")).toBe(true);
  });

  it("Event scheduling: owner sees an unresolved proposal, a non-owner sees nothing", async () => {
    const { alice, bob, branch } = await createFixtures();
    await updateCommunity(alice, { modulesEnabled: ["event_scheduling"] });
    const ownerTask = await insertOwnerTask(alice.communityId, branch.id, alice.id, "Scheduling owner");
    await claimTask(alice, ownerTask.id);
    await grantPermission(alice.communityId, "event_scheduling_owner", ownerTask.id);

    const iso = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
    await createEventProposal(bob, {
      host: "Bob",
      title: "Fire circle",
      durationMinutes: 60,
      preferredSlots: [{ startsAt: iso(24), endsAt: iso(25) }],
    });

    const ownerFeed = await getPersonalFeed(alice);
    expect(ownerFeed.eventSchedulingNeedsAction.personal).toEqual([
      { proposalId: expect.any(String), title: "Fire circle", status: "proposed" },
    ]);

    const nonOwnerFeed = await getPersonalFeed(bob);
    expect(nonOwnerFeed.eventSchedulingNeedsAction).toEqual({ personal: [], shared: [] });
  });

  it("Shifts: a coordinator sees an ended occurrence with an unresolved signup", async () => {
    const { alice, bob, branch: testBranch } = await createFixtures();
    await updateCommunity(alice, { modulesEnabled: ["shifts"] });
    await grantShiftManagementTo(alice, testBranch.id);
    const series = await createShiftSeries(alice, { title: "Dish duty", defaultCapacity: 2 });
    const [occurrence] = await generateShiftOccurrences(alice, series.id, {
      mode: "explicit",
      slots: [{ startsAt: new Date(Date.now() + 3600_000).toISOString(), endsAt: new Date(Date.now() + 7200_000).toISOString() }],
    });
    await signUpForShift(bob, occurrence.id);
    await db
      .update(shiftOccurrence)
      .set({ startsAt: new Date(Date.now() - 7200_000), endsAt: new Date(Date.now() - 3600_000) })
      .where(eq(shiftOccurrence.id, occurrence.id));

    const coordinatorFeed = await getPersonalFeed(alice);
    expect(coordinatorFeed.shiftCoordinatorNeedsAction.personal).toEqual([
      { occurrenceId: occurrence.id, seriesTitle: "Dish duty", startsAt: expect.any(Date), timeZone: "UTC", cycleId: null, unresolvedCount: 1 },
    ]);
  });

  it("Shifts: the signed-up member (not the coordinator) sees their own past shift needing completion", async () => {
    const { alice, bob, branch: testBranch } = await createFixtures();
    await updateCommunity(alice, { modulesEnabled: ["shifts"] });
    await grantShiftManagementTo(alice, testBranch.id);
    const series = await createShiftSeries(alice, { title: "Dish duty", defaultCapacity: 2 });
    const [occurrence] = await generateShiftOccurrences(alice, series.id, {
      mode: "explicit",
      slots: [{ startsAt: new Date(Date.now() + 3600_000).toISOString(), endsAt: new Date(Date.now() + 7200_000).toISOString() }],
    });
    await signUpForShift(bob, occurrence.id);
    await db
      .update(shiftOccurrence)
      .set({ startsAt: new Date(Date.now() - 7200_000), endsAt: new Date(Date.now() - 3600_000) })
      .where(eq(shiftOccurrence.id, occurrence.id));

    const bobFeed = await getPersonalFeed(bob);
    expect(bobFeed.shiftCoordinatorNeedsAction.personal).toEqual([]);
    expect(bobFeed.myShiftsNeedingCompletion).toEqual([
      { signupId: expect.any(String), seriesTitle: "Dish duty", endsAt: expect.any(Date), timeZone: "UTC", cycleId: null },
    ]);
  });

  it("Shifts: a feed row carries the event its series belongs to, so its date can be read in terms of it", async () => {
    const { alice, bob, branch: testBranch, community: testCommunity } = await createFixtures();
    await db.update(community).set({ cyclesEnabled: true }).where(eq(community.id, testCommunity.id));
    await updateCommunity(alice, { modulesEnabled: ["shifts"] });
    const event = await createCycle(alice, { source: "blank", name: "Season", startDate: "2027-06-01", endDate: "2027-06-04" });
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

    expect((await getPersonalFeed(alice)).shiftCoordinatorNeedsAction.personal).toMatchObject([{ cycleId: event.id }]);
    expect((await getPersonalFeed(bob)).myShiftsNeedingCompletion).toMatchObject([{ cycleId: event.id }]);
  });

  it("Conflict management: a team member sees nothing for a report still inside the acknowledgment window", async () => {
    const { community: testCommunity, alice, bob, branch } = await createFixtures();
    const teamTask = await insertOwnerTask(testCommunity.id, branch.id, alice.id, "Conflict team");
    await claimTask(alice, teamTask.id);
    await grantPermission(testCommunity.id, "conflict_team", teamTask.id);
    await db
      .update(community)
      .set({ conflictAckWindowHours: 1 })
      .where(eq(community.id, testCommunity.id));
    await fileConflictReport(bob, {});

    const feed = await getPersonalFeed(alice);
    expect(feed.conflictNeedsAction.personal).toEqual([]);
  });

  it("Conflict management: a team member sees a report once it's past the acknowledgment window", async () => {
    const { community: testCommunity, alice, bob, branch } = await createFixtures();
    const teamTask = await insertOwnerTask(testCommunity.id, branch.id, alice.id, "Conflict team");
    await claimTask(alice, teamTask.id);
    await grantPermission(testCommunity.id, "conflict_team", teamTask.id);
    await db
      .update(community)
      .set({ conflictAckWindowHours: 1 })
      .where(eq(community.id, testCommunity.id));
    const stale = await fileConflictReport(bob, {});
    await db
      .update(conflictReport)
      .set({ createdAt: new Date(Date.now() - 2 * 3600_000) })
      .where(eq(conflictReport.id, stale.id));

    const feed = await getPersonalFeed(alice);
    expect(feed.conflictNeedsAction.personal).toEqual([{ reportId: stale.id, createdAt: expect.any(Date) }]);
  });

  async function makeCoordinationHolder(communityId: string, branchId: string, actor: typeof member.$inferSelect) {
    const [coordTask] = await db
      .insert(task)
      .values({
        communityId,
        branchId,
        title: "Coordination",
        effort: "owns_a_thing",
        effortMagnitude: { hours_per_week: 2 },
        createdBy: actor.id,
      })
      .returning();
    await grantPermission(communityId, "branch_coordination", coordTask.id);
    await claimTask(actor, coordTask.id);
  }

  it("Task nomination: the nominee sees their own pending nomination, the nominator sees nothing yet", async () => {
    const { alice, bob, branch } = await createFixtures();
    await makeCoordinationHolder(alice.communityId, branch.id, alice);
    const target = await insertOwnerTask(alice.communityId, branch.id, alice.id, "Water the trees");
    await nominateForTask(alice, target.id, { memberId: bob.id });

    const nomineeFeed = await getPersonalFeed(bob);
    expect(nomineeFeed.pendingNominations).toHaveLength(1);
    expect(nomineeFeed.pendingNominations[0].taskTitle).toBe("Water the trees");
    expect(nomineeFeed.expiredNominations).toEqual([]);
  });

  it("Task nomination: the nominator sees an expired-without-response nomination", async () => {
    const { alice, bob, branch } = await createFixtures();
    await makeCoordinationHolder(alice.communityId, branch.id, alice);
    const target = await insertOwnerTask(alice.communityId, branch.id, alice.id, "Water the trees");
    const { nomination } = await nominateForTask(alice, target.id, { memberId: bob.id });
    await db
      .update(taskNomination)
      .set({ respondByDeadline: new Date(Date.now() - 1000) })
      .where(eq(taskNomination.id, nomination.id));
    await resolveTaskNominationDeadlines();

    const nominatorFeed = await getPersonalFeed(alice);
    expect(nominatorFeed.expiredNominations).toHaveLength(1);
    expect(nominatorFeed.expiredNominations[0].nomineeName).toBe("Bob");
  });
});
