import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  community,
  cycle,
  grantPause,
  holderObjection,
  member,
  objectionRound,
  openPermissionGrant,
  permissionGrant,
  task,
  taskAssignment,
} from "@/db/schema";
import { listConferringAdminTaskIds } from "@/lib/admin-succession";
import { listCuratorIdsForScope } from "@/lib/curation";
import { isCoordinationHolder, isAuthorizedToWaive } from "@/lib/coordination";
import { updateCycleSettings } from "@/lib/cycles";
import { AppError, ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { founderBootstrapFor } from "@/lib/founder";
import { addPermissionGrant, isModuleOpenToEveryone } from "@/lib/permissions";
import { removeEmptyMember } from "@/lib/sign-in/remove-member";
import { isAdminHolder, requireAdmins } from "@/lib/settings/admins";
import { getOrCreateCommunity } from "@/lib/community";
import { updateCommunity } from "@/lib/settings";
import {
  GRANT_PAUSE_EXPIRY_REMINDER_DAYS,
  OBJECTION_ROUND_DAYS,
  canResolveJoinRequest,
  claimTask,
  confirmContinuing,
  endorseCandidacy,
  expressCandidacy,
  getTask,
  isAuthorizedToNominate,
  listJoinRequestApproverIds,
  listObjectionsToHandle,
  listRoundNoticeRecipientIds,
  pauseHolderGrants,
  raiseObjection,
  releaseTask,
  resolveObjectionRounds,
  resumeHolderGrants,
  roundThresholdFor,
  runConfirmationJob,
  runGrantPauseJob,
  setOutgoing,
  updateTask,
} from "@/lib/tasks";
import { createFixtures, holdAdminsTask, holdGrantTask, insertMember, insertTask, resetDatabase } from "./helpers";

// The final security review of the permissions overhaul (slices 5, 7, 7b, 8 and
// holdsGrants): one regression test per finding, against a real database.

const DAY = 24 * 60 * 60 * 1000;
const LATER = new Date(Date.now() + (OBJECTION_ROUND_DAYS + 1) * DAY);

async function assignment(taskId: string, memberId: string) {
  const [a] = await db
    .select()
    .from(taskAssignment)
    .where(and(eq(taskAssignment.taskId, taskId), eq(taskAssignment.memberId, memberId)));
  return a;
}
async function pausesOf(taskId: string) {
  return db.select().from(grantPause).where(eq(grantPause.taskId, taskId));
}
async function openCuration(communityId: string) {
  await db.insert(openPermissionGrant).values({ communityId, moduleKey: "task_curation" }).onConflictDoNothing();
}

// ── H1 ─────────────────────────────────────────────────────────────────────────

describe("H1: admin succession cannot be re-ordered by a non-admin, and a superseded task stays superseded", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  async function twoEvents() {
    const fx = await createFixtures();
    await db.update(community).set({ cyclesEnabled: true }).where(eq(community.id, fx.community.id));
    const carol = await insertMember(fx.community.id, "Carol");
    const dave = await insertMember(fx.community.id, "Dave");
    const [y2025] = await db
      .insert(cycle)
      .values({ communityId: fx.community.id, name: "2025", status: "active", startDate: "2025-06-01", closedAt: new Date() })
      .returning();
    const [y2026] = await db
      .insert(cycle)
      .values({ communityId: fx.community.id, name: "2026", status: "active", startDate: "2026-06-01" })
      .returning();
    // Dave held the 2025 Admins task (event now closed).
    const old = await insertTask(fx.community.id, fx.branch.id, carol.id, {
      title: "2025 Admins",
      cycleId: y2025.id,
      capacity: null,
      status: "claimed",
    });
    await addPermissionGrant(carol, "admin", old.id);
    await db.insert(taskAssignment).values({ taskId: old.id, memberId: dave.id });
    // Carol then claims the 2026 Admins task through the real claim path.
    const current = await insertTask(fx.community.id, fx.branch.id, carol.id, {
      title: "2026 Admins",
      cycleId: y2026.id,
      capacity: null,
      status: "unclaimed",
      openness: "open",
    });
    await addPermissionGrant(carol, "admin", current.id);
    await claimTask(carol, current.id);
    await openCuration(fx.community.id);
    return { ...fx, carol, dave, y2025, y2026, old, current };
  }

  it("a claim stamps the older event's admin task as superseded, and it confers nothing", async () => {
    const s = await twoEvents();
    const [row] = await db.select().from(task).where(eq(task.id, s.old.id));
    expect(row.adminSupersededAt).not.toBeNull();
    expect(await listConferringAdminTaskIds(s.community.id)).toEqual([s.current.id]);
    expect(await isAdminHolder(s.dave)).toBe(false);
    expect(await isAdminHolder(s.carol)).toBe(true);
  });

  it("a non-admin cannot move an admin-granting task out of its event or into another, even with curation open to everyone", async () => {
    const s = await twoEvents();
    await expect(updateTask(s.alice, s.old.id, { cycleId: null })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(updateTask(s.alice, s.old.id, { cycleId: s.y2026.id })).rejects.toBeInstanceOf(ForbiddenError);
    const [row] = await db.select().from(task).where(eq(task.id, s.old.id));
    expect(row.cycleId).toBe(s.y2025.id);
    expect(await isAdminHolder(s.dave)).toBe(false);
  });

  it("even a real admin moving it cannot revive the old admins: the stamp stays", async () => {
    const s = await twoEvents();
    await updateTask(s.carol, s.old.id, { cycleId: null });
    expect(await isAdminHolder(s.dave)).toBe(false);
    expect(await listConferringAdminTaskIds(s.community.id)).toEqual([s.current.id]);
  });

  it("a non-admin cannot change the start date of an event that holds an admin task; a real admin can, and it revives nothing", async () => {
    const s = await twoEvents();
    await expect(updateCycleSettings(s.alice, s.y2026.id, { startDate: "1900-01-01" })).rejects.toBeInstanceOf(ForbiddenError);
    const [still] = await db.select().from(cycle).where(eq(cycle.id, s.y2026.id));
    expect(still.startDate).toBe("2026-06-01");

    await updateCycleSettings(s.carol, s.y2026.id, { startDate: "1900-01-01" });
    // Dates are now back to front, and the 2025 admins still do not come back.
    expect(await isAdminHolder(s.dave)).toBe(false);
    expect(await isAdminHolder(s.carol)).toBe(true);
  });

  it("an event with no admin task can still have its start date edited by whoever may", async () => {
    const s = await twoEvents();
    const [plain] = await db
      .insert(cycle)
      .values({ communityId: s.community.id, name: "Reunion", status: "active", startDate: "2027-01-01" })
      .returning();
    await updateCycleSettings(s.alice, plain.id, { startDate: "2027-01-08" });
    const [row] = await db.select().from(cycle).where(eq(cycle.id, plain.id));
    expect(row.startDate).toBe("2027-01-08");
  });
});

// ── H2 ─────────────────────────────────────────────────────────────────────────

describe("H2: stepping back on your own does not exempt a holder from confirmation or work objections", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  const CLAIMED = new Date("2026-01-15T10:00:00Z");
  const DUE = new Date("2027-01-15T10:00:00Z");

  it("a voluntarily outgoing holder is reminded, noticed and lapsed like anyone else, and can confirm", async () => {
    const fx = await createFixtures();
    const carol = await insertMember(fx.community.id, "Carol");
    await holdAdminsTask(carol, fx.branch.id);
    const t = await insertTask(fx.community.id, fx.branch.id, carol.id, {
      status: "claimed",
      capacity: 1,
      confirmationRequired: true,
    });
    await db.insert(taskAssignment).values({ taskId: t.id, memberId: fx.alice.id, lastConfirmedAt: CLAIMED });
    await setOutgoing(fx.alice, t.id, true);

    expect(await runConfirmationJob(new Date("2026-12-15T10:00:00Z"))).toMatchObject({ reminded: 1 });
    expect(await runConfirmationJob(DUE)).toMatchObject({ dueNotified: 1 });
    expect((await assignment(t.id, fx.alice.id)).confirmationLapsedAt).toBeNull();
    expect(await runConfirmationJob(new Date(DUE.getTime() + DAY + 60_000))).toMatchObject({ lapsed: 1 });
    expect((await assignment(t.id, fx.alice.id)).confirmationLapsedAt).not.toBeNull();

    // And confirming brings them back, as for anyone.
    await expect(confirmContinuing(fx.alice, t.id)).resolves.toMatchObject({ restored: true });
  });

  it("a work objection can be raised against an outgoing holder and opens a round", async () => {
    const fx = await createFixtures();
    const carol = await insertMember(fx.community.id, "Carol");
    const dave = await insertMember(fx.community.id, "Dave");
    await holdAdminsTask(carol, fx.branch.id);
    const t = await insertTask(fx.community.id, fx.branch.id, carol.id, { status: "claimed", capacity: 1 });
    await db.insert(taskAssignment).values({ taskId: t.id, memberId: fx.alice.id });
    await setOutgoing(fx.alice, t.id, true);

    await raiseObjection(fx.bob, t.id, fx.alice.id, "work", "Not doing it");
    const second = await raiseObjection(dave, t.id, fx.alice.id, "work", "Not a good fit");
    expect(second.roundOpened).toBe(true);
    const [round] = await db.select().from(objectionRound).where(eq(objectionRound.taskId, t.id));
    expect(round).toBeDefined();
  });
});

