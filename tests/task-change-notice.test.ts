import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { generateVAPIDKeys } from "web-push";
import { db } from "@/db";
import { settingsChange, task, taskAssignment, tier } from "@/db/schema";
import { registerPushSubscription } from "@/lib/notifications";
import { setPushTransportForTests } from "@/lib/notifications/push-send";
import { applyTaskGrantSelection } from "@/lib/grant-attach";
import { addPermissionGrant, copyPermissionGrants, removePermissionGrant } from "@/lib/permissions";
import { listTaskChanges } from "@/lib/task-change-notice";
import {
  addTaskDependency,
  createRequirement,
  deleteRequirement,
  removeTaskDependency,
  setTaskConfirmation,
  updateRequirement,
  updateTask,
} from "@/lib/tasks";
import { createFixtures, holdAdminsTask, insertMember, insertTask, resetDatabase } from "./helpers";

// Permissions overhaul §2.5: every grant change and structural edit is logged
// with its actor, and the task's holders hear about it once so they can push
// back. Real Postgres; only the push transport is substituted.

const keys = generateVAPIDKeys();
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const saved = { pub: process.env.VAPID_PUBLIC_KEY, priv: process.env.VAPID_PRIVATE_KEY, subject: process.env.VAPID_SUBJECT };

type Sent = { endpoint: string; payload: { title: string; body: string; url: string } };
let sent: Sent[];
const phones = new Map<string, string>();

beforeEach(async () => {
  await resetDatabase();
  process.env.VAPID_PUBLIC_KEY = keys.publicKey;
  process.env.VAPID_PRIVATE_KEY = keys.privateKey;
  process.env.VAPID_SUBJECT = "mailto:admin@orchard.test";
  sent = [];
  phones.clear();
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

async function addDevice(who: { id: string; communityId: string }) {
  const endpoint = `https://fcm.googleapis.com/fcm/send/${randomBytes(12).toString("hex")}`;
  await registerPushSubscription(
    who as never,
    { endpoint, keys: { p256dh: generateVAPIDKeys().publicKey, auth: randomBytes(16).toString("base64url") } },
    UA,
  );
  phones.set(who.id, endpoint);
}

// Alice and Bob really hold the task, Dave only shadows it, and Carol (the
// Admins holder who makes the changes) holds it too, to show the actor is not
// told about her own edit. Everyone has a phone.
async function setup() {
  const fx = await createFixtures();
  const carol = await insertMember(fx.community.id, "Carol");
  const dave = await insertMember(fx.community.id, "Dave");
  await holdAdminsTask(carol, fx.branch.id);
  const t = await insertTask(fx.community.id, fx.branch.id, fx.alice.id, { title: "Wash the pears", capacity: 4 });
  await db.insert(taskAssignment).values([
    { taskId: t.id, memberId: fx.alice.id },
    { taskId: t.id, memberId: fx.bob.id },
    { taskId: t.id, memberId: carol.id },
    { taskId: t.id, memberId: dave.id, isShadow: true },
  ]);
  for (const m of [fx.alice, fx.bob, carol, dave]) await addDevice(m);
  return { ...fx, carol, dave, task: t };
}

const toWho = () => sent.map((s) => s.endpoint).sort();
const holderPhones = (s: Awaited<ReturnType<typeof setup>>) => [phones.get(s.alice.id)!, phones.get(s.bob.id)!].sort();

async function logRows(taskId: string, entity: "permission_grant" | "task_structure") {
  return db
    .select()
    .from(settingsChange)
    .where(and(eq(settingsChange.entityId, taskId), eq(settingsChange.entity, entity)));
}

describe("a grant added to or removed from a task", () => {
  it("tells the holders once, not the actor or a shadow, and logs it against the task", async () => {
    const s = await setup();
    await addPermissionGrant(s.carol, "kitchen", s.task.id);

    expect(toWho()).toEqual(holderPhones(s));
    expect(sent).toHaveLength(2);
    expect(sent[0].payload.url).toBe(`/tasks/${s.task.id}`);
    expect(sent[0].payload.body).toContain("Carol (admin) added Kitchen access to this task");
    expect(sent[0].payload.body).toContain("talk to them or your coordination");

    const rows = await logRows(s.task.id, "permission_grant");
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.actorId === s.carol.id && r.action === "created")).toBe(true);

    sent = [];
    await removePermissionGrant(s.carol, "kitchen", s.task.id);
    expect(toWho()).toEqual(holderPhones(s));
    expect(sent[0].payload.body).toContain("removed Kitchen access from this task");
    expect((await logRows(s.task.id, "permission_grant")).some((r) => r.action === "deleted")).toBe(true);
  });

  it("says nothing when the grant was already there or was never there", async () => {
    const s = await setup();
    await addPermissionGrant(s.carol, "kitchen", s.task.id);
    sent = [];
    await addPermissionGrant(s.carol, "kitchen", s.task.id);
    await removePermissionGrant(s.carol, "recruitment", s.task.id);
    expect(sent).toEqual([]);
  });

  it("sends one notice for a whole selection, however many modules change", async () => {
    const s = await setup();
    const result = await applyTaskGrantSelection(s.carol, s.task.id, new Set(["kitchen", "feedback_review"]));
    expect([...result.added].sort()).toEqual(["feedback_review", "kitchen"]);
    expect(sent).toHaveLength(2); // two holders, one notice each
    expect(sent[0].payload.body).toMatch(/changed what this task grants: added .*Kitchen/);
    expect(sent[0].payload.body).toMatch(/Feedback/i);
  });

  it("respects a holder who turned the category off", async () => {
    const s = await setup();
    const { notificationPreference } = await import("@/db/schema");
    await db.insert(notificationPreference).values({ memberId: s.bob.id, category: "task_changed", channel: "push", enabled: false });
    await addPermissionGrant(s.carol, "kitchen", s.task.id);
    expect(toWho()).toEqual([phones.get(s.alice.id)!]);
  });
});

