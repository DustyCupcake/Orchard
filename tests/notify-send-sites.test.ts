import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { generateVAPIDKeys } from "web-push";
import { db } from "@/db";
import { community, member, memberIdentity, notificationPreference } from "@/db/schema";
import { registerPushSubscription } from "@/lib/notifications";
import { setPushTransportForTests } from "@/lib/notifications/push-send";
import { notifyBackstopOfHardFlag } from "@/lib/backstop";
import { sendOutboundMessage } from "@/lib/messages";
import { runAccompaniments } from "@/lib/accompaniment";
import { admitArrival, createAdmissionArrival } from "@/lib/recruitment";
import { claimTask, nominateForTask } from "@/lib/tasks";
import { accompaniment } from "@/db/schema";
import { createFixtures, grantPermission, insertTask, resetDatabase, setLanes } from "./helpers";

// The five places Orchard already told a member something by email now go
// through notify(), so a member who has asked to be rung is rung, and a member
// who hasn't is not. These drive the real functions (not notify() directly)
// with the network call and the mailer substituted, to show each one is wired
// to the right category with the right words and page.
// docs/plans/push-notifications-plan.md (§5, §9 B).

vi.mock("@/lib/mailer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/mailer")>();
  return {
    ...actual,
    sendTaskNominationEmail: vi.fn(),
    sendOutboundMessageEmail: vi.fn(),
    sendBackstopHardFlagEmail: vi.fn(),
    sendAccompanierNamedEmail: vi.fn(),
  };
});
import {
  sendAccompanierNamedEmail,
  sendBackstopHardFlagEmail,
  sendOutboundMessageEmail,
  sendTaskNominationEmail,
} from "@/lib/mailer";

type Fixtures = Awaited<ReturnType<typeof createFixtures>>;
const keys = generateVAPIDKeys();
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const saved = { pub: process.env.VAPID_PUBLIC_KEY, priv: process.env.VAPID_PRIVATE_KEY, subject: process.env.VAPID_SUBJECT };

let sent: { endpoint: string; payload: { title: string; body: string; url: string; tag?: string } }[];

beforeEach(async () => {
  await resetDatabase();
  process.env.VAPID_PUBLIC_KEY = keys.publicKey;
  process.env.VAPID_PRIVATE_KEY = keys.privateKey;
  process.env.VAPID_SUBJECT = "mailto:admin@orchard.test";
  sent = [];
  setPushTransportForTests(async (subscription, payload) => {
    sent.push({ endpoint: subscription.endpoint, payload: JSON.parse(payload) });
  });
  for (const fn of [sendTaskNominationEmail, sendOutboundMessageEmail, sendBackstopHardFlagEmail, sendAccompanierNamedEmail]) {
    vi.mocked(fn).mockClear();
  }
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

async function addDevice(who: Fixtures["alice"]) {
  const endpoint = `https://fcm.googleapis.com/fcm/send/${randomBytes(12).toString("hex")}`;
  await registerPushSubscription(
    who,
    { endpoint, keys: { p256dh: generateVAPIDKeys().publicKey, auth: randomBytes(16).toString("base64url") } },
    UA,
  );
  return endpoint;
}

async function giveEmail(memberId: string, email: string) {
  await db.insert(memberIdentity).values({ memberId, provider: "magic_link", loginEmail: email });
}

async function wantPush(memberId: string, category: string) {
  await db.insert(notificationPreference).values({ memberId, category, channel: "push", enabled: true });
}

describe("a task nomination", () => {
  async function nominate() {
    const fx = await createFixtures();
    const coordTask = await insertTask(fx.community.id, fx.branch.id, fx.alice.id, { title: "Coordination" });
    await grantPermission(fx.community.id, "branch_coordination", coordTask.id);
    await claimTask(fx.alice, coordTask.id);
    const t = await insertTask(fx.community.id, fx.branch.id, fx.alice.id, { title: "Fix the water line" });
    return { fx, task: t };
  }

  it("rings the nominee's phone by default and still sends the email with its answers", async () => {
    const { fx, task: t } = await nominate();
    const phone = await addDevice(fx.bob);
    await giveEmail(fx.bob.id, "bob@example.com");

    await nominateForTask(fx.alice, t.id, { memberId: fx.bob.id }, "http://localhost:3000");

    expect(sent).toHaveLength(1);
    expect(sent[0].endpoint).toBe(phone);
    expect(sent[0].payload).toMatchObject({ title: "Alice thinks this is a fit for you", body: "Fix the water line", url: "/dashboard" });
    expect(sendTaskNominationEmail).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendTaskNominationEmail).mock.calls[0][0]).toBe("bob@example.com");
  });

  it("does not ring a nominee who has turned push off for it, but still emails", async () => {
    const { fx, task: t } = await nominate();
    await addDevice(fx.bob);
    await giveEmail(fx.bob.id, "bob@example.com");
    await db.insert(notificationPreference).values({ memberId: fx.bob.id, category: "task_nomination", channel: "push", enabled: false });

    await nominateForTask(fx.alice, t.id, { memberId: fx.bob.id }, "http://localhost:3000");

    expect(sent).toEqual([]);
    expect(sendTaskNominationEmail).toHaveBeenCalledTimes(1);
  });

  it("emails a nominee who has turned email off, as it always did: the reply window is running against them", async () => {
    const { fx, task: t } = await nominate();
    await giveEmail(fx.bob.id, "bob@example.com");
    await db.update(member).set({ emailNotificationsEnabled: false }).where(eq(member.id, fx.bob.id));

    await nominateForTask(fx.alice, t.id, { memberId: fx.bob.id }, "http://localhost:3000");

    expect(sendTaskNominationEmail).toHaveBeenCalledTimes(1);
  });

  it("still stands when the nominee can't be reached at all", async () => {
    const { fx, task: t } = await nominate();
    const result = await nominateForTask(fx.alice, t.id, { memberId: fx.bob.id }, "http://localhost:3000");
    expect(result.nomination.status).toBe("pending");
    expect(sent).toEqual([]);
    expect(sendTaskNominationEmail).not.toHaveBeenCalled();
  });
});

