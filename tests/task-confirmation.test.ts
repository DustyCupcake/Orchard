import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { branch, community, cycle, permissionGrant, task, taskAssignment } from "@/db/schema";
import { ConflictError, ForbiddenError } from "@/lib/errors";
import { isAdminHolder } from "@/lib/settings/admins";
import { updateCommunity } from "@/lib/settings";
import { claimTask, confirmContinuing, getTaskConfirmationState, runConfirmationJob, setOutgoing, setTaskConfirmation } from "@/lib/tasks";
import { addMonths } from "@/lib/tasks/confirmation";
import { listAwaitingConfirmations } from "@/lib/tasks/coordination-dashboard";
import { createFixtures, holdAdminsTask, holdGrantTask, insertMember, insertTask, resetDatabase } from "./helpers";

// Slice 7 of docs/plans/permissions-overhaul-plan.md (§2.6): holders of a task
// that asks for it confirm they are still doing it; a miss makes them outgoing.
// Every job run here passes its own clock, so the dates are the test.

const CLAIMED = new Date("2026-01-15T10:00:00Z");
// 12 months later, the community default.
const DUE = new Date("2027-01-15T10:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

async function setup() {
  const fx = await createFixtures();
  const carol = await insertMember(fx.community.id, "Carol");
  // Carol holds Admins so alice and bob are ordinary members.
  const adminsTask = await holdAdminsTask(carol, fx.branch.id);
  return { ...fx, carol, adminsTask };
}
type Setup = Awaited<ReturnType<typeof setup>>;

// A task `holder` really holds, asking for confirmation, last confirmed at CLAIMED.
async function confirmedTask(
  s: Setup,
  holder: { id: string },
  overrides: Partial<typeof task.$inferInsert> = {},
) {
  const t = await insertTask(s.community.id, s.branch.id, s.carol.id, {
    status: "claimed",
    capacity: 1,
    confirmationRequired: true,
    ...overrides,
  });
  await db.insert(taskAssignment).values({ taskId: t.id, memberId: holder.id, lastConfirmedAt: CLAIMED });
  return t;
}

async function assignment(taskId: string, memberId: string) {
  const [row] = await db
    .select()
    .from(taskAssignment)
    .where(and(eq(taskAssignment.taskId, taskId), eq(taskAssignment.memberId, memberId)));
  return row;
}

describe("confirmation: reminders, the due notice and the lapse", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("walks a holder from confirmed to reminded to due to lapsed on the dates, once each", async () => {
    const s = await setup();
    const t = await confirmedTask(s, s.alice);

    // More than a month before it is due: nothing.
    expect(await runConfirmationJob(new Date("2026-12-14T10:00:00Z"))).toMatchObject({ reminded: 0, dueNotified: 0, lapsed: 0 });

    // A month before: one reminder, and only one however often the job ticks.
    const monthBefore = new Date("2026-12-15T10:00:00Z");
    expect(await runConfirmationJob(monthBefore)).toMatchObject({ reminded: 1, dueNotified: 0, lapsed: 0 });
    expect(await runConfirmationJob(new Date(monthBefore.getTime() + 60_000))).toMatchObject({ reminded: 0, dueNotified: 0 });
    let a = await assignment(t.id, s.alice.id);
    expect(a.confirmationRemindedAt).not.toBeNull();
    expect(a.isOutgoing).toBe(false);

    // The day it is due: the second notice, and still no lapse.
    expect(await runConfirmationJob(DUE)).toMatchObject({ reminded: 0, dueNotified: 1, lapsed: 0 });
    expect(await runConfirmationJob(new Date(DUE.getTime() + 60_000))).toMatchObject({ dueNotified: 0, lapsed: 0 });
    a = await assignment(t.id, s.alice.id);
    expect(a.confirmationDueNotifiedAt).not.toBeNull();
    expect(a.isOutgoing).toBe(false);

    // Still inside the day after the notice: not yet.
    expect(await runConfirmationJob(new Date(DUE.getTime() + 12 * 60 * 60 * 1000))).toMatchObject({ lapsed: 0 });
    expect((await assignment(t.id, s.alice.id)).isOutgoing).toBe(false);

    // A day on with no answer: the miss.
    expect(await runConfirmationJob(new Date(DUE.getTime() + DAY + 60_000))).toMatchObject({ lapsed: 1 });
    a = await assignment(t.id, s.alice.id);
    expect(a.isOutgoing).toBe(true);
    expect(a.confirmationLapsedAt).not.toBeNull();
    // They keep the task.
    expect(a.isShadow).toBe(false);

    // And it is not lapsed twice.
    expect(await runConfirmationJob(new Date(DUE.getTime() + 5 * DAY))).toMatchObject({ lapsed: 0, checked: 0 });
  });

  it("never lapses a holder in one run that has not had the due notice, however late the job is", async () => {
    const s = await setup();
    const t = await confirmedTask(s, s.alice);

    // The job was down for a year: it sends the notice now and lapses a day later.
    const late = new Date(DUE.getTime() + 365 * DAY);
    expect(await runConfirmationJob(late)).toMatchObject({ dueNotified: 1, lapsed: 0 });
    expect((await assignment(t.id, s.alice.id)).isOutgoing).toBe(false);
    expect(await runConfirmationJob(new Date(late.getTime() + DAY + 1000))).toMatchObject({ lapsed: 1 });
  });

  it("confirming resets the clock, the notices and the due date", async () => {
    const s = await setup();
    const t = await confirmedTask(s, s.alice);
    await runConfirmationJob(new Date("2026-12-20T10:00:00Z"));
    expect((await assignment(t.id, s.alice.id)).confirmationRemindedAt).not.toBeNull();

    const before = Date.now();
    expect(await confirmContinuing(s.alice, t.id)).toEqual({ restored: false });
    const a = await assignment(t.id, s.alice.id);
    expect(a.lastConfirmedAt.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(a.confirmationRemindedAt).toBeNull();
    expect(a.confirmationDueNotifiedAt).toBeNull();

    // The old due date comes and goes with nothing happening: it is a year on from now.
    expect(await runConfirmationJob(new Date(DUE.getTime() + 10 * DAY))).toMatchObject({ reminded: 0, dueNotified: 0, lapsed: 0 });
    const state = await getTaskConfirmationState(s.community.id, t.id);
    expect(state?.holders[0].status).toBe("ok");
  });

  it("confirms each task on its own", async () => {
    const s = await setup();
    const first = await confirmedTask(s, s.alice, { title: "First" });
    const second = await confirmedTask(s, s.alice, { title: "Second" });

    await confirmContinuing(s.alice, first.id);
    // The first is fresh; the second is still on its old clock and runs through to a lapse.
    await runConfirmationJob(DUE);
    await runConfirmationJob(new Date(DUE.getTime() + DAY + 60_000));
    expect((await assignment(first.id, s.alice.id)).isOutgoing).toBe(false);
    expect((await assignment(second.id, s.alice.id)).isOutgoing).toBe(true);
  });

  it("uses the task's own period when it has one, and the community default otherwise", async () => {
    const s = await setup();
    const short = await confirmedTask(s, s.alice, { title: "Short", confirmationPeriodMonths: 3 });
    const standard = await confirmedTask(s, s.bob, { title: "Standard" });
    expect(addMonths(CLAIMED, 3).toISOString()).toBe("2026-04-15T10:00:00.000Z");

    // Five months in: the three-month task is past due, the twelve-month one is nowhere near.
    const result = await runConfirmationJob(new Date("2026-06-20T10:00:00Z"));
    expect(result.dueNotified).toBe(1);
    expect((await assignment(short.id, s.alice.id)).confirmationDueNotifiedAt).not.toBeNull();
    expect((await assignment(standard.id, s.bob.id)).confirmationDueNotifiedAt).toBeNull();

    // Raising the community default moves a task that has no override of its own.
    await updateCommunity(s.carol, { defaultConfirmationPeriodMonths: 24 });
    const state = await getTaskConfirmationState(s.community.id, standard.id);
    expect(state?.effectiveMonths).toBe(24);
    expect(state?.periodMonths).toBeNull();
  });

  it("clamps the end of a month (31 January plus one month is February)", () => {
    expect(addMonths(new Date("2026-01-31T10:00:00Z"), 1).toISOString()).toBe("2026-02-28T10:00:00.000Z");
  });

  it("does not ask shadows, holders stepping back, tasks that don't ask, or tasks in a closed event", async () => {
    const s = await setup();
    const asking = await confirmedTask(s, s.alice, { title: "Asking" });
    await db.insert(taskAssignment).values({ taskId: asking.id, memberId: s.bob.id, isShadow: true, lastConfirmedAt: CLAIMED });
    const stepping = await confirmedTask(s, s.bob, { title: "Stepping back" });
    await db.update(taskAssignment).set({ isOutgoing: true }).where(eq(taskAssignment.taskId, stepping.id));
    const notAsking = await confirmedTask(s, s.alice, { title: "Not asking", confirmationRequired: false });
    const [closed] = await db
      .insert(cycle)
      .values({ communityId: s.community.id, name: "Old", status: "archived", closedAt: new Date("2025-12-01T00:00:00Z") })
      .returning();
    const inClosed = await confirmedTask(s, s.alice, { title: "Closed event", cycleId: closed.id });

    await runConfirmationJob(DUE);
    await runConfirmationJob(new Date(DUE.getTime() + DAY + 60_000));

    // Only the one live holder on the asking task was touched.
    expect((await assignment(asking.id, s.alice.id)).isOutgoing).toBe(true);
    expect((await assignment(asking.id, s.bob.id)).confirmationDueNotifiedAt).toBeNull();
    expect((await assignment(stepping.id, s.bob.id)).confirmationLapsedAt).toBeNull();
    expect((await assignment(notAsking.id, s.alice.id)).confirmationDueNotifiedAt).toBeNull();
    expect((await assignment(inClosed.id, s.alice.id)).confirmationDueNotifiedAt).toBeNull();
  });
});

describe("confirmation: a lapsed holder", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  async function lapse(taskId: string) {
    await runConfirmationJob(DUE);
    await runConfirmationJob(new Date(DUE.getTime() + DAY + 60_000));
    expect((await db.select().from(taskAssignment).where(eq(taskAssignment.taskId, taskId)))[0].isOutgoing).toBe(true);
  }

  it("loses the authority the task grants, and keeps the task", async () => {
    const s = await setup();
    const grantTask = await holdGrantTask(s.alice, s.branch.id, "admin");
    await db.update(task).set({ confirmationRequired: true }).where(eq(task.id, grantTask.id));
    await db.update(taskAssignment).set({ lastConfirmedAt: CLAIMED }).where(eq(taskAssignment.taskId, grantTask.id));
    expect(await isAdminHolder(s.alice)).toBe(true);

    await lapse(grantTask.id);

    expect(await isAdminHolder(s.alice)).toBe(false);
    const a = await assignment(grantTask.id, s.alice.id);
    expect(a.isShadow).toBe(false);
    // Carol's own task is untouched.
    expect(await isAdminHolder(s.carol)).toBe(true);
  });

  it("reopens the seat: someone else can claim a full task once its holder lapsed", async () => {
    const s = await setup();
    const t = await confirmedTask(s, s.alice);
    await expect(claimTask(s.bob, t.id)).rejects.toThrow(/at capacity/);

    await lapse(t.id);

    await claimTask(s.bob, t.id);
    expect((await assignment(t.id, s.bob.id)).isOutgoing).toBe(false);
  });

  it("reopens an endorsed task for candidates with a fresh browse window", async () => {
    const s = await setup();
    const t = await confirmedTask(s, s.alice, {
      openness: "community_endorsed",
      endorsementThreshold: 1,
      browsePeriodEnd: new Date("2026-02-01T00:00:00Z"),
    });
    const at = new Date(DUE.getTime() + DAY + 60_000);
    await runConfirmationJob(DUE);
    await runConfirmationJob(at);
    const [after] = await db.select().from(task).where(eq(task.id, t.id));
    expect(after.browsePeriodEnd!.getTime()).toBe(at.getTime() + 14 * DAY);
  });

  it("is restored by confirming, if nobody has taken the seat", async () => {
    const s = await setup();
    const grantTask = await holdGrantTask(s.alice, s.branch.id, "admin");
    await db.update(task).set({ confirmationRequired: true }).where(eq(task.id, grantTask.id));
    await db.update(taskAssignment).set({ lastConfirmedAt: CLAIMED }).where(eq(taskAssignment.taskId, grantTask.id));
    await lapse(grantTask.id);
    expect(await isAdminHolder(s.alice)).toBe(false);

    expect(await confirmContinuing(s.alice, grantTask.id)).toEqual({ restored: true });

    const a = await assignment(grantTask.id, s.alice.id);
    expect(a.isOutgoing).toBe(false);
    expect(a.confirmationLapsedAt).toBeNull();
    expect(await isAdminHolder(s.alice)).toBe(true);
  });

  it("cannot be restored once somebody else has taken the seat", async () => {
    const s = await setup();
    const t = await confirmedTask(s, s.alice);
    await lapse(t.id);
    await claimTask(s.bob, t.id);

    await expect(confirmContinuing(s.alice, t.id)).rejects.toThrow(ConflictError);
    const a = await assignment(t.id, s.alice.id);
    expect(a.isOutgoing).toBe(true);
    expect(a.confirmationLapsedAt).not.toBeNull();
  });

  it("cannot un-mark itself as outgoing; confirming is the way back", async () => {
    const s = await setup();
    const t = await confirmedTask(s, s.alice);
    await lapse(t.id);
    await expect(setOutgoing(s.alice, t.id, false)).rejects.toThrow(ConflictError);
    expect((await assignment(t.id, s.alice.id)).isOutgoing).toBe(true);
  });

  it("a holder who chose to step back and confirms is not restored into anything: it only refreshes the clock", async () => {
    const s = await setup();
    const t = await confirmedTask(s, s.alice);
    await setOutgoing(s.alice, t.id, true);
    expect(await confirmContinuing(s.alice, t.id)).toEqual({ restored: false });
    expect((await assignment(t.id, s.alice.id)).isOutgoing).toBe(true);
  });

  it("only a real holder of a task that asks can confirm", async () => {
    const s = await setup();
    const t = await confirmedTask(s, s.alice);
    await expect(confirmContinuing(s.bob, t.id)).rejects.toThrow(ForbiddenError);
    const plain = await confirmedTask(s, s.alice, { confirmationRequired: false });
    await expect(confirmContinuing(s.alice, plain.id)).rejects.toThrow(ConflictError);
  });

  it("is listed as awaiting confirmation for whoever coordinates the scope", async () => {
    const s = await setup();
    const t = await confirmedTask(s, s.alice);
    await holdGrantTask(s.bob, s.branch.id, "branch_coordination");

    expect(await listAwaitingConfirmations(s.bob, [], new Date("2026-06-01T00:00:00Z"))).toEqual([]);
    const soon = await listAwaitingConfirmations(s.bob, [], new Date("2026-12-20T00:00:00Z"));
    expect(soon).toHaveLength(1);
    expect(soon[0]).toMatchObject({ id: t.id, holderName: "Alice", status: "due_soon" });
    const overdue = await listAwaitingConfirmations(s.bob, [], new Date(DUE.getTime() + 2 * DAY));
    expect(overdue[0].status).toBe("overdue");
    await lapse(t.id);
    expect((await listAwaitingConfirmations(s.bob, [], new Date(DUE.getTime() + 2 * DAY)))[0].status).toBe("lapsed");
    // Someone with no coordination reaches nothing.
    expect(await listAwaitingConfirmations(s.carol, [], new Date(DUE.getTime() + 2 * DAY))).toEqual([]);
  });
});