describe("a structural edit to a task", () => {
  it("is one notice and one log row per changed field", async () => {
    const s = await setup();
    await updateTask(s.carol, s.task.id, { critical: true, openness: "open" });

    expect(sent).toHaveLength(2);
    expect(toWho()).toEqual(holderPhones(s));
    expect(sent[0].payload.body).toContain("Carol (admin) changed this task:");
    expect(sent[0].payload.body).toContain("openness");
    expect(sent[0].payload.body).toContain("critical");

    const rows = await logRows(s.task.id, "task_structure");
    expect(rows.map((r) => r.field).sort()).toEqual(["critical", "openness"]);
    expect(rows.every((r) => r.actorId === s.carol.id)).toBe(true);
    expect(rows.find((r) => r.field === "critical")).toMatchObject({ oldValue: "no", newValue: "yes" });
  });

  it("is silent, and unlogged, when nothing structural changed", async () => {
    const s = await setup();
    await updateTask(s.carol, s.task.id, { critical: false, title: "Wash the pears well" });
    expect(sent).toEqual([]);
    expect(await logRows(s.task.id, "task_structure")).toEqual([]);
  });

  it("names the branch moved to, not its id", async () => {
    const s = await setup();
    const { branch } = await import("@/db/schema");
    const [veg] = await db.insert(branch).values({ communityId: s.community.id, name: "Veg" }).returning();
    await updateTask(s.carol, s.task.id, { branchId: veg.id });
    const [row] = await logRows(s.task.id, "task_structure");
    expect(row).toMatchObject({ field: "branch", oldValue: "Fruit", newValue: "Veg" });
  });
});

describe("the confirmation settings", () => {
  it("log one row per field and tell the holders once, and stay silent when unchanged", async () => {
    const s = await setup();
    await setTaskConfirmation(s.carol, s.task.id, { required: true, periodMonths: 6 });

    const rows = await logRows(s.task.id, "task_structure");
    expect(rows.map((r) => r.field).sort()).toEqual(["confirmationPeriodMonths", "confirmationRequired"]);
    expect(rows.find((r) => r.field === "confirmationRequired")).toMatchObject({
      actorId: s.carol.id,
      oldValue: "no",
      newValue: "yes",
    });
    expect(rows.find((r) => r.field === "confirmationPeriodMonths")).toMatchObject({
      oldValue: "the community default",
      newValue: "6 months",
    });
    expect(toWho()).toEqual(holderPhones(s));
    expect(sent).toHaveLength(2);
    expect(sent[0].payload.body).toContain("Carol (admin) changed this task:");
    expect(sent[0].payload.body).toContain("confirmation period from the community default to 6 months");

    sent = [];
    await setTaskConfirmation(s.carol, s.task.id, { required: true, periodMonths: 6 });
    expect(sent).toEqual([]);
    expect(await logRows(s.task.id, "task_structure")).toHaveLength(2);
  });
});

