import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { generateVAPIDKeys } from "web-push";
import { db } from "@/db";
import { member, pushSubscription } from "@/db/schema";
import { AppError, ConflictError, NotFoundError } from "@/lib/errors";
import {
  getPushConfig,
  listPushDevices,
  registerPushSubscription,
  removePushSubscription,
  removePushSubscriptionByEndpoint,
} from "@/lib/notifications";
import {
  sendPushToMember,
  sendPushToSubscriptions,
  sendTestPush,
  setPushTransportForTests,
} from "@/lib/notifications/push-send";
import { createFixtures, resetDatabase } from "./helpers";

// Registration, ownership and delivery for web push, against the real database
// with only the network call substituted. docs/plans/push-notifications-plan.md
// (D3, D7, D8, D9). Whether a real device receives a real push is not something
// this suite can show; that is what the manual pass on real hardware is for.

type Fixtures = Awaited<ReturnType<typeof createFixtures>>;

const keys = generateVAPIDKeys();
const FCM = "https://fcm.googleapis.com/fcm/send/";

function subscriptionBody(overrides: Record<string, unknown> = {}) {
  return {
    endpoint: `${FCM}${randomBytes(12).toString("hex")}`,
    keys: { p256dh: generateVAPIDKeys().publicKey, auth: randomBytes(16).toString("base64url") },
    ...overrides,
  };
}

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

let fx: Fixtures;
const saved = { pub: process.env.VAPID_PUBLIC_KEY, priv: process.env.VAPID_PRIVATE_KEY, subject: process.env.VAPID_SUBJECT };

