import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { assembly, branch, budgetCycle, community, task } from "@/db/schema";
import { closeCycle, createCycle, getCycle, listCycles } from "@/lib/cycles";
import { claimTask, createTaskMilestone } from "@/lib/tasks";
import { createCalendarEvent, acceptCalendarEventInvite } from "@/lib/calendar-events";
import { createProfileQuestion, answerProfileQuestion } from "@/lib/profile-questions";
import { createAssembly } from "@/lib/assemblies";
import { createPoll, submitAvailability, confirmSlot } from "@/lib/scheduling-polls";
import { createEventProposal, confirmEventProposalSlot, declineEventProposal, publishEventSchedule } from "@/lib/event-scheduling";
import { getBudgetCycleForCycle } from "@/lib/budget";
import { createShiftSeries, generateShiftOccurrences, openCycleShiftSignups, signUpForShift } from "@/lib/shifts";
import { updateCommunity } from "@/lib/settings";
import { branchLayerKey, eventLayerKey, getCalendarView, LAYER_GROUPS, communityLayerKey, type LayerOverrides } from "@/lib/calendar";
import { createFixtures, grantPermission, grantShiftManagementTo, resetDatabase } from "./helpers";

async function updateBudgetCycleDeadline(budgetCycleId: string, deadline: Date | null) {
  await db.update(budgetCycle).set({ proposalDeadline: deadline }).where(eq(budgetCycle.id, budgetCycleId));
}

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
      title: "Order the seedlings",
      effort: "one_off",
      effortMagnitude: { duration: "few_hours" },
      createdBy,
      ...overrides,
    })
    .returning();
  return row;
}

function slot(hoursFromNow: number) {
  return new Date(Date.now() + hoursFromNow * 60 * 60 * 1000).toISOString();
}

// Most of these tests are about what each source contributes, not about which
// events are in view, so by default every event is. The layer tests below pass
// `inView` themselves.
async function viewAll(actor: Parameters<typeof getCalendarView>[0], overrides?: LayerOverrides) {
  const inView = (await listCycles(actor)).map((c) => c.id);
  return getCalendarView(actor, { inView, overrides });
}

