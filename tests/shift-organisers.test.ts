import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { shiftOccurrence, shiftSeries, shiftSignup, task, taskAssignment } from "@/db/schema";
import { createCycle } from "@/lib/cycles";
import { loadWaitingDuties } from "@/lib/attention/duties";
import { updateCommunity } from "@/lib/settings";
import { claimTask, releaseTask } from "@/lib/tasks";
import {
  confirmShiftProposal,
  createShiftSeries,
  generateShiftOccurrences,
  isShiftCoordinator,
  listPendingShiftProposals,
  listShiftCoordinatorNeedsAction,
  listShiftsForTask,
  listUpcomingShiftOccurrences,
  markShiftSignupNoShow,
  minutesBetween,
  openCycleShiftSignups,
  setShiftSeriesScope,
  signUpForShift,
  slotFromDayAndTimes,
  updateShiftSeries,
} from "@/lib/shifts";
import { AppError, ConflictError, ForbiddenError } from "@/lib/errors";
import { createFixtures, grantShiftManagementTo, resetDatabase } from "./helpers";

// A task that organises shifts: its holder runs them, next to the shift manager.

const iso = (hours: number) => new Date(Date.now() + hours * 3600_000).toISOString();
const inTwoDays = { mode: "explicit" as const, slots: [{ startsAt: iso(48), endsAt: iso(50) }] };

// alice is the shift manager; bob holds "Set up cooking shifts".
async function setUp({ event = true }: { event?: boolean } = {}) {
  const fixtures = await createFixtures();
  const { alice, bob, branch } = fixtures;
  await updateCommunity(alice, { modulesEnabled: ["shifts"], cyclesEnabled: true });
  const cycle = event ? await createCycle(alice, { source: "blank", name: "Harvest", startDate: "2026-09-07", endDate: "2026-10-07" }) : null;
  const managerTask = await grantShiftManagementTo(alice, branch.id, cycle?.id ?? null);
  const insertTask = async (title: string, cycleId: string | null) =>
    (
      await db
        .insert(task)
        .values({
          communityId: alice.communityId,
          branchId: branch.id,
          cycleId,
          title,
          effort: "owns_a_thing",
          effortMagnitude: { hours_per_week: 1 },
          openness: "open",
          createdBy: alice.id,
        })
        .returning()
    )[0];
  const cooking = await insertTask("Set up cooking shifts", cycle?.id ?? null);
  await claimTask(bob, cooking.id);
  const add = (actor = bob, over: Partial<Parameters<typeof createShiftSeries>[1]> = {}) =>
    createShiftSeries(actor, { title: "Cook dinner", defaultCapacity: 2, sourceTaskId: cooking.id, dates: inTwoDays, ...over });
  return { ...fixtures, cycle, cooking, managerTask, insertTask, add };
}

beforeEach(resetDatabase);