describe("requirements and dependencies", () => {
  it("tell the holders once and log the requirement by name", async () => {
    const s = await setup();
    const [food] = await db.insert(tier).values({ communityId: s.community.id, name: "Food safety" }).returning();
    const req = await createRequirement(s.carol, s.task.id, { type: "tier", value: { tierId: food.id } });

    expect(sent).toHaveLength(2);
    expect(sent[0].payload.body).toContain("Carol (admin) changed this task's requirements: added 'Food safety'");
    let rows = await logRows(s.task.id, "task_structure");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ field: "requirement", action: "created", newValue: "Food safety" });

    sent = [];
    await updateRequirement(s.carol, s.task.id, req.id, { value: { tierId: food.id } });
    expect(sent).toEqual([]); // resubmitted unchanged: nothing to say
    const [knives] = await db.insert(tier).values({ communityId: s.community.id, name: "Knife skills" }).returning();
    await updateRequirement(s.carol, s.task.id, req.id, { value: { tierId: knives.id } });
    expect(sent).toHaveLength(2);
    sent = [];
    await deleteRequirement(s.carol, s.task.id, req.id);
    expect(sent).toHaveLength(2);
    expect(sent[0].payload.body).toContain("removed 'Knife skills'");
    rows = await logRows(s.task.id, "task_structure");
    expect(rows.map((r) => r.action).sort()).toEqual(["created", "deleted", "updated"]);
  });

  it("log and tell about a dependency added and removed", async () => {
    const s = await setup();
    const other = await insertTask(s.community.id, s.branch.id, s.alice.id, { title: "Buy the pears" });
    await addTaskDependency(s.carol, s.task.id, other.id);
    expect(sent).toHaveLength(2);
    expect(sent[0].payload.body).toContain("changed this task's dependencies: added 'Buy the pears'");
    sent = [];
    await removeTaskDependency(s.carol, s.task.id, other.id);
    expect(sent[0].payload.body).toContain("removed 'Buy the pears'");
    const rows = await logRows(s.task.id, "task_structure");
    expect(rows.map((r) => `${r.field}:${r.action}`).sort()).toEqual(["dependency:created", "dependency:deleted"]);
  });

  it("do not tell anyone about requirements on a task that was just created", async () => {
    const s = await setup();
    await createRequirement(s.carol, s.task.id, { type: "custom", value: { flag: "has a ladder" } }, { skipCurationGate: true });
    expect(sent).toEqual([]);
    expect(await logRows(s.task.id, "task_structure")).toEqual([]);
  });
});

describe("the task's own history", () => {
  it("lists grant and structure changes as one event per save, newest first", async () => {
    const s = await setup();
    await addPermissionGrant(s.carol, "kitchen", s.task.id);
    await updateTask(s.carol, s.task.id, { critical: true });
    const events = await listTaskChanges(s.alice, s.task.id);
    expect(events).toHaveLength(2);
    expect(events[0].lines).toEqual(["whether it is critical from no to yes"]);
    expect(events[1].lines).toEqual(["added Kitchen access"]);
    expect(events[0].actorName).toBe("Carol");
  });

  it("does not show another task's changes", async () => {
    const s = await setup();
    const other = await insertTask(s.community.id, s.branch.id, s.alice.id, { title: "Other" });
    await addPermissionGrant(s.carol, "kitchen", other.id);
    expect(await listTaskChanges(s.alice, s.task.id)).toEqual([]);
    expect(await db.select().from(task).where(eq(task.id, other.id))).toHaveLength(1);
  });
});

describe("grants copied by a clone or a pack import", () => {
  it("are logged under the person who did it, and tell nobody (the copy has no holders)", async () => {
    const s = await setup();
    const copy = await insertTask(s.community.id, s.branch.id, s.alice.id, { title: "Wash the pears again" });
    await db.transaction((tx) => copyPermissionGrants(tx, s.community.id, new Map([[copy.id, ["kitchen"]]]), s.carol));
    const rows = await logRows(copy.id, "permission_grant");
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.actorId === s.carol.id && r.action === "created" && r.entityLabel === "Kitchen")).toBe(true);
    expect(sent).toEqual([]);
  });
});
