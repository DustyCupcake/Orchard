import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import {
  budgetEntry,
  community,
  cycle,
  dutyLook,
  emailDelivery,
  eventProposal,
  member,
  memberIdentity,
  task,
  taskAssignment,
  taskJoinRequest,
} from "@/db/schema";
import { recomputeAttentionLevels, recordDutyLook } from "@/lib/attention";
import { retryOwedEmails } from "@/lib/email/delivery";
import type { PermissionModuleKey } from "@/lib/permissions";
import { createFixtures, holdGrantTask, insertMember, insertTask, resetDatabase } from "./helpers";

vi.mock("@/lib/mailer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/mailer")>()),
  sendDutyWaitingEmail: vi.fn(),
  sendHeldTaskFlaggedEmail: vi.fn(),
}));
import { sendDutyWaitingEmail, sendHeldTaskFlaggedEmail } from "@/lib/mailer";

// docs/plans/task-flagging-plan.md §3, slice C: a holder hears once when
// something starts waiting, and once more when the task is flagged.

type FixtureMember = typeof member.$inferSelect;
const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);
const day = (offset: number) => daysAgo(-offset).toISOString().slice(0, 10);

let home: string;
let branchId: string;
let alice: FixtureMember;
let bob: FixtureMember;

/** Runs the job and says who was written to, and what about. */
async function run() {
  vi.mocked(sendDutyWaitingEmail).mockClear();
  vi.mocked(sendHeldTaskFlaggedEmail).mockClear();
  await recomputeAttentionLevels();
  return {
    waiting: vi.mocked(sendDutyWaitingEmail).mock.calls.map(([to, m]) => `${to.split("@")[0]}: ${m.waiting}`).sort(),
    flagged: vi.mocked(sendHeldTaskFlaggedEmail).mock.calls.map(([to, m]) => `${to.split("@")[0]}: ${m.reason}`).sort(),
  };
}
const NOBODY = { waiting: [], flagged: [] };

async function reachable(who: FixtureMember) {
  await db
    .insert(memberIdentity)
    .values({ memberId: who.id, provider: "magic_link", loginEmail: `${who.name.toLowerCase()}@example.org` });
  return who;
}

async function hold(who: FixtureMember, key: PermissionModuleKey, claimedAt = daysAgo(200)) {
  const held = await holdGrantTask(who, branchId, key);
  await db.update(task).set({ status: "claimed", statusChangedAt: claimedAt }).where(eq(task.id, held.id));
  await db.update(taskAssignment).set({ claimedAt }).where(eq(taskAssignment.taskId, held.id));
  return held.id;
}

const propose = (by: FixtureMember, createdAt = new Date()) =>
  db
    .insert(eventProposal)
    .values({ communityId: home, submittedBy: by.id, host: by.name, title: "Yoga", durationMinutes: 60, createdAt });

beforeEach(async () => {
  await resetDatabase();
  const fx = await createFixtures();
  home = fx.community.id;
  branchId = fx.branch.id;
  alice = await reachable(fx.alice);
  bob = await reachable(fx.bob);
  await db
    .update(community)
    .set({ dutiesCountedFrom: daysAgo(100), modulesEnabled: ["event_scheduling", "budget"] })
    .where(eq(community.id, home));
});

describe("something starts waiting", () => {
  it("is one message for the list, and the next only after somebody looked", async () => {
    await hold(alice, "event_scheduling_owner");
    await propose(bob);
    await propose(bob);
    expect(await run()).toEqual({ waiting: ["alice: 2 programme proposals"], flagged: [] });

    await propose(bob);
    expect(await run()).toEqual(NOBODY);

    await recordDutyLook({ real: alice, viewAs: null }, "programme_proposals", null);
    expect(await run()).toEqual(NOBODY);
    await propose(bob);
    expect(await run()).toEqual({ waiting: ["alice: 1 programme proposal"], flagged: [] });
  });

  it("is news again once what needed an answer has had it", async () => {
    await hold(alice, "budget");
    const spend = () =>
      db
        .insert(budgetEntry)
        .values({ communityId: home, kind: "expense", amount: -500, submittedBy: bob.id, description: "Rope", occurredOn: day(0) });
    await spend();
    expect((await run()).waiting).toEqual(["alice: 1 budget entry"]);
    expect(await run()).toEqual(NOBODY);
    await db.update(budgetEntry).set({ status: "confirmed", confirmedBy: alice.id, confirmedAt: new Date() });
    expect(await run()).toEqual(NOBODY);
    await spend();
    expect((await run()).waiting).toEqual(["alice: 1 budget entry"]);
  });

  it("isn't said to whoever sent it in, or twice to somebody on two such tasks", async () => {
    await hold(alice, "event_scheduling_owner");
    await propose(alice);
    expect(await run()).toEqual(NOBODY);

    await hold(alice, "event_scheduling_owner");
    await hold(bob, "event_scheduling_owner");
    await propose(bob);
    expect((await run()).waiting).toEqual(["alice: 2 programme proposals", "bob: 2 programme proposals"]);
  });

  it("is told to a holder who joins later, and not to the others again", async () => {
    const held = await hold(alice, "event_scheduling_owner");
    await propose(bob);
    await run();
    const carol = await reachable(await insertMember(home, "Carol"));
    await db.insert(taskAssignment).values({ taskId: held, memberId: carol.id });
    expect((await run()).waiting).toEqual(["carol: 1 programme proposal"]);
    expect(await run()).toEqual(NOBODY);
  });

  it("leaves requests to join to the notification they already have", async () => {
    const wanted = await insertTask(home, branchId, alice.id, { status: "claimed", openness: "request" });
    await db.insert(taskAssignment).values({ taskId: wanted.id, memberId: alice.id });
    await db.insert(taskJoinRequest).values({ taskId: wanted.id, memberId: bob.id });
    expect(await run()).toEqual(NOBODY);
  });
});