describe("Adding shifts to a task", () => {
  it("puts them in the task's own event, with their dates", async () => {
    const { bob, cycle, cooking, add } = await setUp();
    const series = await add();
    expect(series).toMatchObject({ cycleId: cycle!.id, sourceTaskId: cooking.id });
    const [listed] = await listShiftsForTask(bob, cooking.id);
    expect(listed.occurrences).toHaveLength(1);
    expect(listed.signupsOpen).toBe(false);
  });

  it("refuses another event, and anyone who neither holds the task nor manages the shifts", async () => {
    const { alice, bob, cooking, add } = await setUp();
    const other = await createCycle(alice, { source: "blank", name: "Winter", confirmed: true });
    await expect(add(bob, { cycleId: other.id })).rejects.toThrow(ConflictError);
    await expect(add(bob, { cycleId: null })).rejects.toThrow(ConflictError);
    await expect(add(alice)).resolves.toBeDefined();
    await releaseTask(bob, cooking.id);
    await expect(add(bob)).rejects.toThrow(ForbiddenError);
  });

  it("adds nothing when the dates are refused", async () => {
    const { add } = await setUp();
    await expect(
      add(undefined, {
        dates: { mode: "weekly", startDate: "2026-09-08", endDate: "2026-09-08", daysOfWeek: [0], startTime: "10:00", durationMinutes: 60 },
      }),
    ).rejects.toThrow(AppError);
    expect(await db.select().from(shiftSeries)).toHaveLength(0);
  });

  it("waits for the shift manager once sign-ups are open, unless they add it themselves", async () => {
    const { alice, bob, cycle, cooking, add } = await setUp();
    await openCycleShiftSignups(alice, cycle!.id);
    const series = await add();
    expect(series.confirmedAt).toBeNull();
    expect(await listShiftsForTask(alice, cooking.id)).toEqual([]);
    expect(await listShiftsForTask(bob, cooking.id, { includeUnconfirmed: true })).toHaveLength(1);
    await expect(confirmShiftProposal(bob, series.id)).rejects.toThrow(ForbiddenError);
    await confirmShiftProposal(alice, series.id);
    expect(await listShiftsForTask(bob, cooking.id)).toHaveLength(1);
    expect((await add(alice)).confirmedAt).not.toBeNull();
  });

  it("lets a year-round task's holder put shifts forward for the year-round manager to confirm", async () => {
    const { alice, bob, add } = await setUp({ event: false });
    const series = await add();
    expect(series).toMatchObject({ cycleId: null, confirmedAt: null });
    const [occurrence] = await db.select().from(shiftOccurrence).where(eq(shiftOccurrence.seriesId, series.id));
    await expect(signUpForShift(bob, occurrence.id)).rejects.toThrow(ConflictError);
    expect((await listPendingShiftProposals(alice)).map((p) => p.series.id)).toEqual([series.id]);
    expect(await listPendingShiftProposals(bob)).toEqual([]);
    await confirmShiftProposal(alice, series.id);
    await expect(signUpForShift(bob, occurrence.id)).resolves.toBeDefined();
  });
});

describe("Running a task's shifts", () => {
  it("is the holder's for those shifts only, and passes on with the task", async () => {
    const { alice, bob, cycle, cooking, add } = await setUp();
    const mine = await add();
    const other = await createShiftSeries(alice, { title: "Gate", defaultCapacity: 1, cycleId: cycle!.id });

    await expect(generateShiftOccurrences(bob, mine.id, inTwoDays)).resolves.toHaveLength(1);
    await expect(updateShiftSeries(bob, mine.id, { title: "Cook lunch" })).resolves.toMatchObject({ title: "Cook lunch" });
    await expect(generateShiftOccurrences(bob, other.id, inTwoDays)).rejects.toThrow(ForbiddenError);
    await expect(openCycleShiftSignups(bob, cycle!.id)).rejects.toThrow(ForbiddenError);
    await expect(setShiftSeriesScope(bob, mine.id, null)).rejects.toThrow(ForbiddenError);

    await releaseTask(bob, cooking.id);
    await expect(generateShiftOccurrences(bob, mine.id, inTwoDays)).rejects.toThrow(ForbiddenError);
    await expect(generateShiftOccurrences(alice, mine.id, inTwoDays)).resolves.toHaveLength(1);
  });

  it("is not a shadow's, nor a lapsed holder's", async () => {
    const { bob, cooking, add } = await setUp();
    const series = await add();
    const held = and(eq(taskAssignment.taskId, cooking.id), eq(taskAssignment.memberId, bob.id));
    await db.update(taskAssignment).set({ isShadow: true }).where(held);
    expect(await isShiftCoordinator(bob, series)).toBe(false);
    await db.update(taskAssignment).set({ isShadow: false }).where(held);
    expect(await isShiftCoordinator(bob, series)).toBe(true);
    await db.update(taskAssignment).set({ confirmationLapsedAt: new Date() }).where(held);
    expect(await isShiftCoordinator(bob, series)).toBe(false);
  });

  it("only the shift manager chooses which task organises shifts, from the same event", async () => {
    const { alice, bob, cycle, cooking, insertTask, add } = await setUp();
    const series = await add();
    const sameEvent = await insertTask("Set up washing up", cycle!.id);
    const elsewhere = await insertTask("Year-round", null);
    await expect(updateShiftSeries(bob, series.id, { sourceTaskId: sameEvent.id })).rejects.toThrow(ForbiddenError);
    await expect(updateShiftSeries(bob, series.id, { sourceTaskId: cooking.id })).resolves.toBeDefined();
    await expect(updateShiftSeries(alice, series.id, { sourceTaskId: elsewhere.id })).rejects.toThrow(ConflictError);
    await expect(updateShiftSeries(alice, series.id, { sourceTaskId: sameEvent.id })).resolves.toMatchObject({ sourceTaskId: sameEvent.id });
    expect(await isShiftCoordinator(bob, series)).toBe(true); // the row as it was
    expect(await isShiftCoordinator(bob, { ...series, sourceTaskId: sameEvent.id })).toBe(false);
  });

  it("asks the holder to mark past shifts, and the shift manager when nobody holds the task", async () => {
    const { alice, bob, cycle, cooking, managerTask, add } = await setUp();
    const series = await add();
    await openCycleShiftSignups(alice, cycle!.id);
    const [occurrence] = await db.select().from(shiftOccurrence).where(eq(shiftOccurrence.seriesId, series.id));
    const signup = await signUpForShift(alice, occurrence.id);
    await db.update(shiftOccurrence).set({ startsAt: new Date(iso(-3)), endsAt: new Date(iso(-1)) }).where(eq(shiftOccurrence.id, occurrence.id));

    const duties = async () => {
      const rows = await db.select().from(task).where(eq(task.communityId, alice.communityId));
      const found = await loadWaitingDuties(rows);
      return [cooking.id, managerTask.id].map((id) => (found.get(id) ?? []).filter((d) => d.duty === "shift_marks").length);
    };
    expect((await listShiftCoordinatorNeedsAction(bob)).personal).toHaveLength(1);
    expect((await listShiftCoordinatorNeedsAction(alice)).personal).toHaveLength(0);
    expect(await duties()).toEqual([1, 0]);

    await releaseTask(bob, cooking.id);
    expect((await listShiftCoordinatorNeedsAction(bob)).personal).toHaveLength(0);
    expect((await listShiftCoordinatorNeedsAction(alice)).personal).toHaveLength(1);
    expect(await duties()).toEqual([0, 1]);

    await claimTask(bob, cooking.id);
    await expect(markShiftSignupNoShow(bob, signup.id)).resolves.toMatchObject({ status: "no_show" });
  });
});

