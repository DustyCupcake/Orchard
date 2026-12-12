import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { accompanimentOffer, community, cycle, member, participation, recruitmentSubscription, taskSuggestion } from "@/db/schema";
import { createFixtures, grantPermission, insertTask, resetDatabase, setLanes } from "./helpers";
import { admitArrival, createAdmissionArrival } from "@/lib/recruitment";
import { claimTask } from "@/lib/tasks";
import { computeGettingStarted, nextHrefAfter, type GettingStarted } from "@/lib/getting-started";
import { listOfferersWithRoom, setMyAccompanimentOffer } from "@/lib/accompaniment-offers";

// docs/plans/getting-started-plan.md slice B: the "help welcome new people"
// step (D6-D8) and the walkthrough's step order.

async function reload(id: string) {
  const [row] = await db.select().from(member).where(eq(member.id, id));
  return row;
}

async function setUp() {
  const fx = await createFixtures();
  await db.update(community).set({ modulesEnabled: ["recruitment"] }).where(eq(community.id, fx.community.id));
  // Alice holds the recruitment task, so she is alerted anyway; Bob doesn't.
  const recruitmentTask = await insertTask(fx.community.id, fx.branch.id, fx.alice.id);
  await grantPermission(fx.community.id, "recruitment", recruitmentTask.id);
  await claimTask(await reload(fx.alice.id), recruitmentTask.id);
  for (const id of [fx.alice.id, fx.bob.id]) {
    await db.update(member).set({ profileConfirmedAt: new Date() }).where(eq(member.id, id));
  }
  const [lane] = await setLanes(fx.community.id, [{ name: "Open", kind: "public" }]);
  return { ...fx, lane };
}

type Setup = Awaited<ReturnType<typeof setUp>>;

async function openEvent(fx: Setup, values: Partial<typeof cycle.$inferInsert> = {}) {
  const [row] = await db
    .insert(cycle)
    .values({ communityId: fx.community.id, name: "Summer", startDate: "2099-07-15", endDate: "2099-07-22", startedAt: new Date(), ...values })
    .returning();
  return row;
}

async function admit(fx: Setup, cycleId: string | null, email = "dana@example.com", name = "Dana") {
  const { arrival } = await createAdmissionArrival({
    communityId: fx.community.id,
    cycleId,
    email,
    name,
    lane: fx.lane,
    route: "application",
  });
  const result = await admitArrival(arrival.id, { notify: false });
  if (!result.memberId) throw new Error("not admitted");
  return { arrival, memberId: result.memberId };
}

function stepKeys(gs: GettingStarted) {
  return gs.groups.flatMap((g) => g.steps.map((s) => `${g.key === "you" || g.key === "welcome" ? g.key : "event"}:${s.key}`));
}

describe("who joined through an application (D7)", () => {
  beforeEach(resetDatabase);

  it("is recorded on the member the admission creates", async () => {
    const fx = await setUp();
    const { arrival, memberId } = await admit(fx, null);
    expect((await reload(memberId)).joinedViaAdmissionId).toBe(arrival.id);
    expect((await reload(fx.bob.id)).joinedViaAdmissionId).toBeNull();
  });
});

describe("the help-welcome steps", () => {
  beforeEach(resetDatabase);

  it("asks an existing member coming to an event both questions, and a recruitment holder only the accompanying one", async () => {
    const fx = await setUp();
    const event = await openEvent(fx);
    await db.insert(participation).values([
      { memberId: fx.bob.id, cycleId: event.id, status: "coming" },
      { memberId: fx.alice.id, cycleId: event.id, status: "maybe" },
    ]);

    const bob = await computeGettingStarted(await reload(fx.bob.id));
    expect(stepKeys(bob)).toEqual(["you:about", "event:coming", "event:task", "event:accompany", "welcome:recruitment_mode"]);

    const alice = await computeGettingStarted(await reload(fx.alice.id));
    expect(stepKeys(alice)).toContain("event:accompany");
    expect(stepKeys(alice)).not.toContain("welcome:recruitment_mode");
  });

  it("doesn't ask about accompanying someone who isn't coming, or where accompaniment is off", async () => {
    const fx = await setUp();
    const event = await openEvent(fx);
    await db.insert(participation).values({ memberId: fx.bob.id, cycleId: event.id, status: "not_coming" });
    expect(stepKeys(await computeGettingStarted(await reload(fx.bob.id)))).not.toContain("event:accompany");

    await db.update(participation).set({ status: "coming" }).where(eq(participation.memberId, fx.bob.id));
    await db.update(community).set({ accompanimentEnabled: false }).where(eq(community.id, fx.community.id));
    expect(stepKeys(await computeGettingStarted(await reload(fx.bob.id)))).not.toContain("event:accompany");
  });

  it("asks nothing of the kind when the recruitment module is off", async () => {
    const fx = await setUp();
    const event = await openEvent(fx);
    await db.update(community).set({ modulesEnabled: [] }).where(eq(community.id, fx.community.id));
    await db.insert(participation).values({ memberId: fx.bob.id, cycleId: event.id, status: "coming" });
    const keys = stepKeys(await computeGettingStarted(await reload(fx.bob.id)));
    expect(keys).not.toContain("event:accompany");
    expect(keys).not.toContain("welcome:recruitment_mode");
  });

  it("is done by any answer: 'not right now' and 'none this time' count", async () => {
    const fx = await setUp();
    const event = await openEvent(fx);
    await db.insert(participation).values({ memberId: fx.bob.id, cycleId: event.id, status: "coming" });
    const bob = await reload(fx.bob.id);
    await db.insert(recruitmentSubscription).values({ memberId: bob.id, active: false });
    await setMyAccompanimentOffer(bob, event.id, 0);
    const gs = await computeGettingStarted(bob);
    const steps = gs.groups.flatMap((g) => g.steps);
    expect(steps.find((s) => s.key === "accompany")).toMatchObject({ done: true, detail: "Not this time" });
    expect(steps.find((s) => s.key === "recruitment_mode")).toMatchObject({ done: true, detail: "Not right now" });
  });

  it("waits for someone admitted through an application until their second event (Q1b)", async () => {
    const fx = await setUp();
    const first = await openEvent(fx, { name: "First", startedAt: new Date(Date.now() - 60_000) });
    const { memberId } = await admit(fx, first.id);
    await db.update(member).set({ profileConfirmedAt: new Date() }).where(eq(member.id, memberId));
    await db
      .insert(participation)
      .values({ memberId, cycleId: first.id, status: "coming" })
      .onConflictDoNothing();

    let keys = stepKeys(await computeGettingStarted(await reload(memberId)));
    expect(keys).not.toContain("event:accompany");
    expect(keys).not.toContain("welcome:recruitment_mode");

    const second = await openEvent(fx, { name: "Second", startDate: "2099-09-01", endDate: "2099-09-05", startedAt: new Date(Date.now() + 1000) });
    await db.insert(participation).values({ memberId, cycleId: second.id, status: "coming" });
    const gs = await computeGettingStarted(await reload(memberId));
    expect(gs.groups.find((g) => g.cycleId === first.id)?.steps.map((s) => s.key)).not.toContain("accompany");
    expect(gs.groups.find((g) => g.cycleId === second.id)?.steps.map((s) => s.key)).toContain("accompany");
    keys = stepKeys(gs);
    expect(keys).toContain("welcome:recruitment_mode");
  });
});