describe("a message", () => {
  async function setUp() {
    const fx = await createFixtures();
    const coord = await insertTask(fx.community.id, fx.branch.id, fx.alice.id, { title: "Coordination" });
    await grantPermission(fx.community.id, "branch_coordination", coord.id);
    await claimTask(fx.alice, coord.id);
    const roster = await insertTask(fx.community.id, fx.branch.id, fx.alice.id);
    await claimTask(fx.bob, roster.id);
    await giveEmail(fx.bob.id, "bob@example.com");
    return fx;
  }

  it("is a targeted message when sent to a branch: email by default, push only if asked for", async () => {
    const fx = await setUp();
    await addDevice(fx.bob);

    await sendOutboundMessage(fx.alice, { scope: "branch", branchId: fx.branch.id, subject: "Sunday picking", body: "Meet at nine." });
    expect(sent).toEqual([]);
    expect(sendOutboundMessageEmail).toHaveBeenCalledTimes(1);

    await wantPush(fx.bob.id, "targeted_message");
    await sendOutboundMessage(fx.alice, { scope: "branch", branchId: fx.branch.id, subject: "Sunday picking", body: "Meet at nine." });
    expect(sent).toHaveLength(1);
    expect(sent[0].payload).toMatchObject({ title: "Message from Alice", body: "Sunday picking", url: "/messages" });
    // The body of the message is not in the push: the page it opens has it.
    expect(JSON.stringify(sent[0].payload)).not.toContain("Meet at nine");
  });

  it("is a different category when it is a community announcement, so a member can want one and not the other", async () => {
    const fx = await setUp();
    await addDevice(fx.bob);
    await wantPush(fx.bob.id, "targeted_message"); // not announcements

    const announceTask = await insertTask(fx.community.id, fx.branch.id, fx.alice.id, { title: "Announcements" });
    await grantPermission(fx.community.id, "announcements", announceTask.id);
    await claimTask(fx.alice, announceTask.id);

    await sendOutboundMessage(fx.alice, { scope: "community", subject: "Gathering", body: "Saturday." });
    expect(sent).toEqual([]);

    await wantPush(fx.bob.id, "community_announcement");
    await sendOutboundMessage(fx.alice, { scope: "community", subject: "Gathering", body: "Saturday." });
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.title).toBe("Announcement from Alice");
  });

  it("does not email a member who has turned email off", async () => {
    const fx = await setUp();
    await db.update(member).set({ emailNotificationsEnabled: false }).where(eq(member.id, fx.bob.id));
    await sendOutboundMessage(fx.alice, { scope: "branch", branchId: fx.branch.id, subject: "Hi", body: "There" });
    expect(sendOutboundMessageEmail).not.toHaveBeenCalled();
  });
});

