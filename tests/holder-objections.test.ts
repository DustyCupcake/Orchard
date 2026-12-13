import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { browseInterest, community, conflictReport, conflictReportExclusion, holderObjection, objectionRound, task, taskAssignment } from "@/db/schema";
import { acknowledgeConflictReport, getConflictReport, listConflictReports, recuseSelf, resolveConflictReport } from "@/lib/conflict";
import { AppError, ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { isKitchenOwner } from "@/lib/kitchen/access";
import { setModuleOpen } from "@/lib/permissions";
import { updateCommunity } from "@/lib/settings";
import { getTask } from "@/lib/tasks";
import {
  OBJECTION_ROUND_DAYS,
  canHandleObjection,
  closeObjectionRound,
  endorseCandidacy,
  expressCandidacy,
  getMyGrantPause,
  getObjectionForConflictReport,
  listMyObjections,
  listObjectionsToHandle,
  pauseHolderGrants,
  raiseObjection,
  resolveObjection,
  resolveObjectionRounds,
  resumeHolderGrants,
  seatedCount,
  withdrawCandidacy,
  withdrawObjection,
} from "@/lib/tasks";
import { createFixtures, holdAdminsTask, holdGrantTask, insertMember, insertTask, resetDatabase } from "./helpers";

// Slice 7b of docs/plans/permissions-overhaul-plan.md (§2.8, option E).

const LATER = new Date(Date.now() + (OBJECTION_ROUND_DAYS + 1) * 24 * 60 * 60 * 1000);

async function setup() {
  const fx = await createFixtures();
  const carol = await insertMember(fx.community.id, "Carol");
  const dave = await insertMember(fx.community.id, "Dave");
  const erin = await insertMember(fx.community.id, "Erin");
  // Erin holds Admins, so the others are ordinary members; she is also a bystander to every case below.
  await holdAdminsTask(erin, fx.branch.id);
  return { ...fx, carol, dave, erin };
}
type Setup = Awaited<ReturnType<typeof setup>>;

// A task alice holds. Not community_endorsed: a round must not need it to be.
async function aliceTask(s: Setup, overrides: Partial<typeof task.$inferInsert> = {}) {
  const t = await insertTask(s.community.id, s.branch.id, s.erin.id, { status: "claimed", capacity: 1, title: "Orchard keys", ...overrides });
  await db.insert(taskAssignment).values({ taskId: t.id, memberId: s.alice.id });
  return t;
}

async function openRound(taskId: string) {
  const [r] = await db.select().from(objectionRound).where(eq(objectionRound.taskId, taskId));
  return r ?? null;
}
async function candidacyOf(taskId: string, memberId: string) {
  const [c] = await db.select().from(browseInterest).where(and(eq(browseInterest.taskId, taskId), eq(browseInterest.memberId, memberId)));
  return c;
}
async function assignment(taskId: string, memberId: string) {
  const [a] = await db.select().from(taskAssignment).where(and(eq(taskAssignment.taskId, taskId), eq(taskAssignment.memberId, memberId)));
  return a;
}
async function objectionsAbout(taskId: string) {
  return db.select().from(holderObjection).where(eq(holderObjection.taskId, taskId));
}

describe("work objections open an endorsement round at the community's threshold", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("does nothing below the threshold, and the default threshold is 2", async () => {
    const s = await setup();
    const t = await aliceTask(s);
    const [c] = await db.select().from(community).where(eq(community.id, s.community.id));
    expect(c.workObjectionThreshold).toBe(2);

    const first = await raiseObjection(s.bob, t.id, s.alice.id, "work", "Hasn't been around for weeks");
    expect(first).toMatchObject({ route: "round", roundOpened: false });
    expect(await openRound(t.id)).toBeNull();
    expect(await candidacyOf(t.id, s.alice.id)).toBeUndefined();
    expect((await assignment(t.id, s.alice.id)).isOutgoing).toBe(false);
  });

  it("opens a one-off round when the open work objections reach the threshold, on a task that is not community_endorsed", async () => {
    const s = await setup();
    const t = await aliceTask(s, { openness: "open" });
    await raiseObjection(s.bob, t.id, s.alice.id, "work", "Not doing it");
    const second = await raiseObjection(s.carol, t.id, s.alice.id, "work", "Not a good fit");
    expect(second.roundOpened).toBe(true);

    const round = await openRound(t.id);
    expect(round).not.toBeNull();
    expect(round!.closedAt).toBeNull();
    expect(round!.threshold).toBe(2);
    expect(round!.closesAt.getTime()).toBeGreaterThan(Date.now() + (OBJECTION_ROUND_DAYS - 1) * 24 * 3600_000);
    // The holder stands automatically; the task's openness is untouched.
    const standing = await candidacyOf(t.id, s.alice.id);
    expect(standing).toMatchObject({ status: "open", objectionRoundId: round!.id });
    expect((await getTask(s.bob, t.id)).openness).toBe("open");
    // Both objections belong to the round.
    expect((await objectionsAbout(t.id)).map((o) => o.roundId)).toEqual([round!.id, round!.id]);
  });

  it("follows the community's own threshold", async () => {
    const s = await setup();
    await updateCommunity(s.erin, { workObjectionThreshold: 1 });
    const t = await aliceTask(s);
    expect((await raiseObjection(s.bob, t.id, s.alice.id, "work", "Not a fit")).roundOpened).toBe(true);
  });

  it("counts per holder: one objection each about two holders opens nothing", async () => {
    const s = await setup();
    const t = await aliceTask(s, { capacity: 2 });
    await db.insert(taskAssignment).values({ taskId: t.id, memberId: s.dave.id });
    await raiseObjection(s.bob, t.id, s.alice.id, "work", "x");
    await raiseObjection(s.carol, t.id, s.dave.id, "work", "y");
    expect(await openRound(t.id)).toBeNull();
  });

  it("lets the holder keep their authority during the round", async () => {
    const s = await setup();
    const kitchen = await holdGrantTask(s.alice, s.branch.id, "kitchen");
    await raiseObjection(s.bob, kitchen.id, s.alice.id, "work", "Not doing it");
    await raiseObjection(s.carol, kitchen.id, s.alice.id, "work", "Not a good fit");
    expect(await openRound(kitchen.id)).not.toBeNull();
    expect(await isKitchenOwner(s.alice)).toBe(true);
    const a = await assignment(kitchen.id, s.alice.id);
    expect(a).toMatchObject({ isOutgoing: false, displacedAt: null });
    // Nothing is seated or unseated before it closes, even with endorsements.
    await expressCandidacy(s.dave, kitchen.id);
    expect(await seatedCount(db, kitchen.id)).toBe(1);
  });

  it("resolves the holder's way: endorsed again, they continue and the objections are answered by the round", async () => {
    const s = await setup();
    const t = await aliceTask(s);
    await raiseObjection(s.bob, t.id, s.alice.id, "work", "Not doing it");
    await raiseObjection(s.carol, t.id, s.alice.id, "work", "Not a good fit");
    const standing = await candidacyOf(t.id, s.alice.id);
    await endorseCandidacy(s.dave, t.id, standing.id);
    const result = await endorseCandidacy(s.erin, t.id, standing.id);
    // A holder's endorsements do not seat anyone early.
    expect(result.status).toBe("open");
    expect(result.endorsementCount).toBe(2);

    expect(await resolveObjectionRounds(new Date())).toMatchObject({ closed: 0 });
    expect(await resolveObjectionRounds(LATER)).toMatchObject({ closed: 1 });

    expect((await assignment(t.id, s.alice.id))).toMatchObject({ isOutgoing: false, displacedAt: null });
    expect((await candidacyOf(t.id, s.alice.id)).status).toBe("confirmed");
    expect((await openRound(t.id))!.closedAt).not.toBeNull();
    for (const o of await objectionsAbout(t.id)) {
      expect(o).toMatchObject({ status: "resolved", outcome: "answered_by_round" });
    }
    // Closed is closed: a second pass does nothing, and the count starts again.
    expect(await closeObjectionRound((await openRound(t.id))!.id, LATER)).toBe(false);
    expect((await raiseObjection(s.bob, t.id, s.alice.id, "work", "Again")).roundOpened).toBe(false);
  });

  it("resolves the other way: not endorsed, the holder is outgoing and the endorsed candidate is seated", async () => {
    const s = await setup();
    const t = await aliceTask(s);
    await raiseObjection(s.bob, t.id, s.alice.id, "work", "Not doing it");
    await raiseObjection(s.carol, t.id, s.alice.id, "work", "Not a good fit");
    const dave = await expressCandidacy(s.dave, t.id);
    await endorseCandidacy(s.bob, t.id, dave.id);
    await endorseCandidacy(s.carol, t.id, dave.id);
    // Capacity is 1 and alice still holds it: nobody is seated before the close.
    expect(await assignment(t.id, s.dave.id)).toBeUndefined();

    await resolveObjectionRounds(LATER);

    expect(await assignment(t.id, s.alice.id)).toMatchObject({ isOutgoing: true });
    expect((await assignment(t.id, s.alice.id)).displacedAt).not.toBeNull();
    expect(await assignment(t.id, s.dave.id)).toBeDefined();
    expect((await candidacyOf(t.id, s.dave.id)).status).toBe("confirmed");
    expect((await candidacyOf(t.id, s.alice.id)).status).toBe("failed");
    for (const o of await objectionsAbout(t.id)) expect(o).toMatchObject({ status: "resolved", outcome: "holder_replaced" });
    expect(await seatedCount(db, t.id)).toBe(1);
  });

  it("leaves the seat open when nobody is endorsed, and a challenger short of the threshold is not seated", async () => {
    const s = await setup();
    const t = await aliceTask(s);
    await raiseObjection(s.bob, t.id, s.alice.id, "work", "a");
    await raiseObjection(s.carol, t.id, s.alice.id, "work", "b");
    const dave = await expressCandidacy(s.dave, t.id);
    await endorseCandidacy(s.bob, t.id, dave.id);
    await resolveObjectionRounds(LATER);
    expect((await assignment(t.id, s.alice.id)).isOutgoing).toBe(true);
    expect(await assignment(t.id, s.dave.id)).toBeUndefined();
    expect((await candidacyOf(t.id, s.dave.id)).status).toBe("failed");
    expect(await seatedCount(db, t.id)).toBe(0);
  });

  it("does not let a displaced holder take their seat back, and the holder cannot withdraw from the round", async () => {
    const s = await setup();
    const t = await aliceTask(s);
    await raiseObjection(s.bob, t.id, s.alice.id, "work", "a");
    await raiseObjection(s.carol, t.id, s.alice.id, "work", "b");
    const standing = await candidacyOf(t.id, s.alice.id);
    await expect(withdrawCandidacy(s.alice, t.id, standing.id)).rejects.toBeInstanceOf(ConflictError);
    await resolveObjectionRounds(LATER);
    const { setOutgoing } = await import("@/lib/tasks");
    await expect(setOutgoing(s.alice, t.id, false)).rejects.toBeInstanceOf(ConflictError);
  });

  it("takes candidacies and endorsements only while the round runs, and not at all without one", async () => {
    const s = await setup();
    const t = await aliceTask(s);
    await expect(expressCandidacy(s.dave, t.id)).rejects.toBeInstanceOf(ConflictError);
    await raiseObjection(s.bob, t.id, s.alice.id, "work", "a");
    await raiseObjection(s.carol, t.id, s.alice.id, "work", "b");
    await db.update(objectionRound).set({ closesAt: new Date(Date.now() - 1000) }).where(eq(objectionRound.taskId, t.id));
    await expect(expressCandidacy(s.dave, t.id)).rejects.toBeInstanceOf(ConflictError);
    const standing = await candidacyOf(t.id, s.alice.id);
    await expect(endorseCandidacy(s.dave, t.id, standing.id)).rejects.toBeInstanceOf(ConflictError);
  });

  it("a holder who left before the close has nothing left to answer", async () => {
    const s = await setup();
    const t = await aliceTask(s);
    await raiseObjection(s.bob, t.id, s.alice.id, "work", "a");
    await raiseObjection(s.carol, t.id, s.alice.id, "work", "b");
    await db.delete(taskAssignment).where(and(eq(taskAssignment.taskId, t.id), eq(taskAssignment.memberId, s.alice.id)));
    await resolveObjectionRounds(LATER);
    for (const o of await objectionsAbout(t.id)) expect(o).toMatchObject({ status: "resolved", outcome: "holder_left" });
  });
});