describe("accompaniment offers (D8)", () => {
  beforeEach(resetDatabase);

  it("takes 0 to 3, on an open event, and changes in place", async () => {
    const fx = await setUp();
    const event = await openEvent(fx);
    const bob = await reload(fx.bob.id);
    await expect(setMyAccompanimentOffer(bob, event.id, 4)).rejects.toThrow(/0 to 3/);
    await setMyAccompanimentOffer(bob, event.id, 2);
    await setMyAccompanimentOffer(bob, event.id, 1);
    const rows = await db.select().from(accompanimentOffer).where(eq(accompanimentOffer.memberId, bob.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].capacity).toBe(1);

    await db.update(cycle).set({ closedAt: new Date() }).where(eq(cycle.id, event.id));
    await expect(setMyAccompanimentOffer(bob, event.id, 2)).rejects.toThrow();
  });

  it("puts someone with room forward for a newcomer at that event, and not once they're full", async () => {
    const fx = await setUp();
    const event = await openEvent(fx);
    const bob = await reload(fx.bob.id);
    await setMyAccompanimentOffer(bob, event.id, 1);

    const dana = await admit(fx, event.id, "dana@example.com", "Dana");
    const [accompanyDana] = await db
      .select()
      .from(taskSuggestion)
      .where(and(eq(taskSuggestion.memberId, bob.id), eq(taskSuggestion.reason, "offered")));
    expect(accompanyDana).toBeDefined();

    // Bob takes it, and is now at his capacity of one.
    await claimTask(bob, accompanyDana.taskId);
    expect(await listOfferersWithRoom(event.id)).not.toContain(bob.id);

    await admit(fx, event.id, "eli@example.com", "Eli");
    const offered = await db
      .select()
      .from(taskSuggestion)
      .where(and(eq(taskSuggestion.memberId, bob.id), eq(taskSuggestion.reason, "offered")));
    expect(offered).toHaveLength(1);
    expect(dana.memberId).toBeTruthy();
  });

  it("uses the next open event's offers for a newcomer admitted without one", async () => {
    const fx = await setUp();
    const event = await openEvent(fx);
    const bob = await reload(fx.bob.id);
    await setMyAccompanimentOffer(bob, event.id, 2);
    await admit(fx, null);
    const offered = await db
      .select()
      .from(taskSuggestion)
      .where(and(eq(taskSuggestion.memberId, bob.id), eq(taskSuggestion.reason, "offered")));
    expect(offered).toHaveLength(1);
  });

  it("doesn't put forward someone who said none this time", async () => {
    const fx = await setUp();
    const event = await openEvent(fx);
    await setMyAccompanimentOffer(await reload(fx.bob.id), event.id, 0);
    expect(await listOfferersWithRoom(event.id)).toEqual([]);
  });
});

describe("the walkthrough's step order", () => {
  beforeEach(resetDatabase);

  it("moves on past the step just left, done or not, and ends at the finish page", async () => {
    const fx = await setUp();
    const event = await openEvent(fx);
    await db.update(member).set({ profileConfirmedAt: null }).where(eq(member.id, fx.bob.id));
    const gs = await computeGettingStarted(await reload(fx.bob.id));
    expect(nextHrefAfter(gs, "about", null)).toBe(`/getting-started/event/${event.id}`);
    expect(nextHrefAfter(gs, "coming", event.id)).toBe(`/getting-started/task/${event.id}`);
    // Not declared yet, so the accompanying question isn't on the list.
    expect(nextHrefAfter(gs, "task", event.id)).toBe("/getting-started/help");
    expect(nextHrefAfter(gs, "recruitment_mode", null)).toBe("/getting-started/done");
  });
});
