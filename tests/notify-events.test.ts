import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { generateVAPIDKeys } from "web-push";
import { db } from "@/db";
import {
  member,
  memberIdentity,
  notificationPreference,
  shiftOccurrence,
  shiftSeries,
  shiftSignup,
  taskAssignment,
  taskNomination,
  tier,
} from "@/db/schema";
import { registerPushSubscription } from "@/lib/notifications";
import { setPushTransportForTests } from "@/lib/notifications/push-send";
import { claimOrRequestToJoin, claimTask, nominateForTask, remindPendingNominations, respondToNomination } from "@/lib/tasks";
import { requestTier } from "@/lib/tier-requests";
import { remindUpcomingShifts } from "@/lib/shifts/reminders";
import { createFixtures, grantPermission, insertTask, resetDatabase } from "./helpers";

// The notifications slice C added: a reminder partway through a nomination's
// window, "someone asked to join", "someone asked for a tier", and "your shift
// starts soon". Each is driven through the real function with the push network
// call and the mailer substituted. docs/plans/push-notifications-plan.md (§5, §9 C).

vi.mock("@/lib/mailer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/mailer")>();
  return { ...actual, sendTaskNominationEmail: vi.fn(), sendNominationReminderEmail: vi.fn() };
});
import { sendNominationReminderEmail } from "@/lib/mailer";

type Fixtures = Awaited<ReturnType<typeof createFixtures>>;
type MemberRow = typeof member.$inferSelect;
const keys = generateVAPIDKeys();
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const saved = { pub: process.env.VAPID_PUBLIC_KEY, priv: process.env.VAPID_PRIVATE_KEY, subject: process.env.VAPID_SUBJECT };
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

type Pushed = { endpoint: string; payload: { title: string; body: string; url: string; tag?: string } };
let sent: Pushed[];
let devices: Map<string, string>; // memberId -> endpoint

beforeEach(async () => {
  await resetDatabase();
  process.env.VAPID_PUBLIC_KEY = keys.publicKey;
  process.env.VAPID_PRIVATE_KEY = keys.privateKey;
  process.env.VAPID_SUBJECT = "mailto:admin@orchard.test";
  sent = [];
  devices = new Map();
  setPushTransportForTests(async (subscription, payload) => {
    sent.push({ endpoint: subscription.endpoint, payload: JSON.parse(payload) });
  });
  vi.mocked(sendNominationReminderEmail).mockClear();
});

