import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { generateVAPIDKeys } from "web-push";
import { db } from "@/db";
import { member, memberIdentity, notificationPreference, pushSubscription } from "@/db/schema";
import {
  CATEGORIES,
  PUSH_PRESETS,
  applyPushPreset,
  getCategory,
  loadMemberPreferences,
  registerPushSubscription,
  resolveChannelsFor,
  saveMemberPreferences,
  type Matrix,
} from "@/lib/notifications";
import { notify } from "@/lib/notifications/dispatch";
import { setPushTransportForTests } from "@/lib/notifications/push-send";
import { createFixtures, resetDatabase } from "./helpers";

// Which members hear about something, and how: the catalogue's defaults, a
// member's own changes on top, the email switch, the lock-screen switch, and
// the fan-out itself, with only the network call substituted.
// docs/plans/push-notifications-plan.md (D4-D7).

type Fixtures = Awaited<ReturnType<typeof createFixtures>>;

const keys = generateVAPIDKeys();
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

let fx: Fixtures;
const saved = { pub: process.env.VAPID_PUBLIC_KEY, priv: process.env.VAPID_PRIVATE_KEY, subject: process.env.VAPID_SUBJECT };

type Sent = { endpoint: string; payload: { title: string; body: string; url: string; tag?: string } };
let sent: Sent[];