describe("getCalendarView", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("is empty for a fresh community with no dated state", async () => {
    const { alice } = await createFixtures();
    const view = await viewAll(alice);
    expect(view).toMatchObject({ inView: [], entries: [], timeZone: "UTC" });
  });

  it("includes an event in view's resolved phase boundaries", async () => {
    const { alice, community: testCommunity } = await createFixtures();
    await enableCycles(testCommunity.id);
    const cyc = await createCycle(alice, {
      source: "blank",
      name: "Season",
      phases: [{ name: "Build", order: 0, startDate: "2027-02-01", endDate: "2027-03-01" }],
    });

    const view = await viewAll(alice);
    expect(view.inView).toEqual([{ id: cyc.id, name: "Season" }]);
    expect(view.entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ date: "2027-02-01", kind: "phase_start", label: "Build starts" }),
        expect.objectContaining({ date: "2027-03-01", kind: "phase_end", label: "Build ends" }),
      ]),
    );
  });

  it("includes a confirmed milestone on a held task, not a pending one on someone else's", async () => {
    const { alice, bob, branch: testBranch, community: testCommunity } = await createFixtures();
    await enableCycles(testCommunity.id);
    const cyc = await createCycle(alice, {
      source: "blank",
      name: "Season",
      startDate: "2027-01-01",
      endDate: "2027-12-31",
    });
    const t = await insertTask(testCommunity.id, testBranch.id, alice.id, { cycleId: cyc.id });
    await claimTask(alice, t.id);
    const m = await createTaskMilestone(alice, t.id, {
      label: "Order arrives",
      date: { type: "relative", date: "2027-01-11", parent: "cycle" },
    });

    const view = await viewAll(alice);
    expect(view.entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ date: m.resolvedDate, kind: "milestone", label: `Order arrives — ${t.title}` }),
      ]),
    );
    expect(await viewAll(bob)).toMatchObject({ inView: view.inView, entries: [] });
  });

  describe("entry scope — which event and phase a day is written in terms of", () => {
    it("gives a phase boundary its own phase, and a plain entry no event", async () => {
      const { alice, community: testCommunity } = await createFixtures();
      await enableCycles(testCommunity.id);
      const cyc = await createCycle(alice, {
        source: "blank",
        name: "Season",
        phases: [{ name: "Build", order: 0, startDate: "2027-02-01", endDate: "2027-02-05" }],
      });
      const [build] = (await getCycle(alice, cyc.id)).phases;
      await createCalendarEvent(alice, {
        title: "Community lunch",
        date: { type: "absolute", date: "2027-05-01" },
        shareTarget: "community",
      });

      const view = await viewAll(alice);
      expect(view.entries.find((e) => e.kind === "phase_start")?.scope).toEqual({ cycleId: cyc.id, phaseId: build.id });
      expect(view.entries.find((e) => e.kind === "phase_end")?.scope).toEqual({ cycleId: cyc.id, phaseId: build.id });
      // A calendar entry that belongs to no event says so, so it reads as a plain date.
      expect(view.entries.find((e) => e.label === "Community lunch")?.scope).toEqual({ cycleId: null });
    });

    it("gives a milestone its task's event and phase, and an event-less task's none", async () => {
      const { alice, branch: testBranch, community: testCommunity } = await createFixtures();
      await enableCycles(testCommunity.id);
      const cyc = await createCycle(alice, {
        source: "blank",
        name: "Season",
        startDate: "2027-01-01",
        endDate: "2027-01-05",
        phases: [{ name: "Build", order: 0, startDate: "2027-01-01", endDate: "2027-01-03" }],
      });
      const [build] = (await getCycle(alice, cyc.id)).phases;
      const inEvent = await insertTask(testCommunity.id, testBranch.id, alice.id, {
        title: "Paint the stage",
        cycleId: cyc.id,
        phaseId: build.id,
      });
      const standing = await insertTask(testCommunity.id, testBranch.id, alice.id, { title: "Renew the lease" });
      await claimTask(alice, inEvent.id);
      await claimTask(alice, standing.id);
      await createTaskMilestone(alice, inEvent.id, { label: "Paint dry", date: { type: "absolute", date: "2027-01-02" } });
      await createTaskMilestone(alice, standing.id, { label: "Sign", date: { type: "absolute", date: "2027-03-02" } });

      const entries = (await viewAll(alice)).entries.filter((e) => e.kind === "milestone");
      expect(entries.find((e) => e.label.startsWith("Paint dry"))?.scope).toEqual({ cycleId: cyc.id, phaseId: build.id });
      expect(entries.find((e) => e.label.startsWith("Sign"))?.scope).toEqual({ cycleId: null, phaseId: null });
    });

    it("gives a shift its series' event", async () => {
      const { alice, branch: testBranch, community: testCommunity } = await createFixtures();
      await enableCycles(testCommunity.id);
      await updateCommunity(alice, { modulesEnabled: ["shifts"] });
      const cyc = await createCycle(alice, { source: "blank", name: "Season", startDate: "2027-06-01", endDate: "2027-06-04" });
      await grantShiftManagementTo(alice, testBranch.id, cyc.id);
      const series = await createShiftSeries(alice, { title: "Dish duty", defaultCapacity: 2, cycleId: cyc.id });
      const [occurrence] = await generateShiftOccurrences(alice, series.id, {
        mode: "explicit",
        slots: [{ startsAt: slot(24), endsAt: slot(25) }],
      });
      await openCycleShiftSignups(alice, cyc.id);
      await signUpForShift(alice, occurrence.id);

      const entry = (await viewAll(alice)).entries.find((e) => e.kind === "shift_occurrence");
      expect(entry?.scope).toEqual({ cycleId: cyc.id });
    });
  });

  it("includes an event once accepted, distinct from a merely-invited one", async () => {
    const { alice, bob } = await createFixtures();
    const event = await createCalendarEvent(alice, {
      title: "Site walkthrough",
      date: { type: "absolute", date: "2027-05-01" },
      shareTarget: "community",
    });
    await acceptCalendarEventInvite(bob, event.id);

    const view = await viewAll(bob);
    expect(view.entries).toContainEqual(
      expect.objectContaining({ date: "2027-05-01", kind: "calendar_event", label: "Site walkthrough" }),
    );
  });

  it("includes the next input-round cutoff", async () => {
    const { alice, community: testCommunity } = await createFixtures();
    const cutoff = new Date("2027-06-01T00:00:00Z");
    await db.update(community).set({ nextInputRoundCutoffAt: cutoff }).where(eq(community.id, testCommunity.id));

    const view = await viewAll(alice);
    expect(view.entries).toContainEqual(
      expect.objectContaining({ date: "2027-06-01", kind: "input_round_cutoff" }),
    );
  });

  it("includes an open Assembly's three windows, excludes a closed one", async () => {
    const { alice } = await createFixtures();
    await createAssembly(alice, {
      title: "Open decision",
      agendaMinutes: 60,
      noticeMinutes: 60,
      votingMinutes: 60,
    });
    const closed = await createAssembly(alice, {
      title: "Old decision",
      agendaMinutes: 0,
      noticeMinutes: 0,
      votingMinutes: 1,
    });
    await db
      .update(assembly)
      .set({
        agendaEndsAt: new Date(Date.now() - 3 * 86400000),
        noticeEndsAt: new Date(Date.now() - 2 * 86400000),
        votingEndsAt: new Date(Date.now() - 86400000),
      })
      .where(eq(assembly.id, closed.id));

    const view = await viewAll(alice);
    const labels = view.entries.filter((e) => e.kind.startsWith("assembly_")).map((e) => e.label);
    expect(labels.some((l) => l.startsWith("Open decision"))).toBe(true);
    expect(labels.some((l) => l.startsWith("Old decision"))).toBe(false);
  });

  it("includes only a resolved scheduling poll's confirmed slot, not an open one", async () => {
    const { alice, branch: testBranch } = await createFixtures();
    const resolved = await createPoll(alice, {
      branchId: testBranch.id,
      title: "Resolved call",
      resolutionMode: "max_attendance",
      minAttendance: 1,
      rangeStart: "2027-01-01",
      rangeEnd: "2027-01-02",
    });
    const s1 = slot(24);
    await submitAvailability(alice, resolved.id, { slots: [s1] });
    await confirmSlot(alice, resolved.id, { slot: s1 });

    await createPoll(alice, {
      branchId: testBranch.id,
      title: "Still open",
      resolutionMode: "max_attendance",
      minAttendance: 1,
      rangeStart: "2027-01-01",
      rangeEnd: "2027-01-02",
    });

    const view = await viewAll(alice);
    const pollEntries = view.entries.filter((e) => e.kind === "poll_confirmed");
    expect(pollEntries).toHaveLength(1);
    expect(pollEntries[0].label).toBe("Resolved call");
    expect(pollEntries[0].date).toBe(s1.slice(0, 10));
  });

  it("includes only a confirmed and published event-scheduling proposal", async () => {
    const { alice, bob, branch: testBranch } = await createFixtures();
    await updateCommunity(alice, { modulesEnabled: ["event_scheduling"] });
    const [ownerTask] = await db
      .insert(task)
      .values({
        communityId: alice.communityId,
        branchId: testBranch.id,
        title: "Scheduling owner",
        effort: "owns_a_thing",
        effortMagnitude: { hours_per_week: 2 },
        createdBy: alice.id,
      })
      .returning();
    await claimTask(alice, ownerTask.id);
    await grantPermission(alice.communityId, "event_scheduling_owner", ownerTask.id);

    const confirmed = await createEventProposal(bob, {
      host: "Bob",
      title: "Fire circle",
      durationMinutes: 60,
      preferredSlots: [{ startsAt: slot(24), endsAt: slot(25) }],
    });
    await confirmEventProposalSlot(alice, confirmed.id, { startsAt: slot(24), endsAt: slot(25) });
    const declined = await createEventProposal(bob, {
      host: "Bob",
      title: "Declined session",
      durationMinutes: 60,
      preferredSlots: [{ startsAt: slot(48), endsAt: slot(49) }],
    });
    await declineEventProposal(alice, declined.id);
    await publishEventSchedule(alice);

    const view = await viewAll(alice);
    const eventEntries = view.entries.filter((e) => e.kind === "event_confirmed");
    expect(eventEntries.map((e) => e.label)).toEqual(["Fire circle"]);
  });

  // Instants land on the viewer's day, plain dates don't move.
  describe("time zone", () => {
    async function setUpLateEvening() {
      const { alice, bob, branch: testBranch } = await createFixtures();
      await updateCommunity(alice, { modulesEnabled: ["event_scheduling"] });
      const [ownerTask] = await db
        .insert(task)
        .values({
          communityId: alice.communityId,
          branchId: testBranch.id,
          title: "Scheduling owner",
          effort: "owns_a_thing",
          effortMagnitude: { hours_per_week: 2 },
          createdBy: alice.id,
        })
        .returning();
      await claimTask(alice, ownerTask.id);
      await grantPermission(alice.communityId, "event_scheduling_owner", ownerTask.id);

      // 23:30 UTC on the 10th: still the 10th in London-or-west, already
      // the 11th in Tokyo.
      const late = { startsAt: "2030-06-10T23:30:00.000Z", endsAt: "2030-06-11T00:30:00.000Z" };
      const proposal = await createEventProposal(bob, {
        host: "Bob",
        title: "Late session",
        durationMinutes: 60,
        preferredSlots: [late],
      });
      await confirmEventProposalSlot(alice, proposal.id, late);
      await publishEventSchedule(alice);
      await createCalendarEvent(alice, {
        title: "All-day thing",
        date: { type: "absolute", date: "2030-06-10" },
        shareTarget: "personal",
      });
      return alice;
    }

    const sessionDay = async (actor: Parameters<typeof getCalendarView>[0]) =>
      (await viewAll(actor)).entries.find((e) => e.kind === "event_confirmed")?.date;
    const allDayDate = async (actor: Parameters<typeof getCalendarView>[0]) =>
      (await viewAll(actor)).entries.find((e) => e.label === "All-day thing")?.date;

    it("reads in UTC when neither the member nor the community has a zone", async () => {
      const alice = await setUpLateEvening();
      expect(await sessionDay(alice)).toBe("2030-06-10");
    });

    // The programme is the venue's: it sits on the day it falls on there,
    // whatever zone the viewer is in.
    it("puts a programme session on the venue's day, not the viewer's", async () => {
      const alice = await setUpLateEvening();
      await updateCommunity(alice, { timeZone: "Asia/Tokyo" });
      // 23:30 UTC on the 10th is already the 11th in Tokyo.
      expect(await sessionDay(alice)).toBe("2030-06-11");
      expect(await sessionDay({ ...alice, timeZone: "Pacific/Honolulu" })).toBe("2030-06-11");
    });

    // The note only appears when the venue is on a different clock from the
    // viewer, and says what time it is there.
    it("notes the venue's time only when it is a different zone from the viewer's", async () => {
      const alice = await setUpLateEvening();
      await updateCommunity(alice, { timeZone: "Asia/Tokyo" });
      const entry = async (actor: Parameters<typeof getCalendarView>[0]) =>
        (await viewAll(actor)).entries.find((e) => e.kind === "event_confirmed");

      // Alice inherits the venue's zone: nothing to explain.
      expect((await entry(alice))?.note).toBeUndefined();
      // Someone in Honolulu is told what time it is at the venue.
      expect((await entry({ ...alice, timeZone: "Pacific/Honolulu" }))?.note).toBe("08:30 Asia/Tokyo, venue time");
    });

    it("leaves a plain date alone whatever the viewer's zone", async () => {
      const alice = await setUpLateEvening();
      expect(await allDayDate({ ...alice, timeZone: "Asia/Tokyo" })).toBe("2030-06-10");
    });

    it("places a deadline on the viewer's own day", async () => {
      const { alice } = await createFixtures();
      await updateCommunity(alice, { modulesEnabled: ["budget"], cyclesEnabled: true });
      const event = await createCycle(alice, { source: "blank", name: "Season" });
      const budget = (await getBudgetCycleForCycle(alice, event.id))!;
      await updateBudgetCycleDeadline(budget.id, new Date("2030-06-10T23:30:00.000Z"));

      const deadlineDay = async (actor: Parameters<typeof getCalendarView>[0]) =>
        (await viewAll(actor)).entries.find((e) => e.kind === "budget_deadline")?.date;
      expect(await deadlineDay(alice)).toBe("2030-06-10");
      expect(await deadlineDay({ ...alice, timeZone: "Asia/Tokyo" })).toBe("2030-06-11");
      expect(await deadlineDay({ ...alice, timeZone: "Pacific/Honolulu" })).toBe("2030-06-10");
    });

    it("puts a shift on the venue's day, not the viewer's", async () => {
      const { alice, branch: testBranch } = await createFixtures();
      await updateCommunity(alice, { modulesEnabled: ["shifts"], timeZone: "Asia/Tokyo" });
      await grantShiftManagementTo(alice, testBranch.id);
      const series = await createShiftSeries(alice, { title: "Dish duty", defaultCapacity: 2 });
      // 23:30 UTC on the 10th is 08:30 on the 11th in Tokyo.
      const [occurrence] = await generateShiftOccurrences(alice, series.id, {
        mode: "explicit",
        slots: [{ startsAt: "2030-06-10T23:30:00.000Z", endsAt: "2030-06-11T00:30:00.000Z" }],
      });
      await signUpForShift(alice, occurrence.id);

      const shiftDay = async (actor: Parameters<typeof getCalendarView>[0]) =>
        (await viewAll(actor)).entries.find((e) => e.kind === "shift_occurrence")?.date;
      expect(await shiftDay(alice)).toBe("2030-06-11");
      expect(await shiftDay({ ...alice, timeZone: "Pacific/Honolulu" })).toBe("2030-06-11");

      const note = async (actor: Parameters<typeof getCalendarView>[0]) =>
        (await viewAll(actor)).entries.find((e) => e.kind === "shift_occurrence")?.note;
      expect(await note(alice)).toBeUndefined();
      expect(await note({ ...alice, timeZone: "Pacific/Honolulu" })).toBe("08:30 Asia/Tokyo, venue time");
    });

    it("reports the zone it read in and the day that makes today", async () => {
      const alice = await setUpLateEvening();
      const view = await viewAll({ ...alice, timeZone: "Pacific/Kiritimati" });
      expect(view.timeZone).toBe("Pacific/Kiritimati");
      expect(view.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });
  });

  it("surfaces the actor's own opted-in birthday as its next yearly occurrence", async () => {
    const { alice } = await createFixtures();
    const q = await createProfileQuestion(alice, { label: "Birthday", responseType: "date", scope: "once_ever" });
    // A birthday already passed this year — should roll to next year.
    const pastMonthDay = new Date(Date.now() - 400 * 86400000).toISOString().slice(5, 10);
    await answerProfileQuestion(alice, q.id, { status: "answered", value: `1990-${pastMonthDay}` });

    const view = await viewAll(alice);
    const birthday = view.entries.find((e) => e.kind === "birthday");
    expect(birthday).toBeDefined();
    expect(birthday!.date.slice(5, 10)).toBe(pastMonthDay);
    expect(birthday!.date >= new Date().toISOString().slice(0, 10)).toBe(true);
  });

  it("includes the actor's own upcoming signed-up shift occurrence, not a past one or someone else's", async () => {
    const { alice, bob, branch: testBranch } = await createFixtures();
    await updateCommunity(alice, { modulesEnabled: ["shifts"] });
    await grantShiftManagementTo(alice, testBranch.id);
    const series = await createShiftSeries(alice, { title: "Dish duty", defaultCapacity: 2 });
    const [occurrence] = await generateShiftOccurrences(alice, series.id, {
      mode: "explicit",
      slots: [{ startsAt: slot(24), endsAt: slot(25) }],
    });
    await signUpForShift(alice, occurrence.id);

    const view = await viewAll(alice);
    expect(view.entries).toContainEqual(
      expect.objectContaining({ date: slot(24).slice(0, 10), kind: "shift_occurrence", label: "Dish duty shift" }),
    );

    // Bob never signed up — nothing shows for him.
    const bobView = await viewAll(bob);
    expect(bobView.entries.filter((e) => e.kind === "shift_occurrence")).toEqual([]);
  });

  it("includes an event budget's proposal deadline while it is open, and not once it is done", async () => {
    const { alice } = await createFixtures();
    await updateCommunity(alice, { modulesEnabled: ["budget"], cyclesEnabled: true });
    const event = await createCycle(alice, { source: "blank", name: "Season" });
    const budget = (await getBudgetCycleForCycle(alice, event.id))!;
    await updateBudgetCycleDeadline(budget.id, new Date(slot(48)));

    const view = await viewAll(alice);
    expect(view.entries).toContainEqual(
      expect.objectContaining({
        date: slot(48).slice(0, 10),
        kind: "budget_deadline",
        label: "Season Budget — proposal deadline",
      }),
    );

    await db.update(budgetCycle).set({ status: "confirmed" }).where(eq(budgetCycle.id, budget.id));
    expect((await viewAll(alice)).entries.some((e) => e.kind === "budget_deadline")).toBe(false);
  });

  it("shows one deadline per budget that has one, each linking to its own page", async () => {
    const { alice } = await createFixtures();
    await updateCommunity(alice, { modulesEnabled: ["budget"], cyclesEnabled: true });
    const a = await createCycle(alice, { source: "blank", name: "Reunion" });
    // Harvest's budget is left without a deadline, as one made with an event is.
    await createCycle(alice, { source: "blank", name: "Harvest", confirmed: true });
    const budgetA = (await getBudgetCycleForCycle(alice, a.id))!;
    await updateBudgetCycleDeadline(budgetA.id, new Date(slot(48)));

    const entries = (await viewAll(alice)).entries.filter((e) => e.kind === "budget_deadline");
    expect(entries.map((e) => [e.label, e.href])).toEqual([["Reunion Budget — proposal deadline", `/${a.id}/budget`]]);
    expect(entries.some((e) => e.label.startsWith("Harvest"))).toBe(false);
  });

  it("sorts every entry by date ascending regardless of source order", async () => {
    const { alice } = await createFixtures();
    await createCalendarEvent(alice, {
      title: "Later",
      date: { type: "absolute", date: "2027-08-01" },
      shareTarget: "personal",
    });
    await createCalendarEvent(alice, {
      title: "Earlier",
      date: { type: "absolute", date: "2027-01-01" },
      shareTarget: "personal",
    });

    const view = await viewAll(alice);
    const dates = view.entries.map((e) => e.date);
    expect(dates).toEqual([...dates].sort());
  });
});