describe("conduct objections go to the conflict team, then mediation, then admins, and never to a round", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("files a conflict report with the holder excluded, and never opens a round, even past the threshold", async () => {
    const s = await setup();
    const t = await aliceTask(s);
    await holdGrantTask(s.carol, s.branch.id, "conflict_team");

    const first = await raiseObjection(s.bob, t.id, s.alice.id, "conduct", "Made me feel unsafe");
    const second = await raiseObjection(s.dave, t.id, s.alice.id, "conduct", "Same here");
    expect(first.route).toBe("conflict_team");
    expect(second.route).toBe("conflict_team");
    expect(await openRound(t.id)).toBeNull();

    const reportId = first.objection.conflictReportId!;
    const [report] = await db.select().from(conflictReport).where(eq(conflictReport.id, reportId));
    expect(report.reportedBy).toBe(s.bob.id);
    expect(report.description).toContain("Made me feel unsafe");
    const exclusions = await db.select().from(conflictReportExclusion).where(eq(conflictReportExclusion.reportId, reportId));
    expect(exclusions.map((e) => e.memberId)).toEqual([s.alice.id]);
    // Carol (the team) sees it; the objector sees their own; the holder's queue has nothing.
    expect((await listConflictReports(s.carol)).map((r) => r.id)).toContain(reportId);
    expect((await listConflictReports(s.bob)).map((r) => r.id)).toEqual([reportId]);
    expect(await listConflictReports(s.alice)).toEqual([]);
    await expect(getConflictReport(s.alice, reportId)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("keeps the holder off their own case even when they are on the team, or the team is open to everyone", async () => {
    const s = await setup();
    const t = await aliceTask(s);
    const teamTask = await holdGrantTask(s.carol, s.branch.id, "conflict_team");
    await db.insert(taskAssignment).values({ taskId: teamTask.id, memberId: s.alice.id });

    const r = await raiseObjection(s.bob, t.id, s.alice.id, "conduct", "Unsafe");
    expect(r.route).toBe("conflict_team");
    expect(await listConflictReports(s.alice)).toEqual([]);
    expect(await canHandleObjection(s.alice, r.objection)).toBe(false);
    expect(await canHandleObjection(s.carol, r.objection)).toBe(true);

    await setModuleOpen(s.erin, "conflict_team", true, { confirmedReportExposure: true });
    const again = await raiseObjection(s.dave, t.id, s.alice.id, "conduct", "Also unsafe");
    expect(again.route).toBe("conflict_team");
    expect(await listConflictReports(s.alice)).toEqual([]);
    expect((await listConflictReports(s.erin)).map((x) => x.id)).toContain(again.objection.conflictReportId);
  });

  it("falls back to the mediation body when nobody but the holder holds the conflict team", async () => {
    const s = await setup();
    const t = await aliceTask(s);
    // Alice is the whole conflict team: the case would be hers to handle.
    await holdGrantTask(s.alice, s.branch.id, "conflict_team");
    await holdGrantTask(s.dave, s.branch.id, "recruitment_mediation");

    const r = await raiseObjection(s.bob, t.id, s.alice.id, "conduct", "Unsafe");
    expect(r.route).toBe("mediation");
    expect(r.objection.conflictReportId).toBeNull();
    expect(await openRound(t.id)).toBeNull();
    expect(await canHandleObjection(s.dave, r.objection)).toBe(true);
    expect(await canHandleObjection(s.erin, r.objection)).toBe(false);
    expect((await listObjectionsToHandle(s.dave, t.id)).map((o) => o.id)).toEqual([r.objection.id]);
  });

  it("falls back to admins when there is no conflict team and no mediation body", async () => {
    const s = await setup();
    const t = await aliceTask(s);
    const r = await raiseObjection(s.bob, t.id, s.alice.id, "conduct", "Unsafe");
    expect(r.route).toBe("admins");
    expect(await openRound(t.id)).toBeNull();
    expect(await canHandleObjection(s.erin, r.objection)).toBe(true);
    expect(await canHandleObjection(s.carol, r.objection)).toBe(false);
    // An admin who is the holder is never on their own case: it stays with whoever else is.
    const adminTask = await aliceTask(s, { title: "Admin's own" });
    await db.insert(taskAssignment).values({ taskId: adminTask.id, memberId: s.erin.id }).onConflictDoNothing();
    const own = await raiseObjection(s.bob, adminTask.id, s.erin.id, "conduct", "About the admin");
    expect(own.route).toBe("admins");
    expect(await canHandleObjection(s.erin, own.objection)).toBe(false);
  });
});

describe("a handler can pause the holder's grants until the concern is settled", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("pauses and resumes, for the team only, and records who and why", async () => {
    const s = await setup();
    const kitchen = await holdGrantTask(s.alice, s.branch.id, "kitchen");
    await holdGrantTask(s.carol, s.branch.id, "conflict_team");
    const r = await raiseObjection(s.bob, kitchen.id, s.alice.id, "conduct", "Unsafe");

    // Not the holder, not the objector, not a bystander.
    for (const who of [s.alice, s.bob, s.dave]) {
      await expect(pauseHolderGrants(who, r.objection.id, "x")).rejects.toBeInstanceOf(NotFoundError);
    }
    await expect(pauseHolderGrants(s.carol, r.objection.id, "  ")).rejects.toBeInstanceOf(AppError);

    expect(await isKitchenOwner(s.alice)).toBe(true);
    await pauseHolderGrants(s.carol, r.objection.id, "Until we have spoken to everyone");
    expect(await isKitchenOwner(s.alice)).toBe(false);
    // The task is theirs still.
    expect(await assignment(kitchen.id, s.alice.id)).toMatchObject({ isShadow: false, isOutgoing: false });
    const [row] = await objectionsAbout(kitchen.id);
    expect(row).toMatchObject({ pausedBy: s.carol.id, pausedReason: "Until we have spoken to everyone" });
    expect(row.pausedAt).not.toBeNull();
    await expect(pauseHolderGrants(s.carol, r.objection.id, "again")).rejects.toBeInstanceOf(ConflictError);

    await resumeHolderGrants(s.carol, r.objection.id);
    expect(await isKitchenOwner(s.alice)).toBe(true);
    expect((await objectionsAbout(kitchen.id))[0].resumedBy).toBe(s.carol.id);
    await expect(resumeHolderGrants(s.carol, r.objection.id)).rejects.toBeInstanceOf(ConflictError);
  });

  it("only conduct concerns can pause", async () => {
    const s = await setup();
    const t = await aliceTask(s);
    const w = await raiseObjection(s.bob, t.id, s.alice.id, "work", "Not a fit");
    await expect(pauseHolderGrants(s.erin, w.objection.id, "x")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("resolving the conflict report settles the objection and lifts the pause", async () => {
    const s = await setup();
    const kitchen = await holdGrantTask(s.alice, s.branch.id, "kitchen");
    await holdGrantTask(s.carol, s.branch.id, "conflict_team");
    const r = await raiseObjection(s.bob, kitchen.id, s.alice.id, "conduct", "Unsafe");
    await pauseHolderGrants(s.carol, r.objection.id, "Pending");
    expect(await isKitchenOwner(s.alice)).toBe(false);

    // The conflict team settles its own case through the report.
    await expect(resolveObjection(s.carol, r.objection.id, "done")).rejects.toBeInstanceOf(ConflictError);
    await acknowledgeConflictReport(s.carol, r.objection.conflictReportId!);
    await resolveConflictReport(s.carol, r.objection.conflictReportId!, { resolutionNote: "Spoke with both; agreed steps" });
    expect(await isKitchenOwner(s.alice)).toBe(true);
    const [row] = await objectionsAbout(kitchen.id);
    expect(row).toMatchObject({ status: "resolved", outcome: "handled", resolvedBy: s.carol.id });
    expect(row.resumedAt).not.toBeNull();
  });

  it("settling a mediation or admin objection lifts the pause too", async () => {
    const s = await setup();
    const kitchen = await holdGrantTask(s.alice, s.branch.id, "kitchen");
    const r = await raiseObjection(s.bob, kitchen.id, s.alice.id, "conduct", "Unsafe");
    expect(r.route).toBe("admins");
    await pauseHolderGrants(s.erin, r.objection.id, "Pending");
    expect(await isKitchenOwner(s.alice)).toBe(false);
    await expect(resolveObjection(s.erin, r.objection.id, " ")).rejects.toBeInstanceOf(AppError);
    await resolveObjection(s.erin, r.objection.id, "Settled with a conversation");
    expect(await isKitchenOwner(s.alice)).toBe(true);
    expect((await objectionsAbout(kitchen.id))[0]).toMatchObject({ status: "resolved", outcome: "handled" });
  });

  it("a team member recused from the report cannot pause", async () => {
    const s = await setup();
    const kitchen = await holdGrantTask(s.alice, s.branch.id, "kitchen");
    const team = await holdGrantTask(s.carol, s.branch.id, "conflict_team");
    await db.insert(taskAssignment).values({ taskId: team.id, memberId: s.dave.id });
    const r = await raiseObjection(s.bob, kitchen.id, s.alice.id, "conduct", "Unsafe");
    await recuseSelf(s.dave, r.objection.conflictReportId!);
    await expect(pauseHolderGrants(s.dave, r.objection.id, "x")).rejects.toBeInstanceOf(NotFoundError);
    expect(await getObjectionForConflictReport(s.dave, r.objection.conflictReportId!)).toBeNull();
    expect((await getObjectionForConflictReport(s.carol, r.objection.conflictReportId!))?.id).toBe(r.objection.id);
    await pauseHolderGrants(s.carol, r.objection.id, "ok");
  });
});

describe("the objector is shielded", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("is shown to whoever settles it and to the objector, and never to the holder or a bystander", async () => {
    const s = await setup();
    const kitchen = await holdGrantTask(s.alice, s.branch.id, "kitchen");
    await holdGrantTask(s.carol, s.branch.id, "conflict_team");
    const r = await raiseObjection(s.bob, kitchen.id, s.alice.id, "conduct", "Unsafe");
    await pauseHolderGrants(s.carol, r.objection.id, "Pending; the reason is for handlers");

    const seen = await listObjectionsToHandle(s.carol, kitchen.id);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ raisedByName: "Bob", holderName: "Alice", reason: "Unsafe" });

    // The holder: nothing to handle, no concern of their own, and the pause tells them only that it exists.
    expect(await listObjectionsToHandle(s.alice, kitchen.id)).toEqual([]);
    expect(await listMyObjections(s.alice, kitchen.id)).toEqual([]);
    const pause = await getMyGrantPause(s.alice, kitchen.id);
    expect(Object.keys(pause!)).toEqual(["pausedAt"]);
    // The task as the holder reads it carries nothing about it either.
    const asHolder = JSON.stringify(await getTask(s.alice, kitchen.id));
    expect(asHolder).not.toContain("Bob");
    expect(asHolder).not.toContain(s.bob.id);
    expect(asHolder).not.toContain("Pending; the reason");
    // A bystander sees none of it.
    expect(await listObjectionsToHandle(s.dave, kitchen.id)).toEqual([]);
    // Erin is a real admin, who can lift the pause (and only that): no objector, no reason, no note.
    const adminView = await listObjectionsToHandle(s.erin, kitchen.id);
    expect(adminView).toHaveLength(1);
    expect(adminView[0]).toMatchObject({ liftOnly: true, paused: true, raisedByName: "—", reason: "", pausedReason: null });
    expect(JSON.stringify(adminView)).not.toContain("Bob");
    expect(JSON.stringify(adminView)).not.toContain("Unsafe");
    // The objector sees their own, and can take it back.
    expect((await listMyObjections(s.bob, kitchen.id)).map((o) => o.id)).toEqual([r.objection.id]);
    expect((await withdrawObjection(s.bob, r.objection.id)).status).toBe("withdrawn");
    await expect(withdrawObjection(s.carol, r.objection.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("keeps who raised a work objection from the holder too", async () => {
    const s = await setup();
    const t = await aliceTask(s);
    await raiseObjection(s.bob, t.id, s.alice.id, "work", "Not a fit");
    expect(await listMyObjections(s.alice, t.id)).toEqual([]);
    expect(await listObjectionsToHandle(s.erin, t.id)).toEqual([]);
    expect(JSON.stringify(await getTask(s.alice, t.id))).not.toContain(s.bob.id);
  });
});

describe("what may be raised", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("refuses an objection to yourself, a duplicate, a non-holder, a shadow, and no reason", async () => {
    const s = await setup();
    const t = await aliceTask(s);
    await expect(raiseObjection(s.alice, t.id, s.alice.id, "work", "x")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(raiseObjection(s.alice, t.id, s.alice.id, "conduct", "x")).rejects.toBeInstanceOf(ForbiddenError);

    await raiseObjection(s.bob, t.id, s.alice.id, "work", "x");
    await expect(raiseObjection(s.bob, t.id, s.alice.id, "work", "again")).rejects.toBeInstanceOf(ConflictError);
    // A different kind from the same person is a different concern.
    await expect(raiseObjection(s.bob, t.id, s.alice.id, "conduct", "different")).resolves.toBeDefined();
    // Withdrawn means it can be raised again.
    const mine = (await listMyObjections(s.bob, t.id)).find((o) => o.kind === "work")!;
    await withdrawObjection(s.bob, mine.id);
    await expect(raiseObjection(s.bob, t.id, s.alice.id, "work", "back")).resolves.toBeDefined();

    // Carol does not hold it; Dave only shadows it.
    await expect(raiseObjection(s.bob, t.id, s.carol.id, "work", "x")).rejects.toBeInstanceOf(ConflictError);
    await db.insert(taskAssignment).values({ taskId: t.id, memberId: s.dave.id, isShadow: true });
    await expect(raiseObjection(s.bob, t.id, s.dave.id, "conduct", "x")).rejects.toBeInstanceOf(ConflictError);

    await expect(raiseObjection(s.carol, t.id, s.alice.id, "work", "   ")).rejects.toBeInstanceOf(AppError);
    await expect(raiseObjection(s.carol, t.id, s.alice.id, "work", "x".repeat(2001))).rejects.toBeInstanceOf(AppError);
  });

  it("refuses a work objection to a holder whose seat is already open (lapsed or displaced), but not a conduct one", async () => {
    const s = await setup();
    const t = await aliceTask(s);
    await db.update(taskAssignment).set({ isOutgoing: true, displacedAt: new Date() }).where(eq(taskAssignment.taskId, t.id));
    await expect(raiseObjection(s.bob, t.id, s.alice.id, "work", "x")).rejects.toBeInstanceOf(ConflictError);
    await expect(raiseObjection(s.bob, t.id, s.alice.id, "conduct", "x")).resolves.toBeDefined();
  });

  it("can be raised at any time: a task with no confirmation, in any status", async () => {
    const s = await setup();
    const t = await aliceTask(s, { confirmationRequired: false, status: "waiting", nextCheckinAt: new Date(Date.now() + 86400_000) });
    await expect(raiseObjection(s.bob, t.id, s.alice.id, "work", "x")).resolves.toBeDefined();
  });
});