// ── H3 ─────────────────────────────────────────────────────────────────────────

describe("H3: a holder whose grants are paused cannot act for the task", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  async function pausedHolder() {
    const fx = await createFixtures();
    const carol = await insertMember(fx.community.id, "Carol");
    const erin = await insertMember(fx.community.id, "Erin");
    await holdAdminsTask(erin, fx.branch.id);
    await holdGrantTask(carol, fx.branch.id, "conflict_team");
    const t = await insertTask(fx.community.id, fx.branch.id, erin.id, {
      status: "claimed",
      capacity: 3,
      openness: "request",
      title: "Seats",
    });
    await db.insert(taskAssignment).values({ taskId: t.id, memberId: fx.alice.id });
    return { ...fx, carol, erin, t };
  }

  it("approving join requests", async () => {
    const s = await pausedHolder();
    expect(await canResolveJoinRequest(db, s.t, s.alice, s.bob.id)).toBe(true);
    expect(await listJoinRequestApproverIds(s.t, s.bob.id)).toEqual([s.alice.id]);

    const o = await raiseObjection(s.bob, s.t.id, s.alice.id, "conduct", "Unsafe");
    await pauseHolderGrants(s.carol, o.objection.id, "while we look");
    expect(await canResolveJoinRequest(db, s.t, s.alice, s.bob.id)).toBe(false);
    expect(await listJoinRequestApproverIds(s.t, s.bob.id)).toEqual([]);

    await resumeHolderGrants(s.carol, o.objection.id);
    expect(await canResolveJoinRequest(db, s.t, s.alice, s.bob.id)).toBe(true);
  });

  it("nominating and waiving, as a slot holder", async () => {
    const s = await pausedHolder();
    await db.update(taskAssignment).set({ isCoordinationSlot: true }).where(eq(taskAssignment.taskId, s.t.id));
    const scope = { branchId: s.branch.id, cycleId: null };
    expect(await isAuthorizedToNominate(s.alice, s.t)).toBe(true);
    expect(await isAuthorizedToWaive(s.alice, scope, s.t.id)).toBe(true);

    const o = await raiseObjection(s.bob, s.t.id, s.alice.id, "conduct", "Unsafe");
    await pauseHolderGrants(s.carol, o.objection.id, "while we look");
    expect(await isAuthorizedToNominate(s.alice, s.t)).toBe(false);
    expect(await isAuthorizedToWaive(s.alice, scope, s.t.id)).toBe(false);
  });

  it("lapsed and displaced holders do not approve either", async () => {
    const s = await pausedHolder();
    await db.update(taskAssignment).set({ displacedAt: new Date() }).where(eq(taskAssignment.taskId, s.t.id));
    expect(await canResolveJoinRequest(db, s.t, s.alice, s.bob.id)).toBe(false);
  });
});

