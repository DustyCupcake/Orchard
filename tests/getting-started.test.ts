import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import {
  cycle,
  member,
  participation,
  profileAnswer,
  profileQuestion,
  shiftOccurrence,
  shiftSeries,
  shiftSignup,
  taskAssignment,
} from "@/db/schema";
import { getGettingStarted, isGettingStartedComplete, type GettingStarted } from "@/lib/getting-started";
import { getNavContext } from "@/lib/nav";
import { createFixtures, insertTask, resetDatabase } from "./helpers";

// docs/plans/getting-started-plan.md: the checklist is computed from live data
// (D1), so each test sets up the data a step reads and checks the step.

type Fx = Awaited<ReturnType<typeof createFixtures>>;

async function reload(id: string) {
  const [row] = await db.select().from(member).where(eq(member.id, id));
  return row;
}

async function confirm(id: string) {
  await db.update(member).set({ profileConfirmedAt: new Date() }).where(eq(member.id, id));
  return reload(id);
}

async function openEvent(fx: Fx, name = "Summer gathering") {
  const [row] = await db
    .insert(cycle)
    .values({ communityId: fx.community.id, name, startDate: "2027-07-15", endDate: "2027-07-22" })
    .returning();
  return row;
}

async function declare(memberId: string, cycleId: string, status: "coming" | "maybe" | "not_coming") {
  await db.insert(participation).values({ memberId, cycleId, status });
}

async function question(fx: Fx, values: Partial<typeof profileQuestion.$inferInsert>) {
  const [q] = await db
    .insert(profileQuestion)
    .values({ communityId: fx.community.id, label: "A question", responseType: "text", scope: "once_ever", ...values })
    .returning();
  return q;
}

function step(gs: GettingStarted, groupKey: string, key: string) {
  return gs.groups.find((g) => g.key === groupKey)?.steps.find((s) => s.key === key);
}

