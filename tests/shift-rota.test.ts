import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import { shiftOccurrence, shiftSignup } from "@/db/schema";
import { PALETTE_KEYS } from "@/lib/palette";
import { updateCommunity } from "@/lib/settings";
import { createCycle } from "@/lib/cycles";
import {
  archiveShiftSeries,
  createShiftSeries,
  listRosterSeries,
  listShiftStarts,
  listShiftsStartingBetween,
  listSignupPeopleForOccurrences,
  openCycleShiftSignups,
  updateShiftSeries,
  updateShiftSeriesInput,
} from "@/lib/shifts";
import { assignSeriesColors, freePlaces, rotaDays, rotaStartIndex } from "@/lib/shifts/rota-days";
import { ForbiddenError } from "@/lib/errors";
import { createFixtures, grantShiftManagementTo, resetDatabase } from "./helpers";

describe("rotaDays", () => {
  it("keeps short gaps as empty days and skips long ones", () => {
    expect(rotaDays(["2027-06-04", "2027-06-05", "2027-06-04", "2027-06-08"])).toEqual([
      "2027-06-04", "2027-06-05", "2027-06-06", "2027-06-07", "2027-06-08",
    ]);
    expect(rotaDays(["2027-06-01", "2027-06-05"])).toEqual(["2027-06-01", "2027-06-05"]);
    // A weekly standing shift is one column per date, across a month's end.
    expect(rotaDays(["2027-07-06", "2027-06-29", "2027-07-13"])).toEqual(["2027-06-29", "2027-07-06", "2027-07-13"]);
    expect(rotaDays([])).toEqual([]);
  });
});

describe("rotaStartIndex", () => {
  const days = ["2027-06-04", "2027-06-05", "2027-06-12"];
  it.each([
    ["2027-01-01", 0],
    ["2027-06-05", 1],
    ["2027-06-07", 2],
    ["2028-01-01", 2],
  ])("%s opens at %i", (day, index) => {
    expect(rotaStartIndex(days, day)).toBe(index);
  });
  it("is 0 with no days", () => expect(rotaStartIndex([], "2027-01-01")).toBe(0));
});

describe("freePlaces", () => {
  it("counts only shifts still to come, and says nothing once all have started", () => {
    expect(freePlaces([{ started: true, capacity: 5, signups: 0 }, { started: false, capacity: 3, signups: 1 }])).toBe(2);
    expect(freePlaces([{ started: false, capacity: 2, signups: 3 }])).toBe(0);
    expect(freePlaces([{ started: true, capacity: 5, signups: 0 }])).toBeNull();
    expect(freePlaces([])).toBeNull();
  });
});

describe("assignSeriesColors", () => {
  it("gives distinct colours, avoids the chosen ones, and lets several series share a chosen one", () => {
    const colors = assignSeriesColors([
      { id: "a", color: null },
      { id: "b", color: PALETTE_KEYS[0] },
      { id: "c", color: PALETTE_KEYS[0] },
      { id: "d", color: null },
      { id: "e", color: "no-longer-a-colour" },
    ]);
    expect(colors.get("b")).toBe(PALETTE_KEYS[0]);
    expect(colors.get("c")).toBe(PALETTE_KEYS[0]);
    const automatic = [colors.get("a"), colors.get("d"), colors.get("e")];
    expect(new Set(automatic).size).toBe(3);
    expect(automatic).not.toContain(PALETTE_KEYS[0]);
  });
  it("choosing a colour for one series leaves the others alone", () => {
    const series = Array.from({ length: 5 }, (_, i) => ({ id: String(i), color: null as string | null }));
    const before = assignSeriesColors(series);
    series[1].color = PALETTE_KEYS[7];
    const after = assignSeriesColors(series);
    for (const id of ["0", "2", "3", "4"]) expect(after.get(id)).toBe(before.get(id));
  });
  it("doesn't recolour the series there already when one is added, and copes with more series than colours", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ id: String(i), color: null }));
    const before = assignSeriesColors(many.slice(0, 4));
    const after = assignSeriesColors(many);
    for (const [id, color] of before) expect(after.get(id)).toBe(color);
    expect(after.size).toBe(12);
    expect(assignSeriesColors([...PALETTE_KEYS.map((k) => ({ id: k, color: k })), { id: "x", color: null }]).get("x")).toBeDefined();
  });
});