// ── H4 ─────────────────────────────────────────────────────────────────────────

describe("H4: the founder's curator stand-in is latched", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  async function founding() {
    const c = await getOrCreateCommunity();
    const [founder] = await db
      .insert(member)
      .values({ communityId: c.id, name: "Founder", joinedAt: new Date("2026-01-01T00:00:00Z") })
      .returning();
    const [second] = await db
      .insert(member)
      .values({ communityId: c.id, name: "Second", joinedAt: new Date("2026-02-01T00:00:00Z") })
      .returning();
    const [branchRow] = await db
      .insert((await import("@/db/schema")).branch)
      .values({ communityId: c.id, name: "Fruit" })
      .returning();
    return { c, founder, second, branchRow };
  }

  it("ends for good once community coordination has had a real holder, even if that holder is then paused, lapsed or gone", async () => {
    const f = await founding();
    expect((await founderBootstrapFor(f.founder)).curator).toBe(true);

    // The second member claims a cycle-less community coordination task (real claim path).
    const t = await insertTask(f.c.id, f.branchRow.id, f.founder.id, { title: "Coordination", openness: "open", capacity: 1 });
    await addPermissionGrant(f.founder, "community_coordination", t.id);
    await claimTask(f.second, t.id);
    expect((await founderBootstrapFor(f.founder)).curator).toBe(false);
    const [latched] = await db.select().from(community).where(eq(community.id, f.c.id));
    expect(latched.curatorsEverClaimed).toBe(true);

    // Their grants are paused, then they lapse, then they let go: the stand-in does not come back.
    await db
      .update(taskAssignment)
      .set({ confirmationLapsedAt: new Date(), isOutgoing: true })
      .where(eq(taskAssignment.taskId, t.id));
    expect((await founderBootstrapFor(f.founder)).curator).toBe(false);
    await db.delete(taskAssignment).where(eq(taskAssignment.taskId, t.id));
    expect((await founderBootstrapFor(f.founder)).curator).toBe(false);
  });

  it("is also set when the grant is attached to a task somebody already holds", async () => {
    const f = await founding();
    const t = await insertTask(f.c.id, f.branchRow.id, f.founder.id, { title: "Already held", openness: "open", capacity: 1 });
    await claimTask(f.second, t.id);
    expect((await founderBootstrapFor(f.founder)).curator).toBe(true);
    await addPermissionGrant(f.founder, "community_task_curation", t.id);
    expect((await founderBootstrapFor(f.founder)).curator).toBe(false);
  });

  it("is not set by an event-placed coordination task, which covers one event only", async () => {
    const f = await founding();
    const [ev] = await db.insert(cycle).values({ communityId: f.c.id, name: "Summer", status: "active" }).returning();
    const t = await insertTask(f.c.id, f.branchRow.id, f.founder.id, { cycleId: ev.id, openness: "open", capacity: 1 });
    await addPermissionGrant(f.founder, "community_coordination", t.id);
    await claimTask(f.second, t.id);
    expect((await founderBootstrapFor(f.founder)).curator).toBe(true);
  });
});