describe("getting-started checklist", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("asks a brand-new member to say who they are, and nothing else when there is no event", async () => {
    const fx = await createFixtures();
    const gs = await getGettingStarted(fx.alice);
    expect(gs.groups.map((g) => g.key)).toEqual(["you"]);
    expect(step(gs, "you", "about")?.done).toBe(false);
    expect(gs.next?.key).toBe("about");
    expect(gs.totalCount).toBe(1);
  });

  it("is complete — and leaves the shell — once the name is confirmed and nothing else applies", async () => {
    const fx = await createFixtures();
    const alice = await confirm(fx.alice.id);
    const gs = await getGettingStarted(alice);
    expect(isGettingStartedComplete(gs)).toBe(true);
    expect(gs.next).toBeNull();
    expect((await getNavContext(alice)).gettingStarted).toBeNull();
  });

  it("adds an event's steps when an event opens, and keeps the progress box up until they are done", async () => {
    const fx = await createFixtures();
    const alice = await confirm(fx.alice.id);
    const event = await openEvent(fx);

    const gs = await getGettingStarted(alice);
    expect(step(gs, event.id, "coming")?.done).toBe(false);
    expect(step(gs, event.id, "task")?.done).toBe(false);
    expect(gs.next).toMatchObject({ key: "coming", groupTitle: "Summer gathering" });

    const nav = await getNavContext(alice);
    expect(nav.gettingStarted).toEqual({ doneCount: 1, totalCount: 3, nextTitle: "Are you coming?", nextGroupTitle: "Summer gathering" });
  });

  it("drops the task step for someone not coming, so they are never asked to pick one", async () => {
    const fx = await createFixtures();
    const alice = await confirm(fx.alice.id);
    const event = await openEvent(fx);
    await declare(alice.id, event.id, "not_coming");

    const gs = await getGettingStarted(alice);
    expect(step(gs, event.id, "coming")).toMatchObject({ done: true, detail: "Not this time" });
    expect(step(gs, event.id, "task")).toBeUndefined();
    expect(isGettingStartedComplete(gs)).toBe(true);
  });

  it("counts a claimed task in that event, but not a shadow or another event's task", async () => {
    const fx = await createFixtures();
    const alice = await confirm(fx.alice.id);
    const event = await openEvent(fx);
    const other = await openEvent(fx, "Winter");
    await declare(alice.id, event.id, "coming");

    const shadowed = await insertTask(fx.community.id, fx.branch.id, fx.bob.id, { cycleId: event.id });
    await db.insert(taskAssignment).values({ taskId: shadowed.id, memberId: alice.id, isShadow: true });
    const elsewhere = await insertTask(fx.community.id, fx.branch.id, fx.bob.id, { cycleId: other.id });
    await db.insert(taskAssignment).values({ taskId: elsewhere.id, memberId: alice.id });
    expect(step(await getGettingStarted(alice), event.id, "task")?.done).toBe(false);

    const real = await insertTask(fx.community.id, fx.branch.id, fx.bob.id, { cycleId: event.id });
    await db.insert(taskAssignment).values({ taskId: real.id, memberId: alice.id });
    expect(step(await getGettingStarted(alice), event.id, "task")?.done).toBe(true);
  });

  it("counts a shift sign-up in that event as something to do (Q5)", async () => {
    const fx = await createFixtures();
    const alice = await confirm(fx.alice.id);
    const event = await openEvent(fx);
    await declare(alice.id, event.id, "maybe");
    const [series] = await db
      .insert(shiftSeries)
      .values({ communityId: fx.community.id, branchId: fx.branch.id, cycleId: event.id, title: "Breakfast", defaultCapacity: 3, createdBy: fx.bob.id, confirmedAt: new Date() })
      .returning();
    const startsAt = new Date("2027-07-16T08:00:00Z");
    const [occ] = await db
      .insert(shiftOccurrence)
      .values({ seriesId: series.id, startsAt, endsAt: new Date(startsAt.getTime() + 7_200_000) })
      .returning();
    await db.insert(shiftSignup).values({ occurrenceId: occ.id, memberId: alice.id, status: "signed_up" });

    const gs = await getGettingStarted(alice);
    expect(step(gs, event.id, "task")?.done).toBe(true);
    expect(isGettingStartedComplete(gs)).toBe(true);
  });

  it("asks only onboarding-tagged or required questions, and a deferral counts as answered (Q4)", async () => {
    const fx = await createFixtures();
    const alice = await confirm(fx.alice.id);
    await question(fx, { label: "Untagged, optional" });
    const onboarding = await question(fx, { label: "Pronouns", surfaces: ["onboarding"], allowDeferral: true });
    const required = await question(fx, { label: "Emergency contact", required: true });

    let gs = await getGettingStarted(alice);
    expect(step(gs, "you", "about_questions")).toMatchObject({ done: false, detail: "2 questions to answer" });

    await db.insert(profileAnswer).values([
      { memberId: alice.id, questionId: onboarding.id, value: null, status: "deferred" },
      { memberId: alice.id, questionId: required.id, value: "Sam, 0600 000 000", status: "answered" },
    ]);
    gs = await getGettingStarted(alice);
    expect(step(gs, "you", "about_questions")).toMatchObject({ done: true, detail: "Answered" });
  });

  it("asks an event's own questions inside that event, and not of someone not coming", async () => {
    const fx = await createFixtures();
    const alice = await confirm(fx.alice.id);
    const event = await openEvent(fx);
    const travel = await question(fx, { label: "How are you travelling?", scope: "per_cycle", surfaces: ["onboarding"] });
    await declare(alice.id, event.id, "coming");

    let gs = await getGettingStarted(alice);
    expect(step(gs, "you", "about_questions")).toBeUndefined();
    expect(step(gs, event.id, "event_questions")).toMatchObject({ done: false, href: `/getting-started/questions?cycle=${event.id}` });

    await db.insert(profileAnswer).values({ memberId: alice.id, questionId: travel.id, value: "Train", status: "answered", cycleId: event.id });
    gs = await getGettingStarted(alice);
    expect(step(gs, event.id, "event_questions")?.done).toBe(true);

    const bob = await confirm(fx.bob.id);
    await declare(bob.id, event.id, "not_coming");
    expect(step(await getGettingStarted(bob), event.id, "event_questions")).toBeUndefined();
  });

  it("gives each open event its own group, soonest first", async () => {
    const fx = await createFixtures();
    const alice = await confirm(fx.alice.id);
    await db.insert(cycle).values({ communityId: fx.community.id, name: "Later", startDate: "2027-09-01" });
    await db.insert(cycle).values({ communityId: fx.community.id, name: "Sooner", startDate: "2027-05-01" });
    await db.insert(cycle).values({ communityId: fx.community.id, name: "Closed", startDate: "2027-01-01", closedAt: new Date() });

    const gs = await getGettingStarted(alice);
    expect(gs.groups.map((g) => g.title)).toEqual(["About you", "Sooner", "Later"]);
  });
});