beforeEach(async () => {
  await resetDatabase();
  fx = await createFixtures();
  process.env.VAPID_PUBLIC_KEY = keys.publicKey;
  process.env.VAPID_PRIVATE_KEY = keys.privateKey;
  process.env.VAPID_SUBJECT = "mailto:admin@orchard.test";
  sent = [];
  setPushTransportForTests(async (subscription, payload) => {
    sent.push({ endpoint: subscription.endpoint, payload: JSON.parse(payload) });
  });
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

async function prefRows(memberId: string) {
  return db.select().from(notificationPreference).where(eq(notificationPreference.memberId, memberId));
}

const NOMINATION = getCategory("task_nomination")!;
const MESSAGE = getCategory("targeted_message")!;

const message = {
  title: "Alice sent a message",
  body: "Fruit picking on Sunday",
  url: "/messages",
  tag: "message:1",
};

describe("the catalogue", () => {
  it("has unique keys and a default for both channels", () => {
    const keys = CATEGORIES.map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const c of CATEGORIES) {
      expect(typeof c.defaults.push).toBe("boolean");
      expect(typeof c.defaults.email).toBe("boolean");
    }
  });

  it("keeps push thin by default: only something asked of you, or a shift you signed up for, rings a phone", () => {
    expect(
      CATEGORIES.filter((c) => c.defaults.push)
        .map((c) => c.key)
        .sort(),
    ).toEqual(
      [
        "task_nomination",
        "nomination_reminder",
        "join_request",
        "shift_starting_soon",
        "application_received",
        "support_request",
        "task_changed",
      ].sort(),
    );
  });

  it("never defaults email on for a category that has no email", () => {
    for (const c of CATEGORIES.filter((c) => c.noEmail)) expect(c.defaults.email).toBe(false);
  });

  it("makes the 'just the essentials' preset exactly what a member who touches nothing already has", async () => {
    await applyPushPreset(fx.alice.id, "essentials");
    const got = await loadMemberPreferences(fx.alice.id);
    for (const c of CATEGORIES) expect(got.matrix[c.key].push, c.key).toBe(c.defaults.push);
    expect(await prefRows(fx.alice.id)).toEqual([]);
  });
});

describe("resolving a member's channels", () => {
  it("uses the catalogue's defaults when the member has changed nothing", async () => {
    const got = await resolveChannelsFor([fx.alice.id], MESSAGE);
    expect(got.get(fx.alice.id)).toEqual({ push: false, email: true, hideDetails: false });
    expect((await resolveChannelsFor([fx.alice.id], NOMINATION)).get(fx.alice.id)).toMatchObject({ push: true, email: true });
  });

  it("applies a member's own row over the default, for that category only", async () => {
    await db.insert(notificationPreference).values({ memberId: fx.alice.id, category: "targeted_message", channel: "push", enabled: true });
    expect((await resolveChannelsFor([fx.alice.id], MESSAGE)).get(fx.alice.id)?.push).toBe(true);
    expect((await resolveChannelsFor([fx.alice.id], getCategory("community_announcement")!)).get(fx.alice.id)?.push).toBe(false);
    expect((await resolveChannelsFor([fx.bob.id], MESSAGE)).get(fx.bob.id)?.push).toBe(false);
  });

  it("turns every email category off with the email switch, whatever the rows say", async () => {
    await db.insert(notificationPreference).values({ memberId: fx.alice.id, category: "targeted_message", channel: "email", enabled: true });
    await db.update(member).set({ emailNotificationsEnabled: false }).where(eq(member.id, fx.alice.id));
    expect((await resolveChannelsFor([fx.alice.id], MESSAGE)).get(fx.alice.id)?.email).toBe(false);
  });

  it("still emails a category whose email is required, even with the switch off or a row saying no", async () => {
    await db.update(member).set({ emailNotificationsEnabled: false }).where(eq(member.id, fx.alice.id));
    await db.insert(notificationPreference).values({ memberId: fx.alice.id, category: "task_nomination", channel: "email", enabled: false });
    expect((await resolveChannelsFor([fx.alice.id], NOMINATION)).get(fx.alice.id)?.email).toBe(true);
  });

  it("does not let the email switch touch push", async () => {
    await db.update(member).set({ emailNotificationsEnabled: false }).where(eq(member.id, fx.alice.id));
    expect((await resolveChannelsFor([fx.alice.id], NOMINATION)).get(fx.alice.id)?.push).toBe(true);
  });

  it("reports the lock-screen switch, and resolves many members at once", async () => {
    await db.update(member).set({ hideNotificationDetails: true }).where(eq(member.id, fx.bob.id));
    const got = await resolveChannelsFor([fx.alice.id, fx.bob.id, fx.alice.id], MESSAGE);
    expect(got.size).toBe(2);
    expect(got.get(fx.alice.id)?.hideDetails).toBe(false);
    expect(got.get(fx.bob.id)?.hideDetails).toBe(true);
  });
});

describe("saving preferences", () => {
  const defaults = (): Matrix =>
    Object.fromEntries(CATEGORIES.map((c) => [c.key, { push: c.defaults.push, email: c.defaults.email }]));

  it("stores nothing for a member who saves exactly the defaults", async () => {
    await saveMemberPreferences(fx.alice.id, { matrix: defaults(), emailNotificationsEnabled: true, hideNotificationDetails: false });
    expect(await prefRows(fx.alice.id)).toEqual([]);
  });

  it("stores only what differs, and deletes the row when a choice goes back to the default", async () => {
    const matrix = defaults();
    matrix.targeted_message.push = true;
    matrix.community_announcement.email = false;
    await saveMemberPreferences(fx.alice.id, { matrix, emailNotificationsEnabled: true, hideNotificationDetails: false });
    expect((await prefRows(fx.alice.id)).map((r) => `${r.category}:${r.channel}:${r.enabled}`).sort()).toEqual([
      "community_announcement:email:false",
      "targeted_message:push:true",
    ]);

    matrix.targeted_message.push = false;
    await saveMemberPreferences(fx.alice.id, { matrix, emailNotificationsEnabled: true, hideNotificationDetails: false });
    expect((await prefRows(fx.alice.id)).map((r) => `${r.category}:${r.channel}`)).toEqual(["community_announcement:email"]);
  });

  it("changing a default later still moves a member who never touched it, and not one who did", async () => {
    // Bob chose "no push for a nomination"; Alice never chose anything.
    const matrix = defaults();
    matrix.task_nomination.push = false;
    await saveMemberPreferences(fx.bob.id, { matrix, emailNotificationsEnabled: true, hideNotificationDetails: false });
    expect((await resolveChannelsFor([fx.alice.id, fx.bob.id], NOMINATION)).get(fx.alice.id)?.push).toBe(true);
    expect((await resolveChannelsFor([fx.alice.id, fx.bob.id], NOMINATION)).get(fx.bob.id)?.push).toBe(false);
  });

  it("never writes or reports an email choice for a category that has no email", async () => {
    const matrix = defaults();
    matrix.shift_starting_soon.email = true;
    await saveMemberPreferences(fx.alice.id, { matrix, emailNotificationsEnabled: true, hideNotificationDetails: false });
    expect(await prefRows(fx.alice.id)).toEqual([]);
    expect((await loadMemberPreferences(fx.alice.id)).matrix.shift_starting_soon.email).toBe(false);
    expect((await resolveChannelsFor([fx.alice.id], getCategory("shift_starting_soon")!)).get(fx.alice.id)?.email).toBe(false);
  });

  it("never writes an email row for a category whose email is required", async () => {
    const matrix = defaults();
    matrix.task_nomination.email = false;
    await saveMemberPreferences(fx.alice.id, { matrix, emailNotificationsEnabled: true, hideNotificationDetails: false });
    expect(await prefRows(fx.alice.id)).toEqual([]);
    expect((await loadMemberPreferences(fx.alice.id)).matrix.task_nomination.email).toBe(true);
  });

  it("saves the two switches on the member, and reads them back", async () => {
    await saveMemberPreferences(fx.alice.id, { matrix: defaults(), emailNotificationsEnabled: false, hideNotificationDetails: true });
    const got = await loadMemberPreferences(fx.alice.id);
    expect(got.emailNotificationsEnabled).toBe(false);
    expect(got.hideNotificationDetails).toBe(true);
  });

  it("only ever touches the member it is given", async () => {
    const matrix = defaults();
    matrix.targeted_message.push = true;
    await saveMemberPreferences(fx.alice.id, { matrix, emailNotificationsEnabled: false, hideNotificationDetails: true });
    expect(await prefRows(fx.bob.id)).toEqual([]);
    const bob = await loadMemberPreferences(fx.bob.id);
    expect(bob.emailNotificationsEnabled).toBe(true);
    expect(bob.hideNotificationDetails).toBe(false);
  });

  it("ignores categories and channels the catalogue doesn't know", async () => {
    const matrix = { ...defaults(), made_up: { push: true, email: true } };
    await saveMemberPreferences(fx.alice.id, { matrix, emailNotificationsEnabled: true, hideNotificationDetails: false });
    expect(await prefRows(fx.alice.id)).toEqual([]);
  });
});

describe("push presets", () => {
  it("'just the essentials' rings for the asked-of-you, coming-up and recruitment groups and nothing else, leaving email and the switches alone", async () => {
    await db.insert(notificationPreference).values({ memberId: fx.alice.id, category: "targeted_message", channel: "push", enabled: true });
    await db.insert(notificationPreference).values({ memberId: fx.alice.id, category: "community_announcement", channel: "email", enabled: false });
    await db.update(member).set({ hideNotificationDetails: true }).where(eq(member.id, fx.alice.id));

    expect(await applyPushPreset(fx.alice.id, "essentials")).toBe(true);
    const got = await loadMemberPreferences(fx.alice.id);
    for (const c of CATEGORIES) expect(got.matrix[c.key].push).toBe(["asked", "soon", "recruitment"].includes(c.group));
    expect(got.matrix.community_announcement.email).toBe(false);
    expect(got.hideNotificationDetails).toBe(true);
  });

  it("'everything' and 'nothing' set every category", async () => {
    await applyPushPreset(fx.alice.id, "everything");
    expect(Object.values((await loadMemberPreferences(fx.alice.id)).matrix).every((c) => c.push)).toBe(true);
    await applyPushPreset(fx.alice.id, "nothing");
    expect(Object.values((await loadMemberPreferences(fx.alice.id)).matrix).some((c) => c.push)).toBe(false);
  });

  it("refuses a preset that doesn't exist, changing nothing", async () => {
    expect(await applyPushPreset(fx.alice.id, "everything-and-more")).toBe(false);
    expect(await prefRows(fx.alice.id)).toEqual([]);
  });

  it("has a preset for each of the four ways a member might want to start", () => {
    expect(PUSH_PRESETS.map((p) => p.key)).toEqual(["essentials", "messages", "everything", "nothing"]);
  });
});

describe("notify", () => {
  it("rings every device of a member who has push on, and only them", async () => {
    const aPhone = await addDevice(fx.alice);
    const aLaptop = await addDevice(fx.alice);
    await addDevice(fx.bob); // bob never asked to be rung for messages
    await db.insert(notificationPreference).values({ memberId: fx.alice.id, category: "targeted_message", channel: "push", enabled: true });

    const result = await notify({ category: "targeted_message", recipientIds: [fx.alice.id, fx.bob.id], push: message });

    expect(sent.map((s) => s.endpoint).sort()).toEqual([aPhone, aLaptop].sort());
    expect(sent[0].payload).toMatchObject({ title: message.title, body: message.body, url: "/messages", tag: "message:1" });
    expect(result.pushed).toBe(1);
  });

  it("never notifies the member who caused it", async () => {
    await addDevice(fx.alice);
    await giveEmail(fx.alice.id, "alice@example.com");
    const email = vi.fn();
    const result = await notify({ category: "task_nomination", recipientIds: [fx.alice.id], actorId: fx.alice.id, push: message, email });
    expect(sent).toEqual([]);
    expect(email).not.toHaveBeenCalled();
    expect(result).toMatchObject({ pushed: 0, emailed: 0 });
  });

  it("calls the email function with the address the member chose, once per member, for members with email on", async () => {
    await giveEmail(fx.alice.id, "alice@example.com");
    await giveEmail(fx.bob.id, "bob@example.com");
    await db.update(member).set({ emailNotificationsEnabled: false }).where(eq(member.id, fx.bob.id));
    const email = vi.fn().mockResolvedValue(undefined);

    const result = await notify({ category: "targeted_message", recipientIds: [fx.alice.id, fx.bob.id, fx.alice.id], push: message, email });

    expect(email.mock.calls.map((c) => c[0])).toEqual([{ memberId: fx.alice.id, address: "alice@example.com" }]);
    expect(result.emailed).toBe(1);
  });

  it("skips email for a member with no reachable address, without error", async () => {
    const email = vi.fn();
    await expect(notify({ category: "targeted_message", recipientIds: [fx.alice.id], push: message, email })).resolves.toMatchObject({ pushed: 0, emailed: 0 });
    expect(email).not.toHaveBeenCalled();
  });

  it("sends a nomination's email even to a member who turned email off", async () => {
    await giveEmail(fx.alice.id, "alice@example.com");
    await db.update(member).set({ emailNotificationsEnabled: false }).where(eq(member.id, fx.alice.id));
    const email = vi.fn().mockResolvedValue(undefined);
    await notify({ category: "task_nomination", recipientIds: [fx.alice.id], push: message, email });
    expect(email).toHaveBeenCalledTimes(1);
  });

  it("shows only that something needs attention when the member hides details", async () => {
    await addDevice(fx.alice);
    await db.update(member).set({ hideNotificationDetails: true }).where(eq(member.id, fx.alice.id));

    await notify({ category: "task_nomination", recipientIds: [fx.alice.id], push: { ...message, title: "Bob asked you to take Fix the water line", body: "Fix the water line", url: "/dashboard" } });

    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0].payload)).not.toContain("water");
    expect(JSON.stringify(sent[0].payload)).not.toContain("Bob");
    expect(sent[0].payload.title).toBe("Something needs your attention");
    // The page it opens is unchanged: only what is shown on a locked screen is hidden.
    expect(sent[0].payload.url).toBe("/dashboard");
  });

  it("always shows generic text for a category marked generic, whatever the member's own switch says", async () => {
    // No catalogue entry is generic yet (interviews, emergency access and mediation will be), so the
    // rule is exercised by flipping one entry for the length of this test.
    const category = getCategory("targeted_message")!;
    const before = category.lockScreen;
    (category as { lockScreen: string }).lockScreen = "generic";
    try {
      await addDevice(fx.alice);
      await db.insert(notificationPreference).values({ memberId: fx.alice.id, category: "targeted_message", channel: "push", enabled: true });
      await notify({ category: "targeted_message", recipientIds: [fx.alice.id], push: { ...message, title: "A report about Bob", body: "Details of the report" } });
      expect(sent).toHaveLength(1);
      expect(JSON.stringify(sent[0].payload)).not.toContain("Bob");
      expect(JSON.stringify(sent[0].payload)).not.toContain("report");
      expect(sent[0].payload.title).toBe("Something needs your attention");
    } finally {
      (category as { lockScreen: string }).lockScreen = before;
    }
  });

  it("does nothing on push, and doesn't touch the database for it, when keys aren't configured", async () => {
    await addDevice(fx.alice);
    delete process.env.VAPID_PRIVATE_KEY;
    const result = await notify({ category: "task_nomination", recipientIds: [fx.alice.id], push: message });
    expect(sent).toEqual([]);
    expect(result.pushed).toBe(0);
  });

  it("deletes a device the push service says is gone, and still reaches the member's other device", async () => {
    const gone = await addDevice(fx.alice);
    const live = await addDevice(fx.alice);
    setPushTransportForTests(async (subscription, payload) => {
      if (subscription.endpoint === gone) throw Object.assign(new Error("gone"), { statusCode: 410 });
      sent.push({ endpoint: subscription.endpoint, payload: JSON.parse(payload) });
    });

    const result = await notify({ category: "task_nomination", recipientIds: [fx.alice.id], push: message });

    expect(sent.map((s) => s.endpoint)).toEqual([live]);
    expect(result.pushed).toBe(1);
    const left = await db.select({ endpoint: pushSubscription.endpoint }).from(pushSubscription).where(eq(pushSubscription.memberId, fx.alice.id));
    expect(left.map((r) => r.endpoint)).toEqual([live]);
  });

  it("counts a transient failure against the device without deleting it", async () => {
    const flaky = await addDevice(fx.alice);
    setPushTransportForTests(async () => {
      throw Object.assign(new Error("push service unavailable"), { statusCode: 503 });
    });
    await notify({ category: "task_nomination", recipientIds: [fx.alice.id], push: message });
    const [row] = await db.select().from(pushSubscription).where(eq(pushSubscription.endpoint, flaky));
    expect(row.failureCount).toBe(1);
  });

  it("does not let a failing email stop the push, or another member's email", async () => {
    await addDevice(fx.alice);
    await giveEmail(fx.alice.id, "alice@example.com");
    await giveEmail(fx.bob.id, "bob@example.com");
    const email = vi.fn(async ({ memberId }: { memberId: string }) => {
      if (memberId === fx.alice.id) throw new Error("smtp down");
    });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await notify({ category: "task_nomination", recipientIds: [fx.alice.id, fx.bob.id], push: message, email });

    expect(email).toHaveBeenCalledTimes(2);
    expect(sent).toHaveLength(1);
    expect(result).toMatchObject({ pushed: 1, emailed: 1 });
    errors.mockRestore();
  });

  it("never throws, whatever goes wrong inside", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    // @ts-expect-error: a category that doesn't exist
    await expect(notify({ category: "not_a_category", recipientIds: [fx.alice.id], push: message })).resolves.toMatchObject({ pushed: 0, emailed: 0 });
    await expect(notify({ category: "task_nomination", recipientIds: [], push: message })).resolves.toMatchObject({ pushed: 0, emailed: 0 });
    errors.mockRestore();
  });

  it("leaves other members' rows alone when one member's preferences change", async () => {
    await addDevice(fx.bob);
    const matrix = Object.fromEntries(CATEGORIES.map((c) => [c.key, { push: false, email: c.defaults.email }]));
    await saveMemberPreferences(fx.alice.id, { matrix, emailNotificationsEnabled: true, hideNotificationDetails: false });
    await notify({ category: "task_nomination", recipientIds: [fx.alice.id, fx.bob.id], push: message });
    expect(sent).toHaveLength(1);
    const [row] = await db.select().from(pushSubscription).where(and(eq(pushSubscription.memberId, fx.bob.id)));
    expect(sent[0].endpoint).toBe(row.endpoint);
  });
});