it("keeps a running shift in view, with who is on it", async () => {
  const { alice, bob, cycle, cooking, add } = await setUp();
  const series = await add();
  await openCycleShiftSignups(alice, cycle!.id);
  const [occurrence] = await db.select().from(shiftOccurrence).where(eq(shiftOccurrence.seriesId, series.id));
  await db.insert(shiftSignup).values({ occurrenceId: occurrence.id, memberId: bob.id });
  await db.update(shiftOccurrence).set({ startsAt: new Date(iso(-1)) }).where(eq(shiftOccurrence.id, occurrence.id));
  expect((await listUpcomingShiftOccurrences(alice)).map((u) => u.occurrence.id)).toEqual([occurrence.id]);
  await expect(signUpForShift(alice, occurrence.id)).rejects.toThrow(ConflictError);
  expect((await listShiftsForTask(alice, cooking.id))[0].occurrences[0].names).toEqual([bob.name]);
});

it("a copied event's shifts are organised by its own copy of the task, and keep their tags and colour", async () => {
  const { alice, cooking, add } = await setUp();
  await add(undefined, { tags: ["cooking"] });
  await db.update(shiftSeries).set({ color: "teal" });
  const next = await createCycle(alice, { source: "clone_previous", name: "Next", confirmed: true });
  const [copiedTask] = await db.select().from(task).where(eq(task.clonedFromTaskId, cooking.id));
  const [copied] = await db.select().from(shiftSeries).where(eq(shiftSeries.cycleId, next.id));
  expect(copied).toMatchObject({ sourceTaskId: copiedTask.id, tags: ["cooking"], color: "teal" });
});

it("reads typed days and times on the venue's clock, past midnight too", () => {
  expect(slotFromDayAndTimes("2026-07-01", "18:00", "20:30", "Europe/Paris")).toEqual({
    startsAt: "2026-07-01T16:00:00.000Z",
    endsAt: "2026-07-01T18:30:00.000Z",
  });
  expect(slotFromDayAndTimes("2026-07-31", "22:00", "02:00", "UTC").endsAt).toBe("2026-08-01T02:00:00.000Z");
  expect([minutesBetween("18:00", "20:30"), minutesBetween("22:00", "02:00"), minutesBetween("09:00", "09:00")]).toEqual([150, 240, 1440]);
});