// docs/plans/archive/calendar-layers-plan.md — what the calendar shows is chosen by
// layers: the view scope sets the defaults, the member's own choices sit on top.
describe("getCalendarView layers", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  async function setup() {
    const fixtures = await createFixtures();
    const { alice, branch: build, community: testCommunity } = fixtures;
    await enableCycles(testCommunity.id);
    const [kitchen] = await db.insert(branch).values({ communityId: testCommunity.id, name: "Kitchen" }).returning();
    const mk = (name: string, confirmed: boolean) =>
      createCycle(alice, {
        source: "blank",
        name,
        confirmed,
        startDate: "2027-01-01",
        endDate: "2027-12-31",
        phases: [{ name: `${name} build`, order: 0, startDate: "2027-02-01", endDate: "2027-02-05" }],
      });
    const a = await mk("Alpha", false);
    const b = await mk("Beta", true);
    const old = await mk("Old", true);
    await closeCycle(alice, old.id, { overrideBudgetWarning: true });

    // In Alpha: one thing for the build branch, one for the event as a whole.
    await createCalendarEvent(alice, {
      title: "Alpha build day",
      cycleId: a.id,
      date: { type: "absolute", date: "2027-03-01" },
      shareTarget: "branch",
      sharedBranchId: build.id,
    });
    await createCalendarEvent(alice, {
      title: "Alpha picnic",
      cycleId: a.id,
      date: { type: "absolute", date: "2027-03-02" },
      shareTarget: "personal",
    });
    // In Beta: a milestone on a task held in the kitchen branch.
    const kitchenTask = await insertTask(testCommunity.id, kitchen.id, alice.id, { title: "Stock the pantry", cycleId: b.id });
    await claimTask(alice, kitchenTask.id);
    await createTaskMilestone(alice, kitchenTask.id, { label: "Pantry full", date: { type: "absolute", date: "2027-03-03" } });
    // Not in an event: the member's own, and the community's.
    await createCalendarEvent(alice, {
      title: "My own errand",
      date: { type: "absolute", date: "2027-03-04" },
      shareTarget: "personal",
    });
    await createAssembly(alice, { title: "Open decision", agendaMinutes: 60, noticeMinutes: 60, votingMinutes: 60 });
    return { ...fixtures, a, b, old, build, kitchen };
  }

  const labels = (view: Awaited<ReturnType<typeof getCalendarView>>) => view.entries.map((e) => e.label);
  const ov = (on: string[] = [], off: string[] = []): LayerOverrides => ({ on: new Set(on), off: new Set(off) });

  it("shows the event in view and the community layer by default, and no other event", async () => {
    const { alice, a } = await setup();
    const view = await getCalendarView(alice, { inView: [a.id] });
    const l = labels(view);
    expect(l).toEqual(expect.arrayContaining(["Alpha build starts", "Alpha build day", "Alpha picnic", "My own errand"]));
    expect(l.some((x) => x.startsWith("Open decision"))).toBe(true);
    expect(l).not.toContain("Beta build starts");
    expect(l).not.toContain("Old build starts");
    expect(l.some((x) => x.startsWith("Pantry full"))).toBe(false);
    expect(view.inView).toEqual([{ id: a.id, name: "Alpha" }]);
  });

  it("takes the events in view from the member's own view scope when none are given", async () => {
    const { alice, b } = await setup();
    const view = await getCalendarView({ ...alice, lastViewedCycleId: b.id });
    expect(view.inView).toEqual([{ id: b.id, name: "Beta" }]);
    expect(labels(view)).toContain("Beta build starts");
    expect(labels(view)).not.toContain("Alpha build starts");
    // Nothing is in view while no event has been declared as coming to.
    expect((await getCalendarView(alice)).inView).toEqual([]);
  });

  it("adds another event when its layer is switched on, with its own branch layers", async () => {
    const { alice, a, b, kitchen } = await setup();
    const view = await getCalendarView(alice, { inView: [a.id], overrides: ov([eventLayerKey(b.id)]) });
    expect(labels(view)).toEqual(expect.arrayContaining(["Beta build starts", "Pantry full — Stock the pantry"]));
    expect(view.entries.find((e) => e.label.startsWith("Pantry full"))?.layer).toEqual({ eventId: b.id, branchId: kitchen.id });
    // Only that one branch of Beta, with the rest of Beta off.
    const onlyKitchen = await getCalendarView(alice, { inView: [a.id], overrides: ov([branchLayerKey(b.id, kitchen.id)]) });
    expect(labels(onlyKitchen)).toContain("Pantry full — Stock the pantry");
    expect(labels(onlyKitchen)).not.toContain("Beta build starts");
  });

  it("hides one branch of an event without hiding the rest of it", async () => {
    const { alice, a, build } = await setup();
    const view = await getCalendarView(alice, { inView: [a.id], overrides: ov([], [branchLayerKey(a.id, build.id)]) });
    expect(labels(view)).not.toContain("Alpha build day");
    expect(labels(view)).toEqual(expect.arrayContaining(["Alpha picnic", "Alpha build starts"]));
  });

  it("only lists a branch under an event when something dated sits there", async () => {
    const { alice, a, b, build, kitchen } = await setup();
    const { layers } = await getCalendarView(alice, { inView: [a.id] });
    expect(layers.tree.nodes[branchLayerKey(a.id, build.id)]).toBeDefined();
    expect(layers.tree.nodes[branchLayerKey(a.id, kitchen.id)]).toBeUndefined();
    expect(layers.tree.nodes[branchLayerKey(b.id, kitchen.id)]).toBeDefined();
  });

  it("lets parts of the community layer be switched off on their own", async () => {
    const { alice, a } = await setup();
    const view = await getCalendarView(alice, { inView: [a.id], overrides: ov([], [communityLayerKey("assemblies")]) });
    expect(labels(view).some((x) => x.startsWith("Open decision"))).toBe(false);
    expect(labels(view)).toContain("My own errand");
    const noYours = await getCalendarView(alice, { inView: [a.id], overrides: ov([], [communityLayerKey("yours")]) });
    expect(labels(noYours)).not.toContain("My own errand");
    expect(labels(noYours).some((x) => x.startsWith("Open decision"))).toBe(true);
  });

  it("brings closed events along with the other events, until they are set on their own", async () => {
    const { alice, a } = await setup();
    const withOthers = await getCalendarView(alice, { inView: [a.id], overrides: ov([LAYER_GROUPS.others]) });
    expect(labels(withOthers)).toEqual(expect.arrayContaining(["Beta build starts", "Old build starts"]));
    const closedOff = await getCalendarView(alice, {
      inView: [a.id],
      overrides: ov([LAYER_GROUPS.others], [LAYER_GROUPS.closed]),
    });
    expect(labels(closedOff)).toContain("Beta build starts");
    expect(labels(closedOff)).not.toContain("Old build starts");
  });

  it("shows a closed event that is the selected one", async () => {
    const { alice, old } = await setup();
    const view = await getCalendarView(alice, { inView: [old.id] });
    expect(labels(view)).toContain("Old build starts");
  });

  it("never shows another member's personal entries, whatever layers are on", async () => {
    const { alice, bob, a } = await setup();
    await createCalendarEvent(bob, {
      title: "Bob's secret",
      cycleId: a.id,
      date: { type: "absolute", date: "2027-03-05" },
      shareTarget: "personal",
    });
    const view = await getCalendarView(alice, {
      inView: [a.id],
      overrides: ov([LAYER_GROUPS.others, LAYER_GROUPS.closed]),
    });
    expect(labels(view)).not.toContain("Bob's secret");
  });

  it("ignores a layer choice for an event that doesn't exist", async () => {
    const { alice, a } = await setup();
    const view = await getCalendarView(alice, { inView: [a.id], overrides: ov(["e:not-a-real-event"]) });
    expect(view.layers.overrides.on.size).toBe(0);
    expect(labels(view)).toContain("Alpha build starts");
  });
});
