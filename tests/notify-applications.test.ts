import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { generateVAPIDKeys } from "web-push";
import { db } from "@/db";
import { community, member, notificationPreference, recruitmentSubscription, task } from "@/db/schema";
import { registerPushSubscription } from "@/lib/notifications";
import { setPushTransportForTests } from "@/lib/notifications/push-send";
import { updateCommunity } from "@/lib/settings";
import { createForm } from "@/lib/forms";
import type { CreateFormInput } from "@/lib/forms";
import { claimTask } from "@/lib/tasks";
import { submitRecruitmentApplication } from "@/lib/recruitment";
import { createFixtures, grantPermission, resetDatabase, withApplicationOnlyLanes } from "./helpers";

// The spec: "On submission, everyone subscribed to recruitment notifications is
// alerted with a link." That was only ever a flag on the recruitment page; it now
// also rings a subscriber's phone, and the task holders' too. It says that an
// application is waiting and nothing about who it is from.
// docs/plans/push-notifications-plan.md (§14).

type MemberRow = typeof member.$inferSelect;
const keys = generateVAPIDKeys();
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const saved = { pub: process.env.VAPID_PUBLIC_KEY, priv: process.env.VAPID_PRIVATE_KEY, subject: process.env.VAPID_SUBJECT };

const fields: CreateFormInput["fields"] = [
  { key: "name", label: "Name", responseType: "text", required: true, isNameField: true },
  { key: "email", label: "Email", responseType: "text", required: true, isEmailField: true },
];

type Pushed = { endpoint: string; payload: { title: string; body: string; url: string; tag?: string } };
let sent: Pushed[];
const devices = new Map<string, string>();

beforeEach(async () => {
  await resetDatabase();
  process.env.VAPID_PUBLIC_KEY = keys.publicKey;
  process.env.VAPID_PRIVATE_KEY = keys.privateKey;
  process.env.VAPID_SUBJECT = "mailto:admin@orchard.test";
  sent = [];
  devices.clear();
  setPushTransportForTests(async (subscription, payload) => {
    sent.push({ endpoint: subscription.endpoint, payload: JSON.parse(payload) });
  });
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  setPushTransportForTests(null);
  vi.restoreAllMocks();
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
}

const recipients = () => sent.map((s) => [...devices].find(([, ep]) => ep === s.endpoint)?.[0]).sort();

async function setUp() {
  const fx = await createFixtures();
  const [row] = await db.select().from(community).where(eq(community.id, fx.community.id));
  await db.update(community).set({ modulesEnabled: [...row.modulesEnabled, "recruitment"] }).where(eq(community.id, fx.community.id));
  await withApplicationOnlyLanes(fx.community.id);
  const form = await createForm(fx.alice, { title: "Application", fields });
  await updateCommunity(fx.alice, { recruitmentApplicationFormId: form.id });
  const t = (
    await db
      .insert(task)
      .values({
        communityId: fx.community.id,
        branchId: fx.branch.id,
        title: "Recruitment",
        effort: "one_off",
        effortMagnitude: { duration: "few_hours" },
        createdBy: fx.alice.id,
      })
      .returning()
  )[0];
  await grantPermission(fx.community.id, "recruitment", t.id);
  const [alice] = await db.select().from(member).where(eq(member.id, fx.alice.id));
  await claimTask(alice, t.id);
  return { fx, alice };
}

const apply = (communityId: string) =>
  submitRecruitmentApplication(communityId, { values: { name: "Dana Applicant", email: "dana@example.com" } });

describe("a new application", () => {
  it("rings the recruitment task holder and every subscriber, and nobody else", async () => {
    const { fx, alice } = await setUp();
    await db.insert(recruitmentSubscription).values({ memberId: fx.bob.id, active: true });
    const [carol] = await db.insert(member).values({ communityId: fx.community.id, name: "Carol" }).returning();
    for (const m of [alice, fx.bob, carol]) await addDevice(m);

    await apply(fx.community.id);

    expect(recipients()).toEqual([alice.id, fx.bob.id].sort());
    expect(sent[0].payload).toMatchObject({ title: "A new application is waiting", url: "/recruitment" });
  });

  it("says that one is waiting and nothing about who it is from or what they wrote", async () => {
    const { alice } = await setUp();
    await addDevice(alice);
    await apply(alice.communityId);
    const text = JSON.stringify(sent[0].payload);
    expect(text).not.toContain("Dana");
    expect(text).not.toContain("example.com");
  });

  it("does not ring a member whose subscription is switched off", async () => {
    const { fx } = await setUp();
    await db.insert(recruitmentSubscription).values({ memberId: fx.bob.id, active: false });
    await addDevice(fx.bob);
    await apply(fx.community.id);
    expect(sent).toEqual([]);
  });

  it("follows each recipient's own choice", async () => {
    const { fx, alice } = await setUp();
    await addDevice(alice);
    await db.insert(notificationPreference).values({ memberId: alice.id, category: "application_received", channel: "push", enabled: false });
    await apply(fx.community.id);
    expect(sent).toEqual([]);
  });

  it("still stores the application when nobody can be rung", async () => {
    const { fx } = await setUp();
    const created = await apply(fx.community.id);
    expect(created.formResponse.id).toBeTruthy();
    expect(sent).toEqual([]);
  });
});