// ── H5 ─────────────────────────────────────────────────────────────────────────

describe("H5: objection rounds", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  async function setup() {
    const fx = await createFixtures();
    const carol = await insertMember(fx.community.id, "Carol");
    const dave = await insertMember(fx.community.id, "Dave");
    const erin = await insertMember(fx.community.id, "Erin");
    const fay = await insertMember(fx.community.id, "Fay");
    await holdAdminsTask(erin, fx.branch.id);
    return { ...fx, carol, dave, erin, fay };
  }
  type S = Awaited<ReturnType<typeof setup>>;

  async function uncappedTask(s: S, overrides: Partial<typeof task.$inferInsert> = {}) {
    const t = await insertTask(s.community.id, s.branch.id, s.erin.id, {
      status: "claimed",
      capacity: null,
      openness: "request",
      title: "Uncapped",
      ...overrides,
    });
    await db.insert(taskAssignment).values({ taskId: t.id, memberId: s.alice.id });
    return t;
  }
  async function twoConcerns(s: S, taskId: string) {
    await raiseObjection(s.bob, taskId, s.alice.id, "work", "a");
    await raiseObjection(s.carol, taskId, s.alice.id, "work", "b");
  }

  it("a holder endorsed again closes the round and nobody else is seated by it, even on an uncapped task", async () => {
    const s = await setup();
    const t = await uncappedTask(s);
    await twoConcerns(s, t.id);
    const [standing] = await db.query.browseInterest.findMany({ where: (b, { eq: e }) => e(b.taskId, t.id) });
    const challenger = await expressCandidacy(s.dave, t.id);
    await endorseCandidacy(s.erin, t.id, standing.id);
    await endorseCandidacy(s.fay, t.id, standing.id);
    await endorseCandidacy(s.erin, t.id, challenger.id);
    await endorseCandidacy(s.fay, t.id, challenger.id);

    await resolveObjectionRounds(LATER);

    expect(await assignment(t.id, s.alice.id)).toMatchObject({ isOutgoing: false, displacedAt: null });
    expect(await assignment(t.id, s.dave.id)).toBeUndefined();
    const [cand] = await db.query.browseInterest.findMany({ where: (b, { eq: e }) => e(b.id, challenger.id) });
    expect(cand.status).toBe("failed");
  });

  it("a holder not endorsed again is displaced and the endorsed candidates are seated into the freed seats only", async () => {
    const s = await setup();
    const t = await uncappedTask(s);
    await twoConcerns(s, t.id);
    const dave = await expressCandidacy(s.dave, t.id);
    const fay = await expressCandidacy(s.fay, t.id);
    for (const c of [dave, fay]) {
      await endorseCandidacy(s.erin, t.id, c.id);
      await endorseCandidacy(s.carol, t.id, c.id);
    }

    await resolveObjectionRounds(LATER);

    expect((await assignment(t.id, s.alice.id)).displacedAt).not.toBeNull();
    // One seat freed, so exactly one challenger (the earlier one, on equal endorsements) is seated.
    const seated = [await assignment(t.id, s.dave.id), await assignment(t.id, s.fay.id)].filter(Boolean);
    expect(seated).toHaveLength(1);
  });

  it("the round's threshold is the task's own, else the community's default, and never below 1", async () => {
    expect(roundThresholdFor(null, 2)).toBe(2);
    expect(roundThresholdFor(5, 2)).toBe(5);
    expect(roundThresholdFor(0, 2)).toBe(1);
    expect(roundThresholdFor(null, 1)).toBe(1);

    const s = await setup();
    // A task whose own threshold is 0: the round still asks for one endorsement.
    const zero = await uncappedTask(s, { endorsementThreshold: 0, title: "Zero" });
    await twoConcerns(s, zero.id);
    const [r0] = await db.select().from(objectionRound).where(eq(objectionRound.taskId, zero.id));
    expect(r0.threshold).toBe(1);

    // No threshold of its own: the community default applies.
    await updateCommunity(s.erin, { objectionRoundThreshold: 3 });
    const none = await uncappedTask(s, { title: "None" });
    await db.insert(taskAssignment).values({ taskId: none.id, memberId: s.dave.id }).onConflictDoNothing();
    await raiseObjection(s.bob, none.id, s.alice.id, "work", "a");
    await raiseObjection(s.carol, none.id, s.alice.id, "work", "b");
    const [r1] = await db.select().from(objectionRound).where(eq(objectionRound.taskId, none.id));
    expect(r1.threshold).toBe(3);
  });

  it("a threshold of 0 never seats an unopposed challenger", async () => {
    const s = await setup();
    const t = await uncappedTask(s, { endorsementThreshold: 0 });
    await twoConcerns(s, t.id);
    const dave = await expressCandidacy(s.dave, t.id);
    void dave;
    await resolveObjectionRounds(LATER);
    // Alice was not endorsed (one needed, none given): displaced. Dave was not endorsed either.
    expect((await assignment(t.id, s.alice.id)).displacedAt).not.toBeNull();
    expect(await assignment(t.id, s.dave.id)).toBeUndefined();
  });

  it("work_objection_threshold has a minimum of 1, in validation and in the database", async () => {
    const s = await setup();
    await expect(updateCommunity(s.erin, { workObjectionThreshold: 0 })).rejects.toThrow();
    await expect(
      db.update(community).set({ workObjectionThreshold: 0 }).where(eq(community.id, s.community.id)),
    ).rejects.toThrow();
    await expect(
      db.update(community).set({ objectionRoundThreshold: 0 }).where(eq(community.id, s.community.id)),
    ).rejects.toThrow();
    await expect(
      db.update(community).set({ grantPauseMaxDays: 0 }).where(eq(community.id, s.community.id)),
    ).rejects.toThrow();
  });

  it("there is at most one running round per task, in the database itself", async () => {
    const s = await setup();
    const t = await uncappedTask(s);
    const values = { communityId: s.community.id, taskId: t.id, closesAt: new Date(Date.now() + DAY), threshold: 1 };
    await db.insert(objectionRound).values(values);
    await expect(db.insert(objectionRound).values(values)).rejects.toThrow();
  });

  it("opening a round tells the task's coordinators and curators as well as the holder, once", async () => {
    const s = await setup();
    const coord = await holdGrantTask(s.dave, s.branch.id, "branch_coordination");
    const curate = await holdGrantTask(s.fay, s.branch.id, "task_curation");
    void coord;
    void curate;
    const t = await uncappedTask(s);
    const scope = { branchId: s.branch.id, cycleId: null };
    expect((await listRoundNoticeRecipientIds(s.community.id, scope, [s.alice.id, s.bob.id])).sort()).toEqual(
      [s.dave.id, s.fay.id].sort(),
    );
    expect([...(await listCuratorIdsForScope(s.community.id, scope))]).toEqual([s.fay.id]);
    // Real coordination or curation held by a paused holder is not told.
    await db.insert(holderObjection).values({
      communityId: s.community.id,
      taskId: t.id,
      holderMemberId: s.fay.id,
      raisedBy: s.bob.id,
      kind: "conduct",
      reason: "x",
      routedTo: "admins",
    });
    const [o] = await db.select().from(holderObjection).where(eq(holderObjection.taskId, t.id));
    await db.insert(grantPause).values({ taskId: (await db.select().from(task).where(eq(task.title, "Holds task_curation")))[0].id, memberId: s.fay.id, objectionId: o.id });
    expect([...(await listCuratorIdsForScope(s.community.id, scope))]).toEqual([]);
  });
});