describe("a backstop hard flag", () => {
  async function backstop() {
    const fx = await createFixtures();
    const evergreen = await insertTask(fx.community.id, fx.branch.id, fx.bob.id, { title: "Evergreen backstop" });
    await grantPermission(fx.community.id, "backstop", evergreen.id);
    await claimTask(fx.alice, evergreen.id);
    const critical = await insertTask(fx.community.id, fx.branch.id, fx.bob.id, { title: "Fix the water line", critical: true });
    await giveEmail(fx.alice.id, "alice@example.com");
    return { fx, critical };
  }

  it("emails the backstop by default and rings them if they asked", async () => {
    const { fx, critical } = await backstop();
    await addDevice(fx.alice);

    await notifyBackstopOfHardFlag({ communityId: fx.community.id, cycleId: null, taskId: critical.id, taskTitle: critical.title });
    expect(sendBackstopHardFlagEmail).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([]);

    await wantPush(fx.alice.id, "backstop_hard_flag");
    await notifyBackstopOfHardFlag({ communityId: fx.community.id, cycleId: null, taskId: critical.id, taskTitle: critical.title });
    expect(sent).toHaveLength(1);
    expect(sent[0].payload).toMatchObject({ body: "Fix the water line", url: `/tasks/${critical.id}` });
  });

  it("is silent by email, as before, once the holder turns email off", async () => {
    const { fx, critical } = await backstop();
    await db.update(member).set({ emailNotificationsEnabled: false }).where(eq(member.id, fx.alice.id));
    await notifyBackstopOfHardFlag({ communityId: fx.community.id, cycleId: null, taskId: critical.id, taskTitle: critical.title });
    expect(sendBackstopHardFlagEmail).not.toHaveBeenCalled();
  });
});

describe("telling a new member who is accompanying them", () => {
  async function setUp() {
    const fx = await createFixtures();
    const { community: c, alice, bob, branch } = fx;
    await db.update(community).set({ modulesEnabled: ["recruitment"] }).where(eq(community.id, c.id));
    const recruitmentTask = await insertTask(c.id, branch.id, alice.id);
    await grantPermission(c.id, "recruitment", recruitmentTask.id);
    const [holder] = await db.select().from(member).where(eq(member.id, alice.id));
    await claimTask(holder, recruitmentTask.id);
    const [lane] = await setLanes(c.id, [{ name: "Open", kind: "public" }]);
    const { arrival } = await createAdmissionArrival({ communityId: c.id, cycleId: null, email: "dana@example.com", name: "Dana", lane, route: "application" });
    const result = await admitArrival(arrival.id, { notify: false });
    const [acc] = await db.select().from(accompaniment).where(eq(accompaniment.memberId, result.memberId!));
    const [bobRow] = await db.select().from(member).where(eq(member.id, bob.id));
    await claimTask(bobRow, acc.taskId);
    const [dana] = await db.select().from(member).where(eq(member.id, result.memberId!));
    return { dana };
  }

  it("emails them by default, and rings them if they asked, once", async () => {
    const { dana } = await setUp();
    await addDevice(dana);
    await wantPush(dana.id, "accompanier_named");

    await runAccompaniments();
    await runAccompaniments();

    expect(sendAccompanierNamedEmail).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(1);
    expect(sent[0].payload).toMatchObject({ title: "Bob is accompanying you", url: "/dashboard" });
  });

  it("does neither for a member who has turned email off and not asked to be rung", async () => {
    const { dana } = await setUp();
    await db.update(member).set({ emailNotificationsEnabled: false }).where(eq(member.id, dana.id));
    await addDevice(dana);
    await runAccompaniments();
    expect(sendAccompanierNamedEmail).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });
});