afterEach(() => {
  setPushTransportForTests(null);
  for (const [name, value] of [
    ["VAPID_PUBLIC_KEY", saved.pub],
    ["VAPID_PRIVATE_KEY", saved.priv],
    ["VAPID_SUBJECT", saved.subject],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

async function addDevice(who: MemberRow) {
  const endpoint = `https://fcm.googleapis.com/fcm/send/${randomBytes(12).toString("hex")}`;
  await registerPushSubscription(
    who,
    { endpoint, keys: { p256dh: generateVAPIDKeys().publicKey, auth: randomBytes(16).toString("base64url") } },
    UA,
  );
  devices.set(who.id, endpoint);
  return endpoint;
}

async function addMember(communityId: string, name: string) {
  const [row] = await db.insert(member).values({ communityId, name }).returning();
  return row;
}

async function wantPush(memberId: string, category: string, enabled = true) {
  await db.insert(notificationPreference).values({ memberId, category, channel: "push", enabled });
}

const recipients = () => sent.map((s) => [...devices].find(([, ep]) => ep === s.endpoint)?.[0]);

// ---------------------------------------------------------------- nominations
describe("a nomination reminder", () => {
  async function nominate(fx: Fixtures) {
    const coord = await insertTask(fx.community.id, fx.branch.id, fx.alice.id, { title: "Coordination" });
    await grantPermission(fx.community.id, "branch_coordination", coord.id);
    await claimTask(fx.alice, coord.id);
    const t = await insertTask(fx.community.id, fx.branch.id, fx.alice.id, { title: "Fix the water line" });
    const { nomination } = await nominateForTask(fx.alice, t.id, { memberId: fx.bob.id }, "http://localhost:3000");
    return nomination;
  }

  // Moves a nomination so that `elapsed` of a 4-day window has gone.
  async function setElapsed(id: string, elapsed: number) {
    const total = 4 * DAY;
    const createdAt = new Date(Date.now() - elapsed * total);
    await db.update(taskNomination).set({ createdAt, respondByDeadline: new Date(createdAt.getTime() + total) }).where(eq(taskNomination.id, id));
  }

  it("goes to a nominee who hasn't answered once half the window has gone, by push and by email, and never again", async () => {
    const fx = await createFixtures();
    await addDevice(fx.bob);
    await db.insert(memberIdentity).values({ memberId: fx.bob.id, provider: "magic_link", loginEmail: "bob@example.com" });
    const n = await nominate(fx);
    sent.length = 0; // the nomination's own push
    await setElapsed(n.id, 0.6);

    const first = await remindPendingNominations();
    expect(first).toEqual({ checked: 1, reminded: 1 });
    expect(sent).toHaveLength(1);
    expect(sent[0].payload).toMatchObject({ title: "Alice is still waiting on your answer", body: "Fix the water line", url: "/dashboard" });
    // The same tag as the first push, so the reminder replaces it rather than stacking.
    expect(sent[0].payload.tag).toBe(`nomination:${n.id}`);
    expect(sendNominationReminderEmail).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendNominationReminderEmail).mock.calls[0][0]).toBe("bob@example.com");

    const second = await remindPendingNominations();
    expect(second.reminded).toBe(0);
    expect(sent).toHaveLength(1);
    const [row] = await db.select().from(taskNomination).where(eq(taskNomination.id, n.id));
    expect(row.remindedAt).not.toBeNull();
  });

  it("does not go out before half the window has gone", async () => {
    const fx = await createFixtures();
    await addDevice(fx.bob);
    const n = await nominate(fx);
    sent.length = 0;
    await setElapsed(n.id, 0.4);
    expect(await remindPendingNominations()).toEqual({ checked: 0, reminded: 0 });
    expect(sent).toEqual([]);
  });

  it("does not go to a nominee who has answered, or whose window has run out", async () => {
    const fx = await createFixtures();
    await addDevice(fx.bob);
    const answered = await nominate(fx);
    await respondToNomination(fx.bob, answered.id, { response: "accepted" });
    await setElapsed(answered.id, 0.6);
    sent.length = 0;
    expect(await remindPendingNominations()).toEqual({ checked: 0, reminded: 0 });

    const t2 = await insertTask(fx.community.id, fx.branch.id, fx.alice.id, { title: "Another" });
    const { nomination: late } = await nominateForTask(fx.alice, t2.id, { memberId: fx.bob.id }, "http://localhost:3000");
    await setElapsed(late.id, 1.2);
    sent.length = 0; // the second nomination's own push
    expect(await remindPendingNominations()).toEqual({ checked: 0, reminded: 0 });
    expect(sent).toEqual([]);
  });

  it("follows the nominee's own choices: push off means no push, and the email still goes", async () => {
    const fx = await createFixtures();
    await addDevice(fx.bob);
    await db.insert(memberIdentity).values({ memberId: fx.bob.id, provider: "magic_link", loginEmail: "bob@example.com" });
    await wantPush(fx.bob.id, "nomination_reminder", false);
    const n = await nominate(fx);
    sent.length = 0;
    await setElapsed(n.id, 0.6);

    await remindPendingNominations();
    expect(sent).toEqual([]);
    expect(sendNominationReminderEmail).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------- join requests
describe("a request to join a task", () => {
  it("rings the task's holders, and not the person who asked or someone with no say", async () => {
    const fx = await createFixtures();
    const carol = await addMember(fx.community.id, "Carol");
    const dave = await addMember(fx.community.id, "Dave");
    const t = await insertTask(fx.community.id, fx.branch.id, fx.alice.id, { title: "Tidy the barn", openness: "request" });
    await claimTask(fx.bob, t.id);
    await addDevice(fx.alice);
    await addDevice(fx.bob);
    await addDevice(carol);
    await addDevice(dave); // holds nothing: not asked

    const result = await claimOrRequestToJoin(carol, t.id);
    expect(result.status).toBe("requested");

    expect(recipients()).toEqual([fx.bob.id]);
    expect(sent[0].payload).toMatchObject({ title: "Carol asked to join a task", body: "Tidy the barn", url: `/tasks/${t.id}` });
  });

  it("goes to the coordination for a coordination-approved task, not to a holder who can't decide it", async () => {
    const fx = await createFixtures();
    const carol = await addMember(fx.community.id, "Carol");
    const coordinator = await addMember(fx.community.id, "Casey");
    const coordTask = await insertTask(fx.community.id, fx.branch.id, coordinator.id, { title: "Coordination" });
    await grantPermission(fx.community.id, "branch_coordination", coordTask.id);
    await claimTask(coordinator, coordTask.id);

    const t = await insertTask(fx.community.id, fx.branch.id, fx.alice.id, { title: "Safety lead", openness: "coordination_approved" });
    await db.insert(taskAssignment).values({ taskId: t.id, memberId: fx.bob.id });
    await addDevice(coordinator);
    await addDevice(fx.bob);
    await addDevice(carol);

    const result = await claimOrRequestToJoin(carol, t.id);
    expect(result.status).toBe("requested");

    expect(recipients()).toEqual([coordinator.id]);
  });

  it("follows the approver's own choice, and a request that rings nobody still stands", async () => {
    const fx = await createFixtures();
    const carol = await addMember(fx.community.id, "Carol");
    const t = await insertTask(fx.community.id, fx.branch.id, fx.alice.id, { openness: "request" });
    await claimTask(fx.bob, t.id);
    await addDevice(fx.bob);
    await wantPush(fx.bob.id, "join_request", false);

    const result = await claimOrRequestToJoin(carol, t.id);
    expect(result.status).toBe("requested");
    expect(sent).toEqual([]);
  });

  it("does not ring anyone when someone simply claims an open task", async () => {
    const fx = await createFixtures();
    const t = await insertTask(fx.community.id, fx.branch.id, fx.alice.id, { openness: "open" });
    await addDevice(fx.alice);
    const result = await claimOrRequestToJoin(fx.bob, t.id);
    expect(result.status).not.toBe("requested");
    expect(sent).toEqual([]);
  });
});

// ---------------------------------------------------------------- tier requests
describe("a request for a tier", () => {
  async function manualTier(communityId: string) {
    const [row] = await db.insert(tier).values({ communityId, name: "Driver", criterionType: "manual" }).returning();
    return row;
  }

  it("rings members already in the tier and whoever holds Admins, if they asked to be, and not the requester or anyone else", async () => {
    const fx = await createFixtures();
    const carol = await addMember(fx.community.id, "Carol");
    const admin = await addMember(fx.community.id, "Ada");
    const bystander = await addMember(fx.community.id, "Bea");
    const t = await manualTier(fx.community.id);
    await db.update(member).set({ tierIds: [t.id] }).where(eq(member.id, fx.bob.id));
    const adminTask = await insertTask(fx.community.id, fx.branch.id, admin.id, { title: "Admins", openness: "community_endorsed" });
    await grantPermission(fx.community.id, "admin", adminTask.id);
    await db.insert(taskAssignment).values({ taskId: adminTask.id, memberId: admin.id });

    for (const m of [fx.bob, admin, carol, bystander]) {
      await addDevice(m);
      await wantPush(m.id, "tier_request");
    }

    await requestTier(carol, t.id);

    expect(recipients().sort()).toEqual([fx.bob.id, admin.id].sort());
    expect(sent[0].payload).toMatchObject({ title: "Carol asked for the Driver tier", url: "/dashboard" });
  });

  it("rings nobody by default, since several people may be asked at once", async () => {
    const fx = await createFixtures();
    const carol = await addMember(fx.community.id, "Carol");
    const t = await manualTier(fx.community.id);
    await db.update(member).set({ tierIds: [t.id] }).where(eq(member.id, fx.bob.id));
    await addDevice(fx.bob);
    await requestTier(carol, t.id);
    expect(sent).toEqual([]);
  });
});

// ---------------------------------------------------------------- shifts
describe("a shift starting soon", () => {
  async function shiftAt(fx: Fixtures, startsInMs: number, opts: { archived?: boolean; status?: "signed_up" | "completed" } = {}) {
    const [series] = await db
      .insert(shiftSeries)
      .values({
        communityId: fx.community.id,
        branchId: fx.branch.id,
        title: "Breakfast crew",
        defaultCapacity: 3,
        createdBy: fx.alice.id,
        confirmedAt: new Date(),
        archivedAt: opts.archived ? new Date() : null,
      })
      .returning();
    const startsAt = new Date(Date.now() + startsInMs);
    const [occ] = await db
      .insert(shiftOccurrence)
      .values({ seriesId: series.id, startsAt, endsAt: new Date(startsAt.getTime() + 2 * HOUR) })
      .returning();
    const [signup] = await db
      .insert(shiftSignup)
      .values({ occurrenceId: occ.id, memberId: fx.bob.id, status: opts.status ?? "signed_up" })
      .returning();
    return signup;
  }

  it("goes to a member whose shift starts within the hour, once", async () => {
    const fx = await createFixtures();
    await addDevice(fx.bob);
    const signup = await shiftAt(fx, 30 * 60 * 1000);

    expect(await remindUpcomingShifts()).toEqual({ checked: 1, reminded: 1 });
    expect(sent).toHaveLength(1);
    expect(sent[0].payload).toMatchObject({ title: "Your shift starts soon", body: "Breakfast crew", url: "/shifts", tag: `shift:${signup.id}` });

    expect(await remindUpcomingShifts()).toEqual({ checked: 0, reminded: 0 });
    expect(sent).toHaveLength(1);
  });

  it("leaves a later shift alone until it is within the hour", async () => {
    const fx = await createFixtures();
    await addDevice(fx.bob);
    await shiftAt(fx, 3 * HOUR);
    expect(await remindUpcomingShifts()).toEqual({ checked: 0, reminded: 0 });
    expect(sent).toEqual([]);
  });

  it("never reaches back at a shift that has already started", async () => {
    const fx = await createFixtures();
    await addDevice(fx.bob);
    await shiftAt(fx, -10 * 60 * 1000);
    expect(await remindUpcomingShifts()).toEqual({ checked: 0, reminded: 0 });
    expect(sent).toEqual([]);
  });

  it("skips a sign-up that was completed or whose series has been archived", async () => {
    const fx = await createFixtures();
    await addDevice(fx.bob);
    await shiftAt(fx, 20 * 60 * 1000, { status: "completed" });
    await shiftAt(fx, 20 * 60 * 1000, { archived: true });
    expect(await remindUpcomingShifts()).toEqual({ checked: 0, reminded: 0 });
    expect(sent).toEqual([]);
  });

  it("follows the member's own choice, and still marks it done so it isn't retried every five minutes", async () => {
    const fx = await createFixtures();
    await addDevice(fx.bob);
    await wantPush(fx.bob.id, "shift_starting_soon", false);
    const signup = await shiftAt(fx, 20 * 60 * 1000);

    expect(await remindUpcomingShifts()).toEqual({ checked: 1, reminded: 1 });
    expect(sent).toEqual([]);
    const [row] = await db.select().from(shiftSignup).where(eq(shiftSignup.id, signup.id));
    expect(row.remindedAt).not.toBeNull();
    expect(await remindUpcomingShifts()).toEqual({ checked: 0, reminded: 0 });
  });
});

