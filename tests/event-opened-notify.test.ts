import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { generateVAPIDKeys } from "web-push";
import { db } from "@/db";
import { community, memberIdentity, notificationPreference } from "@/db/schema";
import { registerPushSubscription } from "@/lib/notifications";
import { setPushTransportForTests } from "@/lib/notifications/push-send";
import { createCycle } from "@/lib/cycles";
import { createFixtures, resetDatabase } from "./helpers";

// docs/plans/getting-started-plan.md slice C: when an event opens, everyone but
// the person who opened it hears about it once, through `new_event`.

vi.mock("@/lib/mailer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/mailer")>();
  return { ...actual, sendEventOpenedEmail: vi.fn() };
});
import { sendEventOpenedEmail } from "@/lib/mailer";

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
  vi.mocked(sendEventOpenedEmail).mockClear();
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

// Push for `new_event` is off unless a member asks for it (the push plan's
// "the default is quiet"), so a device here also opts in.
async function addDevice(who: Fixtures["alice"]) {
  await db.insert(notificationPreference).values({ memberId: who.id, category: "new_event", channel: "push", enabled: true });
  const endpoint = `https://fcm.googleapis.com/fcm/send/${randomBytes(12).toString("hex")}`;
  await registerPushSubscription(
    who,
    { endpoint, keys: { p256dh: generateVAPIDKeys().publicKey, auth: randomBytes(16).toString("base64url") } },
    UA,
  );
  return endpoint;
}

async function setUp() {
  const fx = await createFixtures();
  await db.update(community).set({ cyclesEnabled: true }).where(eq(community.id, fx.community.id));
  for (const [id, email] of [
    [fx.alice.id, "alice@example.com"],
    [fx.bob.id, "bob@example.com"],
  ] as const) {
    await db.insert(memberIdentity).values({ memberId: id, provider: "magic_link", loginEmail: email });
  }
  return fx;
}

describe("an event opening", () => {
  it("rings and emails everyone but the person who opened it, pointing at the walkthrough", async () => {
    const fx = await setUp();
    const alicePhone = await addDevice(fx.alice);
    const bobPhone = await addDevice(fx.bob);

    const opened = await createCycle(fx.alice, {
      source: "blank",
      name: "Summer gathering",
      startDate: "2027-07-15",
      endDate: "2027-07-22",
    });

    expect(sent.map((s) => s.endpoint)).toEqual([bobPhone]);
    expect(sent.map((s) => s.endpoint)).not.toContain(alicePhone);
    expect(sent[0].payload).toMatchObject({
      title: "Summer gathering is open",
      body: "Are you coming (15 July – 22 July)? Say so, and pick something to do.",
      url: `/getting-started/event/${opened.id}`,
      tag: `event-opened:${opened.id}`,
    });

    expect(sendEventOpenedEmail).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendEventOpenedEmail).mock.calls[0]).toEqual([
      "bob@example.com",
      expect.objectContaining({
        eventName: "Summer gathering",
        dates: "15 July – 22 July",
        url: expect.stringMatching(new RegExp(`/getting-started/event/${opened.id}$`)),
      }),
    ]);
  });

  it("emails by default but rings only a member who asked, and follows each member's own settings", async () => {
    const fx = await setUp();
    // A device, but no push preference: the default for `new_event` is off.
    await registerPushSubscription(
      fx.bob,
      { endpoint: "https://fcm.googleapis.com/fcm/send/quiet", keys: { p256dh: generateVAPIDKeys().publicKey, auth: randomBytes(16).toString("base64url") } },
      UA,
    );
    await createCycle(fx.alice, { source: "blank", name: "Summer" });
    expect(sent).toHaveLength(0);
    expect(sendEventOpenedEmail).toHaveBeenCalledTimes(1);

    vi.mocked(sendEventOpenedEmail).mockClear();
    await db.insert(notificationPreference).values({ memberId: fx.bob.id, category: "new_event", channel: "email", enabled: false });

    await createCycle(fx.alice, { source: "blank", name: "Autumn", confirmed: true });

    expect(sent).toHaveLength(0);
    expect(sendEventOpenedEmail).not.toHaveBeenCalled();
  });

  it("is sent for a cloned event too, and says less when there are no dates", async () => {
    const fx = await setUp();
    const phone = await addDevice(fx.bob);
    await createCycle(fx.alice, { source: "blank", name: "First" });
    sent = [];

    const clone = await createCycle(fx.alice, { source: "clone_previous", name: "Second", confirmed: true });

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      endpoint: phone,
      payload: { title: "Second is open", body: "Are you coming? Say so, and pick something to do.", url: `/getting-started/event/${clone.id}` },
    });
  });
});