describe("the rota's shifts", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  async function setUp() {
    const f = await createFixtures();
    await updateCommunity(f.alice, { modulesEnabled: ["shifts"], cyclesEnabled: true });
    const event = await createCycle(f.alice, { source: "blank", name: "Harvest" });
    await grantShiftManagementTo(f.alice, f.branch.id, event.id);
    await grantShiftManagementTo(f.alice, f.branch.id);
    return { ...f, event };
  }
  const hours = (n: number) => new Date(Date.now() + n * 3600_000);
  const addShift = async (seriesId: string, from: number) =>
    (await db.insert(shiftOccurrence).values({ seriesId, startsAt: hours(from), endsAt: hours(from + 2) }).returning())[0];

  it("keeps started and full shifts, says who is on them, and stays inside the days asked for", async () => {
    const { alice, bob, event } = await setUp();
    const gate = await createShiftSeries(alice, { title: "Gate", defaultCapacity: 1, cycleId: event.id });
    const running = await addShift(gate.id, -1);
    const later = await addShift(gate.id, 5);
    await addShift(gate.id, 100);
    await db.insert(shiftSignup).values({ occurrenceId: running.id, memberId: bob.id });

    expect(await listShiftStarts([gate.id])).toHaveLength(3);
    const shifts = await listShiftsStartingBetween([gate.id], hours(-3), hours(24));
    expect(shifts.map((s) => s.id)).toEqual([running.id, later.id]);
    const people = await listSignupPeopleForOccurrences(alice, shifts.map((s) => s.id));
    expect(people.get(running.id)).toEqual([{ id: bob.id, name: "Bob", avatarColor: null, avatarEmoji: null }]);
    expect(await listShiftsStartingBetween([], hours(-3), hours(24))).toEqual([]);
  });

  it("lists a scope's own series only: no proposals, no archived ones, no other scope or community", async () => {
    const { alice, bob, event } = await setUp();
    const gate = await createShiftSeries(alice, { title: "Gate", defaultCapacity: 1, cycleId: event.id });
    const old = await createShiftSeries(alice, { title: "Old", defaultCapacity: 1, cycleId: event.id });
    await archiveShiftSeries(alice, old.id);
    const standing = await createShiftSeries(alice, { title: "Tidy", defaultCapacity: 1 });
    await openCycleShiftSignups(alice, event.id);
    await createShiftSeries(bob, { title: "Proposal", defaultCapacity: 1, cycleId: event.id });

    expect((await listRosterSeries(bob, event.id)).map((s) => s.id)).toEqual([gate.id]);
    expect((await listRosterSeries(bob, null)).map((s) => s.id)).toEqual([standing.id]);
    const { alice: stranger } = await createFixtures();
    expect(await listRosterSeries(stranger, event.id)).toEqual([]);
  });

  it("a shift manager sets a series' colour and can put it back to automatic; nobody else can", async () => {
    const { alice, bob, event } = await setUp();
    const gate = await createShiftSeries(alice, { title: "Gate", defaultCapacity: 1, cycleId: event.id });
    expect(gate.color).toBeNull();
    expect((await updateShiftSeries(alice, gate.id, { color: "teal" })).color).toBe("teal");
    // An edit that doesn't mention the colour leaves it.
    expect((await updateShiftSeries(alice, gate.id, { title: "Front gate" })).color).toBe("teal");
    await expect(updateShiftSeries(bob, gate.id, { color: "pink" })).rejects.toThrow(ForbiddenError);
    expect((await updateShiftSeries(alice, gate.id, { color: null })).color).toBeNull();
    expect(updateShiftSeriesInput.safeParse({ color: "red" }).success).toBe(false);
  });
});