// ── M1, M3 ─────────────────────────────────────────────────────────────────────

describe("M1: a pause is keyed on (task, member), not on the assignment", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("releasing and claiming again does not clear it", async () => {
    const fx = await createFixtures();
    const carol = await insertMember(fx.community.id, "Carol");
    const erin = await insertMember(fx.community.id, "Erin");
    await holdAdminsTask(erin, fx.branch.id);
    await holdGrantTask(carol, fx.branch.id, "conflict_team");
    const k = await insertTask(fx.community.id, fx.branch.id, erin.id, { status: "claimed", capacity: 1, openness: "open", title: "Kitchen" });
    await addPermissionGrant(erin, "kitchen", k.id);
    await db.insert(taskAssignment).values({ taskId: k.id, memberId: fx.alice.id });

    const { isKitchenOwner } = await import("@/lib/kitchen/access");
    const o = await raiseObjection(fx.bob, k.id, fx.alice.id, "conduct", "Unsafe");
    await pauseHolderGrants(carol, o.objection.id, "while we look");
    expect(await isKitchenOwner(fx.alice)).toBe(false);

    await releaseTask(fx.alice, k.id);
    await claimTask(fx.alice, k.id);
    expect(await assignment(k.id, fx.alice.id)).toBeDefined();
    expect(await isKitchenOwner(fx.alice)).toBe(false);
    expect(await pausesOf(k.id)).toHaveLength(1);

    await resumeHolderGrants(carol, o.objection.id);
    expect(await isKitchenOwner(fx.alice)).toBe(true);
  });
});