describe("the task is flagged", () => {
  it("tells its holders once, when only they can see it", async () => {
    const held = await hold(alice, "event_scheduling_owner");
    await propose(bob, daysAgo(8));
    expect((await run()).flagged).toEqual(["alice: 1 programme proposal not looked at, for 8 days"]);
    expect(await run()).toEqual(NOBODY);

    await db.update(eventProposal).set({ createdAt: daysAgo(15) });
    expect(await run()).toEqual(NOBODY);
    const [row] = await db.select().from(task).where(eq(task.id, held));
    expect(row.attentionLevel).toBe("hard");
  });

  it("says which date passed, to everyone on the task but a shadow", async () => {
    const [event] = await db
      .insert(cycle)
      .values({ communityId: home, name: "Summer", startDate: day(-20), endDate: day(-3) })
      .returning();
    const t = await insertTask(home, branchId, alice.id, { status: "claimed", cycleId: event.id, statusChangedAt: daysAgo(30) });
    const carol = await reachable(await insertMember(home, "Carol"));
    await db.insert(taskAssignment).values([
      { taskId: t.id, memberId: alice.id },
      { taskId: t.id, memberId: bob.id },
      { taskId: t.id, memberId: carol.id, isShadow: true },
    ]);
    const { flagged } = await run();
    expect(flagged).toHaveLength(2);
    expect(flagged[0]).toMatch(/^alice: Its event, Summer, ended /);
    expect(flagged[1]).toMatch(/^bob: /);
  });

  it("is only the backstop's news while nobody holds it", async () => {
    await insertTask(home, branchId, alice.id, { statusChangedAt: daysAgo(30) });
    expect(await run()).toEqual(NOBODY);
  });

  it("tells nobody twice when two runs overlap", async () => {
    await hold(alice, "event_scheduling_owner");
    await propose(bob, daysAgo(8));
    vi.mocked(sendDutyWaitingEmail).mockClear();
    vi.mocked(sendHeldTaskFlaggedEmail).mockClear();
    await Promise.all([recomputeAttentionLevels(), recomputeAttentionLevels()]);
    expect(sendDutyWaitingEmail).toHaveBeenCalledTimes(1);
    expect(sendHeldTaskFlaggedEmail).toHaveBeenCalledTimes(1);
  });
});

describe("an email that didn't go", () => {
  const later = () => retryOwedEmails(new Date(Date.now() + 60 * 60 * 1000));
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    return () => vi.mocked(console.error).mockRestore();
  });

  it("is tried again while the list still waits, and dropped once somebody looked", async () => {
    await hold(alice, "event_scheduling_owner");
    await propose(bob);
    vi.mocked(sendDutyWaitingEmail).mockRejectedValueOnce(new Error("down"));
    await run();
    expect(await later()).toMatchObject({ due: 1, sent: 1 });
    expect(vi.mocked(sendDutyWaitingEmail).mock.lastCall![1]).toMatchObject({ waiting: "1 programme proposal", listUrl: "/schedule" });

    await db.delete(emailDelivery);
    await db.delete(dutyLook);
    vi.mocked(sendDutyWaitingEmail).mockRejectedValueOnce(new Error("down"));
    await run();
    await recordDutyLook({ real: alice, viewAs: null }, "programme_proposals", null);
    expect(await later()).toMatchObject({ due: 1, sent: 0, dropped: 1 });
  });

  it("isn't sent about a flag that has gone", async () => {
    const held = await hold(alice, "event_scheduling_owner");
    await propose(bob, daysAgo(8));
    vi.mocked(sendHeldTaskFlaggedEmail).mockRejectedValueOnce(new Error("down"));
    await run();
    await db.update(task).set({ attentionLevel: "ok", attentionReason: null }).where(eq(task.id, held));
    expect(await later()).toMatchObject({ due: 1, sent: 0, dropped: 1 });
  });
});

describe("the upgrade", () => {
  beforeEach(async () => {
    await db.update(community).set({ dutiesCountedFrom: new Date(Date.now() - 1000) }).where(eq(community.id, home));
  });

  it("writes to nobody about what was already waiting, only about what comes after", async () => {
    await hold(alice, "event_scheduling_owner");
    await propose(bob, daysAgo(30));
    expect(await run()).toEqual(NOBODY);
    expect(await db.select().from(dutyLook)).toEqual([]);
    await propose(bob);
    expect((await run()).waiting).toEqual(["alice: 2 programme proposals"]);
  });

  it("writes to nobody about dates that had already passed, though the tasks are flagged", async () => {
    const [event] = await db
      .insert(cycle)
      .values({ communityId: home, name: "Last year", startDate: day(-400), endDate: day(-390) })
      .returning();
    const old = await insertTask(home, branchId, alice.id, { status: "claimed", cycleId: event.id, statusChangedAt: daysAgo(400) });
    const parked = await insertTask(home, branchId, alice.id, { status: "waiting", nextCheckinAt: daysAgo(30) });
    await db.insert(taskAssignment).values([old, parked].map((t) => ({ taskId: t.id, memberId: alice.id })));

    expect(await run()).toEqual(NOBODY);
    const flags = await db.select({ id: task.id, level: task.attentionLevel }).from(task);
    expect(new Map(flags.map((f) => [f.id, f.level]))).toEqual(new Map([[old.id, "hard"], [parked.id, "hard"]]));
  });

  it("still tells somebody who takes the task on afterwards about the backlog", async () => {
    await propose(bob, daysAgo(30));
    await hold(alice, "event_scheduling_owner", new Date());
    expect((await run()).waiting).toEqual(["alice: 1 programme proposal"]);
  });
});