beforeEach(async () => {
  await resetDatabase();
  fx = await createFixtures();
  process.env.VAPID_PUBLIC_KEY = keys.publicKey;
  process.env.VAPID_PRIVATE_KEY = keys.privateKey;
  process.env.VAPID_SUBJECT = "mailto:admin@orchard.test";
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

async function register(actor: Fixtures["alice"], overrides: Record<string, unknown> = {}) {
  const body = subscriptionBody(overrides);
  const { id } = await registerPushSubscription(actor, body, UA);
  return { id, endpoint: body.endpoint as string };
}

describe("push configuration", () => {
  it("is off when either key is missing", () => {
    delete process.env.VAPID_PRIVATE_KEY;
    expect(getPushConfig()).toBeNull();
    process.env.VAPID_PRIVATE_KEY = keys.privateKey;
    delete process.env.VAPID_PUBLIC_KEY;
    expect(getPushConfig()).toBeNull();
  });

  it("uses an explicit subject, else the mail-from address, else an https APP_URL", () => {
    expect(getPushConfig()?.subject).toBe("mailto:admin@orchard.test");

    delete process.env.VAPID_SUBJECT;
    const from = process.env.SMTP_FROM;
    process.env.SMTP_FROM = "Orchard <hello@commons.example>";
    expect(getPushConfig()?.subject).toBe("mailto:hello@commons.example");

    process.env.SMTP_FROM = "Orchard <no-reply@example.com>";
    const url = process.env.APP_URL;
    process.env.APP_URL = "https://orchard.example.org/";
    expect(getPushConfig()?.subject).toBe("https://orchard.example.org");

    if (from === undefined) delete process.env.SMTP_FROM;
    else process.env.SMTP_FROM = from;
    if (url === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = url;
  });
});

describe("registerPushSubscription", () => {
  it("stores the device against the member with a label", async () => {
    const { id } = await register(fx.alice, { installed: true });
    const [row] = await db.select().from(pushSubscription).where(eq(pushSubscription.id, id));
    expect(row.memberId).toBe(fx.alice.id);
    expect(row.label).toBe("Windows · Home Screen app");
    expect(row.failureCount).toBe(0);
  });

  it("refuses when push isn't configured on this server", async () => {
    delete process.env.VAPID_PUBLIC_KEY;
    await expect(registerPushSubscription(fx.alice, subscriptionBody(), UA)).rejects.toBeInstanceOf(ConflictError);
  });

  it.each([
    ["plain http", "http://fcm.googleapis.com/fcm/send/abc"],
    ["a private address", "https://10.0.0.5/push"],
    ["cloud metadata", "https://169.254.169.254/latest/meta-data"],
    ["an unlisted host", "https://example.com/push"],
  ])("refuses an endpoint on %s, so the server is never aimed at it", async (_name, endpoint) => {
    await expect(registerPushSubscription(fx.alice, subscriptionBody({ endpoint }), UA)).rejects.toBeInstanceOf(AppError);
    expect(await db.select().from(pushSubscription)).toHaveLength(0);
  });

  it("refuses keys that aren't push keys", async () => {
    await expect(
      registerPushSubscription(fx.alice, subscriptionBody({ keys: { p256dh: "short", auth: "x" } }), UA),
    ).rejects.toThrow();
  });

  it("registering the same endpoint again is one row, not two", async () => {
    const { id, endpoint } = await register(fx.alice);
    const again = await registerPushSubscription(fx.alice, { endpoint, keys: subscriptionBody().keys }, UA);
    expect(again.id).toBe(id);
    expect(await db.select().from(pushSubscription)).toHaveLength(1);
  });

  // A browser hands the same subscription to whoever uses it next, so the
  // endpoint moves rather than staying with the previous member.
  it("moves a device to the member who registers it next", async () => {
    const { endpoint } = await register(fx.alice);
    await registerPushSubscription(fx.bob, { endpoint, keys: subscriptionBody().keys }, UA);

    const rows = await db.select().from(pushSubscription).where(eq(pushSubscription.endpoint, endpoint));
    expect(rows).toHaveLength(1);
    expect(rows[0].memberId).toBe(fx.bob.id);
    expect(await listPushDevices(fx.alice)).toHaveLength(0);
    expect(await listPushDevices(fx.bob)).toHaveLength(1);
  });

  it("registering clears a previous failure streak", async () => {
    const { id, endpoint } = await register(fx.alice);
    await db.update(pushSubscription).set({ failureCount: 4, lastError: "boom" }).where(eq(pushSubscription.id, id));
    await registerPushSubscription(fx.alice, { endpoint, keys: subscriptionBody().keys }, UA);
    const [row] = await db.select().from(pushSubscription).where(eq(pushSubscription.id, id));
    expect(row.failureCount).toBe(0);
    expect(row.lastError).toBeNull();
  });
});

describe("the device list", () => {
  it("shows a member only their own devices, newest first, and never an endpoint", async () => {
    const first = await register(fx.alice);
    const second = await register(fx.alice);
    await register(fx.bob);

    const devices = await listPushDevices(fx.alice);
    expect(devices.map((d) => d.id)).toEqual([second.id, first.id]);
    for (const device of devices) {
      expect(Object.keys(device).sort()).toEqual(["createdAt", "failing", "fingerprint", "id", "label", "lastUsedAt"]);
      expect(JSON.stringify(device)).not.toContain("fcm.googleapis.com");
    }
  });

  it("marks a device that has failed several sends in a row", async () => {
    const { id } = await register(fx.alice);
    await db.update(pushSubscription).set({ failureCount: 2 }).where(eq(pushSubscription.id, id));
    expect((await listPushDevices(fx.alice))[0].failing).toBe(false);
    await db.update(pushSubscription).set({ failureCount: 3 }).where(eq(pushSubscription.id, id));
    expect((await listPushDevices(fx.alice))[0].failing).toBe(true);
  });
});

describe("removing devices", () => {
  it("removes your own device by id", async () => {
    const { id } = await register(fx.alice);
    await removePushSubscription(fx.alice, id);
    expect(await listPushDevices(fx.alice)).toHaveLength(0);
  });

  it("answers another member's id exactly as it answers one that doesn't exist, and removes nothing", async () => {
    const { id } = await register(fx.alice);
    await expect(removePushSubscription(fx.bob, id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(removePushSubscription(fx.bob, "00000000-0000-0000-0000-000000000000")).rejects.toBeInstanceOf(NotFoundError);
    expect(await listPushDevices(fx.alice)).toHaveLength(1);
  });

  it("removes by endpoint for 'turn off here' and sign-out, quietly and only your own", async () => {
    const { endpoint } = await register(fx.alice);
    expect(await removePushSubscriptionByEndpoint(fx.bob, endpoint)).toBe(false);
    expect(await listPushDevices(fx.alice)).toHaveLength(1);
    expect(await removePushSubscriptionByEndpoint(fx.alice, endpoint)).toBe(true);
    expect(await removePushSubscriptionByEndpoint(fx.alice, endpoint)).toBe(false);
  });

  it("goes with the member", async () => {
    await register(fx.alice);
    await db.delete(member).where(eq(member.id, fx.alice.id));
    expect(await db.select().from(pushSubscription)).toHaveLength(0);
  });
});

describe("sending", () => {
  const message = { title: "Hello", body: "A line", url: "/tasks/1", tag: "t" };

  it("sends to every device a member has, with the payload and the VAPID details", async () => {
    await register(fx.alice);
    await register(fx.alice);
    await register(fx.bob);
    const transport = vi.fn(async () => undefined);
    setPushTransportForTests(transport);

    const result = await sendPushToMember(fx.alice.id, message);

    expect(result).toEqual({ sent: 2, removed: 0, failed: 0 });
    expect(transport).toHaveBeenCalledTimes(2);
    const [subscription, payload, config, options] = transport.mock.calls[0] as unknown as [
      { endpoint: string; keys: { p256dh: string; auth: string } },
      string,
      { publicKey: string; privateKey: string; subject: string },
      { ttlSeconds: number; urgency: string },
    ];
    expect(subscription.endpoint.startsWith(FCM)).toBe(true);
    expect(JSON.parse(payload)).toEqual({ title: "Hello", body: "A line", url: "/tasks/1", tag: "t" });
    expect(config).toEqual({ publicKey: keys.publicKey, privateKey: keys.privateKey, subject: "mailto:admin@orchard.test" });
    expect(options).toEqual({ ttlSeconds: 86_400, urgency: "normal" });
  });

  it("records a success", async () => {
    const { id } = await register(fx.alice);
    await db.update(pushSubscription).set({ failureCount: 2, lastError: "earlier" }).where(eq(pushSubscription.id, id));
    setPushTransportForTests(async () => undefined);
    await sendPushToMember(fx.alice.id, message);
    const [row] = await db.select().from(pushSubscription).where(eq(pushSubscription.id, id));
    expect(row.lastUsedAt).not.toBeNull();
    expect(row.failureCount).toBe(0);
    expect(row.lastError).toBeNull();
  });

  it.each([404, 410])("deletes a subscription the push service says is gone (%i)", async (statusCode) => {
    await register(fx.alice);
    setPushTransportForTests(async () => {
      throw Object.assign(new Error("gone"), { statusCode });
    });
    expect(await sendPushToMember(fx.alice.id, message)).toEqual({ sent: 0, removed: 1, failed: 0 });
    expect(await listPushDevices(fx.alice)).toHaveLength(0);
  });

  it("counts a transient failure without deleting, and never lets it reach the caller", async () => {
    const { id } = await register(fx.alice);
    setPushTransportForTests(async () => {
      throw Object.assign(new Error("unavailable"), { statusCode: 503 });
    });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await sendPushToMember(fx.alice.id, message)).toEqual({ sent: 0, removed: 0, failed: 1 });
    quiet.mockRestore();
    const [row] = await db.select().from(pushSubscription).where(eq(pushSubscription.id, id));
    expect(row.failureCount).toBe(1);
    expect(row.lastError).toBe("push service answered 503");
  });

  it("gives up on a device after five failures in a row", async () => {
    const { id } = await register(fx.alice);
    await db.update(pushSubscription).set({ failureCount: 4 }).where(eq(pushSubscription.id, id));
    setPushTransportForTests(async () => {
      throw new Error("network down");
    });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await sendPushToMember(fx.alice.id, message)).toEqual({ sent: 0, removed: 1, failed: 0 });
    quiet.mockRestore();
    expect(await db.select().from(pushSubscription)).toHaveLength(0);
  });

  it("one bad device doesn't stop the others", async () => {
    const good = await register(fx.alice);
    const bad = await register(fx.alice);
    setPushTransportForTests(async (subscription) => {
      if (subscription.endpoint === bad.endpoint) throw Object.assign(new Error("gone"), { statusCode: 410 });
    });
    expect(await sendPushToMember(fx.alice.id, message)).toEqual({ sent: 1, removed: 1, failed: 0 });
    const left = await listPushDevices(fx.alice);
    expect(left.map((d) => d.id)).toEqual([good.id]);
  });

  it("never logs the endpoint", async () => {
    const { endpoint } = await register(fx.alice);
    setPushTransportForTests(async () => {
      throw new Error("network down");
    });
    const logged: unknown[][] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...args) => void logged.push(args));
    await sendPushToMember(fx.alice.id, message);
    spy.mockRestore();
    expect(logged.length).toBeGreaterThan(0);
    expect(JSON.stringify(logged)).not.toContain(endpoint);
  });

  it("re-checks the host at send time: a row that no longer passes is removed, not called", async () => {
    const { id } = await register(fx.alice);
    await db
      .update(pushSubscription)
      .set({ endpoint: "https://internal.example/push" })
      .where(eq(pushSubscription.id, id));
    const transport = vi.fn(async () => undefined);
    setPushTransportForTests(transport);
    expect(await sendPushToMember(fx.alice.id, message)).toEqual({ sent: 0, removed: 1, failed: 0 });
    expect(transport).not.toHaveBeenCalled();
  });

  it("does nothing, and says so, when push isn't configured or there are no devices", async () => {
    await register(fx.alice);
    const transport = vi.fn(async () => undefined);
    setPushTransportForTests(transport);
    delete process.env.VAPID_PRIVATE_KEY;
    expect(await sendPushToMember(fx.alice.id, message)).toEqual({ sent: 0, removed: 0, failed: 0 });
    process.env.VAPID_PRIVATE_KEY = keys.privateKey;
    expect(await sendPushToMember(fx.bob.id, message)).toEqual({ sent: 0, removed: 0, failed: 0 });
    expect(await sendPushToSubscriptions([], message)).toEqual({ sent: 0, removed: 0, failed: 0 });
    expect(transport).not.toHaveBeenCalled();
  });
});

describe("sendTestPush", () => {
  it("sends one short-lived, high-urgency test to the named device and no other", async () => {
    const mine = await register(fx.alice);
    await register(fx.alice);
    const transport = vi.fn(async () => undefined);
    setPushTransportForTests(transport);

    const result = await sendTestPush(fx.alice, mine.endpoint);

    expect(result.sent).toBe(1);
    expect(transport).toHaveBeenCalledTimes(1);
    const [subscription, payload, , options] = transport.mock.calls[0] as unknown as [
      { endpoint: string },
      string,
      unknown,
      { ttlSeconds: number; urgency: string },
    ];
    expect(subscription.endpoint).toBe(mine.endpoint);
    expect(JSON.parse(payload).url).toBe("/profile/notifications");
    expect(options).toEqual({ ttlSeconds: 300, urgency: "high" });
  });

  it("will not test a device that belongs to someone else, and says nothing about whose it is", async () => {
    const { endpoint } = await register(fx.alice);
    const transport = vi.fn(async () => undefined);
    setPushTransportForTests(transport);
    await expect(sendTestPush(fx.bob, endpoint)).rejects.toBeInstanceOf(NotFoundError);
    expect(transport).not.toHaveBeenCalled();
  });

  it("says so when push isn't set up", async () => {
    const { endpoint } = await register(fx.alice);
    delete process.env.VAPID_PUBLIC_KEY;
    await expect(sendTestPush(fx.alice, endpoint)).rejects.toBeInstanceOf(ConflictError);
  });

  it("tells the member when the registration had expired and was removed", async () => {
    const { endpoint } = await register(fx.alice);
    setPushTransportForTests(async () => {
      throw Object.assign(new Error("gone"), { statusCode: 410 });
    });
    await expect(sendTestPush(fx.alice, endpoint)).rejects.toThrow(/expired and was removed/);
    expect(await listPushDevices(fx.alice)).toHaveLength(0);
  });

  it("tells the member when the push service didn't accept it", async () => {
    const { endpoint } = await register(fx.alice);
    setPushTransportForTests(async () => {
      throw Object.assign(new Error("unavailable"), { statusCode: 503 });
    });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(sendTestPush(fx.alice, endpoint)).rejects.toThrow(/didn't accept the test/);
    quiet.mockRestore();
  });
});