describe("M3: the task API carries no pause state", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("getTask (behind GET /api/tasks/[id]) shows no pause field to anyone, and the holder learns only that they are paused", async () => {
    const fx = await createFixtures();
    const carol = await insertMember(fx.community.id, "Carol");
    const dave = await insertMember(fx.community.id, "Dave");
    await holdAdminsTask(dave, fx.branch.id);
    await holdGrantTask(carol, fx.branch.id, "conflict_team");
    const k = await holdGrantTask(fx.alice, fx.branch.id, "kitchen");
    const o = await raiseObjection(fx.bob, k.id, fx.alice.id, "conduct", "Unsafe");
    await pauseHolderGrants(carol, o.objection.id, "Handler's reason");

    for (const viewer of [fx.bob, dave, fx.alice, carol]) {
      const json = JSON.stringify(await getTask(viewer, k.id));
      expect(json).not.toMatch(/paus/i);
      expect(json).not.toContain("Handler's reason");
    }
  });
});

// ── M2 ─────────────────────────────────────────────────────────────────────────

describe("M2: View-as never shows a holder their own case", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("viewing as a handler hides concerns about, or raised by, the signed-in member", async () => {
    const fx = await createFixtures();
    const carol = await insertMember(fx.community.id, "Carol");
    const dave = await insertMember(fx.community.id, "Dave");
    await holdAdminsTask(dave, fx.branch.id);
    await holdGrantTask(carol, fx.branch.id, "conflict_team");
    const k = await holdGrantTask(fx.alice, fx.branch.id, "kitchen");
    await raiseObjection(fx.bob, k.id, fx.alice.id, "conduct", "Unsafe");

    // Carol (the handler) sees it; Alice viewing as Carol (real = alice) does not, and neither does Bob.
    expect(await listObjectionsToHandle(carol, k.id)).toHaveLength(1);
    expect(await listObjectionsToHandle(carol, k.id, fx.alice.id)).toEqual([]);
    expect(await listObjectionsToHandle(carol, k.id, fx.bob.id)).toEqual([]);
    // A different real member viewing as Carol sees what Carol sees.
    expect(await listObjectionsToHandle(carol, k.id, dave.id)).toHaveLength(1);
  });
});

// ── M4 ─────────────────────────────────────────────────────────────────────────

describe("M4: an open conflict team or mediation body counts as no team for conduct concerns", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("falls through to admins, and no ordinary member can pause or sees the objector", async () => {
    const fx = await createFixtures();
    const dave = await insertMember(fx.community.id, "Dave");
    const erin = await insertMember(fx.community.id, "Erin");
    await holdAdminsTask(erin, fx.branch.id);
    const k = await holdGrantTask(fx.alice, fx.branch.id, "kitchen");
    await db.insert(openPermissionGrant).values([
      { communityId: fx.community.id, moduleKey: "conflict_team" },
      { communityId: fx.community.id, moduleKey: "recruitment_mediation" },
    ]);
    expect(await isModuleOpenToEveryone(fx.community.id, "conflict_team")).toBe(true);

    const o = await raiseObjection(fx.bob, k.id, fx.alice.id, "conduct", "Unsafe");
    expect(o.route).toBe("admins");
    // Dave is an ordinary member: he can neither pause nor read it.
    await expect(pauseHolderGrants(dave, o.objection.id, "x")).rejects.toBeInstanceOf(NotFoundError);
    expect(await listObjectionsToHandle(dave, k.id)).toEqual([]);
    // The admin can.
    await pauseHolderGrants(erin, o.objection.id, "while we look");
    expect(await pausesOf(k.id)).toHaveLength(1);
  });

  it("a real conflict-team holder still takes it when the module is also open", async () => {
    const fx = await createFixtures();
    const carol = await insertMember(fx.community.id, "Carol");
    const dave = await insertMember(fx.community.id, "Dave");
    await holdGrantTask(carol, fx.branch.id, "conflict_team");
    const k = await holdGrantTask(fx.alice, fx.branch.id, "kitchen");
    await db.insert(openPermissionGrant).values({ communityId: fx.community.id, moduleKey: "conflict_team" });
    const o = await raiseObjection(fx.bob, k.id, fx.alice.id, "conduct", "Unsafe");
    expect(o.route).toBe("conflict_team");
    await expect(pauseHolderGrants(dave, o.objection.id, "x")).rejects.toBeInstanceOf(NotFoundError);
    await pauseHolderGrants(carol, o.objection.id, "ok");
  });
});