describe("confirmation: who may change the settings", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("is a curation act: refuses a non-curator, allows a curator of the task's branch, not of another", async () => {
    const s = await setup();
    const [other] = await db.insert(branch).values({ communityId: s.community.id, name: "Veg" }).returning();
    const t = await insertTask(s.community.id, s.branch.id, s.carol.id);

    await expect(setTaskConfirmation(s.alice, t.id, { required: true })).rejects.toThrow(ForbiddenError);

    await holdGrantTask(s.alice, other.id, "task_curation");
    await expect(setTaskConfirmation(s.alice, t.id, { required: true })).rejects.toThrow(ForbiddenError);

    await holdGrantTask(s.bob, s.branch.id, "task_curation");
    const updated = await setTaskConfirmation(s.bob, t.id, { required: true, periodMonths: 6 });
    expect(updated).toMatchObject({ confirmationRequired: true, confirmationPeriodMonths: 6 });
  });

  it("asks an admin for a task that carries a sensitive grant", async () => {
    const s = await setup();
    await holdGrantTask(s.alice, s.branch.id, "task_curation");
    const budgetTask = await insertTask(s.community.id, s.branch.id, s.carol.id);
    await db.insert(permissionGrant).values({ communityId: s.community.id, moduleKey: "budget", taskId: budgetTask.id });

    // Alice curates the branch but is not an admin.
    await expect(setTaskConfirmation(s.alice, budgetTask.id, { required: true })).rejects.toThrow(ForbiddenError);
    // Carol holds Admins.
    const updated = await setTaskConfirmation(s.carol, budgetTask.id, { required: true });
    expect(updated.confirmationRequired).toBe(true);
  });

  it("starts everyone's clock when confirmation is switched on, so a long-held task is not overdue at once", async () => {
    const s = await setup();
    const t = await insertTask(s.community.id, s.branch.id, s.carol.id, { status: "claimed" });
    await db.insert(taskAssignment).values({ taskId: t.id, memberId: s.alice.id, lastConfirmedAt: CLAIMED });

    await setTaskConfirmation(s.carol, t.id, { required: true });

    const a = await assignment(t.id, s.alice.id);
    expect(a.lastConfirmedAt.getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect(await runConfirmationJob(DUE)).toMatchObject({ dueNotified: 0, lapsed: 0 });
  });

  it("validates the period and keeps a no-op quiet", async () => {
    const s = await setup();
    const t = await insertTask(s.community.id, s.branch.id, s.carol.id);
    await expect(setTaskConfirmation(s.carol, t.id, { periodMonths: 0 })).rejects.toThrow(ConflictError);
    await expect(setTaskConfirmation(s.carol, t.id, { periodMonths: 200 })).rejects.toThrow(ConflictError);
    // Nothing changes, so not even a non-curator is refused.
    await expect(setTaskConfirmation(s.alice, t.id, { required: false })).resolves.toBeDefined();
  });

  it("keeps the community default in Settings, 12 months to begin with", async () => {
    const s = await setup();
    const [row] = await db.select().from(community).where(eq(community.id, s.community.id));
    expect(row.defaultConfirmationPeriodMonths).toBe(12);
  });
});