// ── M5 ─────────────────────────────────────────────────────────────────────────

describe("M5: a pause cannot lock the only admin out", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  async function soleAdminPaused() {
    const fx = await createFixtures();
    const carol = await insertMember(fx.community.id, "Carol");
    const dave = await insertMember(fx.community.id, "Dave");
    await holdGrantTask(carol, fx.branch.id, "conflict_team");
    // Alice is the only admin.
    const adminsTask = await holdAdminsTask(fx.alice, fx.branch.id);
    const o = await raiseObjection(fx.bob, adminsTask.id, fx.alice.id, "conduct", "Unsafe");
    await pauseHolderGrants(carol, o.objection.id, "while we look");
    return { ...fx, carol, dave, adminsTask, o };
  }

  it("another real admin can always lift it, seeing the pause and nothing else; an ordinary member cannot", async () => {
    const s = await soleAdminPaused();
    // Dave is an ordinary member now (Alice is paused, so nobody is a real admin: the latch keeps the gate shut).
    expect(await isAdminHolder(s.alice)).toBe(false);
    await expect(resumeHolderGrants(s.dave, s.o.objection.id)).rejects.toBeInstanceOf(NotFoundError);

    // A second admin arrives.
    const second = await insertTask(s.community.id, s.branch.id, s.carol.id, { title: "Admins 2", openness: "open", capacity: null });
    await addPermissionGrant(s.carol, "admin", second.id).catch(() => undefined);
    await db.insert(permissionGrant).values({ communityId: s.community.id, moduleKey: "admin", taskId: second.id }).onConflictDoNothing();
    await db.insert(taskAssignment).values({ taskId: second.id, memberId: s.dave.id });
    expect(await isAdminHolder(s.dave)).toBe(true);

    const view = await listObjectionsToHandle(s.dave, s.adminsTask.id);
    expect(view).toHaveLength(1);
    expect(view[0]).toMatchObject({ liftOnly: true, raisedByName: "—", reason: "" });

    // The holder (Alice) and the objector (Bob) still cannot.
    await expect(resumeHolderGrants(s.alice, s.o.objection.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(resumeHolderGrants(s.bob, s.o.objection.id)).rejects.toBeInstanceOf(NotFoundError);

    await resumeHolderGrants(s.dave, s.o.objection.id);
    expect(await pausesOf(s.adminsTask.id)).toHaveLength(0);
    expect(await isAdminHolder(s.alice)).toBe(true);
  });

  it("a pause lasts at most the community's days, with a reminder before and a log entry at the end", async () => {
    const s = await soleAdminPaused();
    const [pause] = await pausesOf(s.adminsTask.id);
    const [c] = await db.select().from(community).where(eq(community.id, s.community.id));
    expect(c.grantPauseMaxDays).toBe(30);

    // Long before the end: nothing.
    expect(await runGrantPauseJob(new Date(pause.pausedAt.getTime() + 10 * DAY))).toMatchObject({ reminded: 0, expired: 0 });
    // Inside the reminder window: one reminder, once.
    const warn = new Date(pause.pausedAt.getTime() + (30 - GRANT_PAUSE_EXPIRY_REMINDER_DAYS) * DAY + 60_000);
    expect(await runGrantPauseJob(warn)).toMatchObject({ reminded: 1, expired: 0 });
    expect(await runGrantPauseJob(new Date(warn.getTime() + 60_000))).toMatchObject({ reminded: 0, expired: 0 });
    expect((await pausesOf(s.adminsTask.id))[0].expiryRemindedAt).not.toBeNull();
    expect(await isAdminHolder(s.alice)).toBe(false);

    // At the end it lifts by itself, with the log entry on the objection.
    const end = new Date(pause.pausedAt.getTime() + 30 * DAY + 60_000);
    expect(await runGrantPauseJob(end)).toMatchObject({ expired: 1 });
    expect(await pausesOf(s.adminsTask.id)).toHaveLength(0);
    expect(await isAdminHolder(s.alice)).toBe(true);
    const [o] = await db.select().from(holderObjection).where(eq(holderObjection.id, s.o.objection.id));
    expect(o.pauseExpiredAt).not.toBeNull();
    expect(o.resumedAt).not.toBeNull();
    expect(o.resumedBy).toBeNull();
    expect(o.status).toBe("open");
    // The holding log shows the authority back: the episode is open again.
    const { permissionHolding } = await import("@/db/schema");
    const episodes = await db
      .select()
      .from(permissionHolding)
      .where(and(eq(permissionHolding.taskId, s.adminsTask.id), eq(permissionHolding.memberId, s.alice.id)));
    expect(episodes.some((e) => e.releasedAt === null)).toBe(true);

    // The same concern cannot pause again after it ran its course.
    await expect(pauseHolderGrants(s.carol, s.o.objection.id, "again")).rejects.toBeInstanceOf(ConflictError);
  });

  it("follows the community's own number of days", async () => {
    const s = await soleAdminPaused();
    await db.update(community).set({ grantPauseMaxDays: 5 }).where(eq(community.id, s.community.id));
    const [pause] = await pausesOf(s.adminsTask.id);
    expect(await runGrantPauseJob(new Date(pause.pausedAt.getTime() + 6 * DAY))).toMatchObject({ expired: 1 });
  });

  it("the setting is validated: at least 1 day", async () => {
    const s = await soleAdminPaused();
    await expect(updateCommunity(s.alice, { grantPauseMaxDays: 0 })).rejects.toThrow();
  });
});

// ── L1, L5, L6 ─────────────────────────────────────────────────────────────────

describe("lows fixed with the review", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("L5: member removal names concern records generically", async () => {
    const fx = await createFixtures();
    const carol = await insertMember(fx.community.id, "Carol");
    const erin = await insertMember(fx.community.id, "Erin");
    await holdAdminsTask(erin, fx.branch.id);
    await holdGrantTask(carol, fx.branch.id, "conflict_team");
    const k = await holdGrantTask(fx.alice, fx.branch.id, "kitchen");
    await raiseObjection(fx.bob, k.id, fx.alice.id, "conduct", "Unsafe");
    const err = await removeEmptyMember(erin, fx.bob.id).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictError);
    expect(String(err.message)).not.toMatch(/objection|conflict report/i);
    expect(String(err.message)).toMatch(/concerns on record/);
  });

  it("L6: a done task asks nothing of its holders", async () => {
    const fx = await createFixtures();
    const carol = await insertMember(fx.community.id, "Carol");
    await holdAdminsTask(carol, fx.branch.id);
    const t = await insertTask(fx.community.id, fx.branch.id, carol.id, {
      status: "done",
      capacity: 1,
      confirmationRequired: true,
    });
    await db.insert(taskAssignment).values({ taskId: t.id, memberId: fx.alice.id, lastConfirmedAt: new Date("2026-01-15T10:00:00Z") });
    expect(await runConfirmationJob(new Date("2027-02-01T10:00:00Z"))).toMatchObject({ checked: 0 });
  });

  it("L1: only the founder claims the founding tasks, and only while the stand-in is in force", async () => {
    const { claimFoundingTasks } = await import("@/lib/founding-setup");
    const c = await getOrCreateCommunity();
    const [founder] = await db
      .insert(member)
      .values({ communityId: c.id, name: "Founder", joinedAt: new Date("2026-01-01T00:00:00Z") })
      .returning();
    const [second] = await db
      .insert(member)
      .values({ communityId: c.id, name: "Second", joinedAt: new Date("2026-02-01T00:00:00Z") })
      .returning();
    const { branch } = await import("@/db/schema");
    const [b] = await db.insert(branch).values({ communityId: c.id, name: "Fruit" }).returning();
    const t = await insertTask(c.id, b.id, founder.id, { title: "Admins", openness: "community_endorsed", capacity: null });
    await addPermissionGrant(founder, "admin", t.id);

    // A later member is refused by requireAdmins in a founding community.
    await expect(claimFoundingTasks(second, ["admin"])).rejects.toBeInstanceOf(ForbiddenError);
    await expect(requireAdmins(second)).rejects.toBeInstanceOf(ForbiddenError);
    // Once Admins is held, even a real admin cannot use this door for the role again.
    expect(await claimFoundingTasks(founder, ["admin"])).toEqual(["admin"]);
    expect(await founderBootstrapFor(founder)).toEqual({ admin: false, curator: true });
    const t2 = await insertTask(c.id, b.id, founder.id, { title: "More admins", openness: "community_endorsed", capacity: null });
    await addPermissionGrant(founder, "admin", t2.id);
    await db.insert(taskAssignment).values({ taskId: t.id, memberId: second.id });
    await expect(claimFoundingTasks(second, ["admin"])).resolves.toEqual([]);
  });

  it("AppError is what a refused claim raises (sanity for the L1 loop)", () => {
    expect(new ConflictError("x")).toBeInstanceOf(AppError);
  });

  it("isCoordinationHolder is unchanged for an ordinary coordinator", async () => {
    const fx = await createFixtures();
    await holdGrantTask(fx.alice, fx.branch.id, "branch_coordination");
    expect(await isCoordinationHolder(fx.alice, { branchId: fx.branch.id, cycleId: null })).toBe(true);
  });
});
