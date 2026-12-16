import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { and, eq, isNull, sql } from "drizzle-orm";
import { generateVAPIDKeys } from "web-push";
import { db } from "@/db";
import {
  agentToken,
  community,
  cycle,
  mcpCallLog,
  notificationPreference,
  openPermissionGrant,
  phase,
  requirement,
  settingsChange,
  task,
  taskAssignment,
  taskDependency,
  taskMilestone,
} from "@/db/schema";
import { authoringToolsAreRegistered, runAuthoringNoticeJob, tellAuthoringTokenHolders } from "@/lib/agents/authoring-notice";
import { describeCurationForMember, resolveCurationSummary } from "@/lib/agents/reads/curation";
import { createAgentToken } from "@/lib/agents/tokens";
import { registerPushSubscription } from "@/lib/notifications";
import { setPushTransportForTests } from "@/lib/notifications/push-send";
import { TOOLS } from "@/lib/mcp/registry";
import { listTaskChanges } from "@/lib/task-change-notice";
import {
  addTaskDependency,
  createRequirement,
  createTask,
  createTaskMilestone,
  removeTaskDependency,
  splitSubtask,
  updateTask,
} from "@/lib/tasks";
import { ConflictError, NotFoundError } from "@/lib/errors";
import { createFixtures, holdAdminsTask, holdGrantTask, insertMember, insertTask, resetDatabase } from "./helpers";
import { agentFixtures, callTool, connect } from "./mcp-helpers";

// docs/plans/mcp-interface-plan.md §9 S4a: the groundwork under the task-writing
// tools. What it adds to the lib (a transaction handle on the creation functions
// and `viaTokenId` on the writes), the migration (task and settings_change
// provenance, the idempotency index, the notice flag), the one notice owed to
// existing write tokens, and the two meta tools' additions. Real Postgres. The
// existing task suites, which pass unchanged, are what show the default
// behaviour did not move.

const ONE_OFF = { effort: "one_off" as const, effortMagnitude: { duration: "few_hours" } };

async function token(owner: { id: string; communityId: string }, label = "agent", writeAreas: "tasks"[] = ["tasks"]) {
  const [communityRow] = await db.select().from(community).where(eq(community.id, owner.communityId));
  // Direct insert: createAgentToken needs the community to say Read and write,
  // which most of these tests have no reason to set up.
  const [row] = await db
    .insert(agentToken)
    .values({
      communityId: owner.communityId,
      memberId: owner.id,
      label,
      tokenHash: randomBytes(16).toString("hex"),
      prefix: "ab12",
      scopes: writeAreas.length > 0 ? ["tasks:read", "tasks:write"] : ["tasks:read"],
      expiresAt: new Date(Date.now() + 86_400_000),
      acknowledgedNoticeVersion: communityRow.agentNoticeVersion,
    })
    .returning();
  return row;
}

describe("the creation functions can write inside a caller's transaction", () => {
  beforeEach(resetDatabase);

  it("a task, a requirement, a milestone and a dependency made together in one transaction all land", async () => {
    const fx = await createFixtures();
    const [event] = await db
      .insert(cycle)
      .values({ communityId: fx.community.id, name: "Summer", status: "active", startDate: "2027-06-01", endDate: "2027-06-30" })
      .returning();
    const [build] = await db.insert(phase).values({ cycleId: event.id, name: "Build", order: 1, startDate: "2027-06-01", endDate: "2027-06-10" }).returning();
    const existing = await insertTask(fx.community.id, fx.branch.id, fx.alice.id, { title: "Existing" });

    const made = await db.transaction(async (tx) => {
      const executor = tx;
      const opts = { skipCurationGate: true, executor };
      const a = await createTask(fx.alice, { branchId: fx.branch.id, cycleId: event.id, phaseId: build.id, title: "A", ...ONE_OFF }, undefined, opts);
      const b = await createTask(fx.alice, { branchId: fx.branch.id, title: "B", ...ONE_OFF }, undefined, opts);
      // Everything below is about a task that exists only in this uncommitted transaction.
      await createRequirement(fx.alice, a.id, { type: "custom", value: { flag: "forklift" } }, opts);
      await createTaskMilestone(
        fx.alice,
        a.id,
        { label: "Gear on site", date: { type: "relative", date: "2027-06-05", parent: "phase" }, isDeadline: true },
        { executor },
      );
      await addTaskDependency(fx.alice, b.id, a.id, opts);
      await addTaskDependency(fx.alice, a.id, existing.id, opts);
      return { a, b };
    });

    expect((await db.select().from(requirement).where(eq(requirement.taskId, made.a.id))).map((r) => r.value)).toEqual([{ flag: "forklift" }]);
    const [milestone] = await db.select().from(taskMilestone).where(eq(taskMilestone.taskId, made.a.id));
    expect(milestone).toMatchObject({ label: "Gear on site", dateType: "relative", parentType: "phase", isDeadline: true });
    expect((await db.select().from(taskDependency)).map((d) => `${d.taskId}>${d.dependsOnTaskId}`).sort()).toEqual(
      [`${made.b.id}>${made.a.id}`, `${made.a.id}>${existing.id}`].sort(),
    );
  });

  it("a failure partway through writes none of it", async () => {
    const fx = await createFixtures();
    const before = (await db.select().from(task)).length;
    await expect(
      db.transaction(async (tx) => {
        const opts = { skipCurationGate: true, executor: tx };
        const a = await createTask(fx.alice, { branchId: fx.branch.id, title: "A", ...ONE_OFF }, undefined, opts);
        const b = await createTask(fx.alice, { branchId: fx.branch.id, title: "B", ...ONE_OFF }, undefined, opts);
        await createRequirement(fx.alice, a.id, { type: "custom", value: { flag: "x" } }, opts);
        await addTaskDependency(fx.alice, b.id, a.id, opts);
        // The last write of the graph is refused: a loop.
        await addTaskDependency(fx.alice, a.id, b.id, opts);
      }),
    ).rejects.toThrow(ConflictError);
    expect(await db.select().from(task)).toHaveLength(before);
    expect(await db.select().from(requirement)).toHaveLength(0);
    expect(await db.select().from(taskDependency)).toHaveLength(0);
  });

  it("the reads use the caller's transaction: without it, a task made in the same transaction cannot be found", async () => {
    const fx = await createFixtures();
    await db.transaction(async (tx) => {
      const a = await createTask(fx.alice, { branchId: fx.branch.id, title: "A", ...ONE_OFF }, undefined, { skipCurationGate: true, executor: tx });
      // The global connection cannot see it yet: that is the failure the executor exists to remove.
      await expect(createRequirement(fx.alice, a.id, { type: "custom", value: { flag: "x" } }, { skipCurationGate: true })).rejects.toThrow(NotFoundError);
      await expect(createTaskMilestone(fx.alice, a.id, { label: "m", date: { type: "absolute", date: "2027-01-01" } })).rejects.toThrow(NotFoundError);
    });
  });

  it("a plain call (no executor) behaves as before: it writes at once, on the global connection", async () => {
    const fx = await createFixtures();
    const a = await createTask(fx.alice, { branchId: fx.branch.id, title: "A", ...ONE_OFF }, undefined, { skipCurationGate: true });
    const b = await createTask(fx.alice, { branchId: fx.branch.id, title: "B", ...ONE_OFF }, undefined, { skipCurationGate: true });
    await createRequirement(fx.alice, a.id, { type: "custom", value: { flag: "x" } }, { skipCurationGate: true });
    await addTaskDependency(fx.alice, a.id, b.id, { skipCurationGate: true });
    await createTaskMilestone(fx.alice, a.id, { label: "m", date: { type: "absolute", date: "2027-01-01" } });
    expect(await db.select().from(taskDependency)).toHaveLength(1);
    expect(await db.select().from(taskMilestone)).toHaveLength(1);
  });
});

describe("provenance: which token made or changed a task", () => {
  beforeEach(resetDatabase);

  it("createTask stamps the token on the task, and leaves every other task unmarked", async () => {
    const fx = await createFixtures();
    const t = await token(fx.alice);
    const marked = await createTask(fx.alice, { branchId: fx.branch.id, title: "By agent", ...ONE_OFF }, undefined, { skipCurationGate: true, viaTokenId: t.id });
    const plain = await createTask(fx.alice, { branchId: fx.branch.id, title: "By hand", ...ONE_OFF }, undefined, { skipCurationGate: true });
    expect(marked.createdViaTokenId).toBe(t.id);
    expect(plain.createdViaTokenId).toBeNull();
    expect(marked.createdBy).toBe(fx.alice.id);
  });

  it("splitSubtask passes the token to the subtask it creates", async () => {
    const fx = await createFixtures();
    const t = await token(fx.alice);
    const parent = await insertTask(fx.community.id, fx.branch.id, fx.alice.id, { title: "Parent" });
    await db.insert(taskAssignment).values({ taskId: parent.id, memberId: fx.alice.id });
    const sub = await splitSubtask(fx.alice, parent.id, { title: "Part", ...ONE_OFF }, { viaTokenId: t.id });
    expect(sub.createdViaTokenId).toBe(t.id);
    expect((await splitSubtask(fx.alice, parent.id, { title: "Part two", ...ONE_OFF })).createdViaTokenId).toBeNull();
  });

  it("the token's deletion unmarks the task and does not block", async () => {
    const fx = await createFixtures();
    const t = await token(fx.alice);
    const marked = await createTask(fx.alice, { branchId: fx.branch.id, title: "By agent", ...ONE_OFF }, undefined, { skipCurationGate: true, viaTokenId: t.id });
    await db.delete(agentToken).where(eq(agentToken.id, t.id));
    const [row] = await db.select().from(task).where(eq(task.id, marked.id));
    expect(row.createdViaTokenId).toBeNull();
  });

  // The setup the "Changes" list needs: Carol holds Admins, so Alice and Bob are
  // ordinary; Alice curates Fruit and holds the task, Bob holds it too.
  async function curatedTask() {
    const fx = await createFixtures();
    const carol = await insertMember(fx.community.id, "Carol");
    await holdAdminsTask(carol, fx.branch.id);
    await holdGrantTask(fx.alice, fx.branch.id, "task_curation");
    const t = await insertTask(fx.community.id, fx.branch.id, carol.id, { title: "Wash the pears", capacity: 3 });
    await db.insert(taskAssignment).values({ taskId: t.id, memberId: fx.bob.id });
    return { ...fx, carol, t };
  }

  it("a structural edit through a token marks its log rows, and the Changes list says so", async () => {
    const s = await curatedTask();
    const conn = await token(s.alice, "kitchen helper");
    await updateTask(s.alice, s.t.id, { critical: true }, { viaTokenId: conn.id });
    await updateTask(s.alice, s.t.id, { critical: false }); // the same member, by hand
    const rows = await db.select().from(settingsChange).where(and(eq(settingsChange.entityId, s.t.id), eq(settingsChange.entity, "task_structure")));
    expect(rows.map((r) => r.viaTokenId).sort()).toEqual([conn.id, null].sort());

    const events = await listTaskChanges(s.alice, s.t.id);
    expect(events).toHaveLength(2);
    const [byHand, viaAgent] = [events.find((e) => e.viaAgentLabel === null), events.find((e) => e.viaAgentLabel !== null)];
    expect(viaAgent?.viaAgentLabel).toBe("kitchen helper");
    expect(viaAgent?.actorName).toBe("Alice");
    expect(byHand?.lines).toEqual(["whether it is critical from yes to no"]);
  });

  it("requirement and dependency writes mark their log rows too, and removing a dependency does", async () => {
    const s = await curatedTask();
    const conn = await token(s.alice);
    const other = await insertTask(s.community.id, s.branch.id, s.carol.id, { title: "Other" });
    await createRequirement(s.alice, s.t.id, { type: "custom", value: { flag: "ladder" } }, { viaTokenId: conn.id });
    await addTaskDependency(s.alice, s.t.id, other.id, { viaTokenId: conn.id });
    await removeTaskDependency(s.alice, s.t.id, other.id, { viaTokenId: conn.id });
    const rows = await db.select().from(settingsChange).where(eq(settingsChange.entityId, s.t.id));
    expect(rows.map((r) => `${r.field}:${r.action}`).sort()).toEqual(["dependency:created", "dependency:deleted", "requirement:created"]);
    for (const r of rows) expect(r.viaTokenId).toBe(conn.id);
  });

  it("an edit made without a token is unmarked everywhere (the web UI's path)", async () => {
    const s = await curatedTask();
    await updateTask(s.alice, s.t.id, { critical: true });
    await createRequirement(s.alice, s.t.id, { type: "custom", value: { flag: "ladder" } });
    const rows = await db.select().from(settingsChange).where(eq(settingsChange.entityId, s.t.id));
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.viaTokenId).toBeNull();
    for (const e of await listTaskChanges(s.alice, s.t.id)) expect(e.viaAgentLabel).toBeNull();
  });
});

describe("the holders' notice says an agent made the change", () => {
  const keys = generateVAPIDKeys();
  const saved = { pub: process.env.VAPID_PUBLIC_KEY, priv: process.env.VAPID_PRIVATE_KEY, subject: process.env.VAPID_SUBJECT };
  let sent: { title: string; body: string }[];

  beforeEach(async () => {
    await resetDatabase();
    process.env.VAPID_PUBLIC_KEY = keys.publicKey;
    process.env.VAPID_PRIVATE_KEY = keys.privateKey;
    process.env.VAPID_SUBJECT = "mailto:admin@orchard.test";
    sent = [];
    setPushTransportForTests(async (_subscription, payload) => {
      sent.push(JSON.parse(payload));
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
    await registerPushSubscription(
      who as never,
      { endpoint: `https://fcm.googleapis.com/fcm/send/${randomBytes(12).toString("hex")}`, keys: { p256dh: generateVAPIDKeys().publicKey, auth: randomBytes(16).toString("base64url") } },
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    );
  }

  it("names the agent when one made the edit, and not when the member did", async () => {
    const fx = await createFixtures();
    const carol = await insertMember(fx.community.id, "Carol");
    await holdAdminsTask(carol, fx.branch.id);
    await holdGrantTask(fx.alice, fx.branch.id, "task_curation");
    const t = await insertTask(fx.community.id, fx.branch.id, carol.id, { title: "Wash the pears" });
    await db.insert(taskAssignment).values({ taskId: t.id, memberId: fx.bob.id });
    await addDevice(fx.bob);
    const conn = await token(fx.alice);

    await updateTask(fx.alice, t.id, { critical: true }, { viaTokenId: conn.id });
    await updateTask(fx.alice, t.id, { critical: false });
    expect(sent).toHaveLength(2);
    expect(sent[0].body).toContain("through an agent");
    expect(sent[1].body).not.toContain("through an agent");
  });
});

describe("migration 0148", () => {
  beforeEach(resetDatabase);

  it("two calls with the same key cannot both be recorded for one token, but other tokens and keyless calls can", async () => {
    const fx = await createFixtures();
    const a = await token(fx.alice, "a");
    const b = await token(fx.alice, "b");
    const row = (tokenId: string, key: string | null) => ({ tokenId, memberId: fx.alice.id, tool: "create_task", isWrite: true, outcome: "ok" as const, idempotencyKey: key });
    await db.insert(mcpCallLog).values(row(a.id, "kitchen-1"));
    await expect(db.insert(mcpCallLog).values(row(a.id, "kitchen-1"))).rejects.toThrow();
    await db.insert(mcpCallLog).values([row(a.id, "kitchen-2"), row(b.id, "kitchen-1"), row(a.id, null), row(a.id, null)]);
    expect(await db.select().from(mcpCallLog)).toHaveLength(5);
  });

  it("the data step marks the live tasks:write tokens that exist, and none other", async () => {
    const fx = await createFixtures();
    const writer = await token(fx.alice, "writer");
    const reader = await token(fx.alice, "reader", []);
    const revoked = await token(fx.bob, "revoked");
    await db.update(agentToken).set({ revokedAt: new Date() }).where(eq(agentToken.id, revoked.id));
    const expired = await token(fx.bob, "expired");
    await db.update(agentToken).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(agentToken.id, expired.id));
    expect((await db.select().from(agentToken).where(eq(agentToken.authoringNoticePending, true)))).toHaveLength(0);

    // Run the migration's own UPDATE, from the file, over rows that now exist.
    const migration = readFileSync("drizzle/0148_mcp_task_authoring.sql", "utf8");
    const update = migration.split("--> statement-breakpoint").map((s) => s.trim()).find((s) => /UPDATE "agent_token"/.test(s));
    expect(update).toBeDefined();
    await db.execute(sql.raw(update!.split("\n").filter((l) => !l.startsWith("--")).join("\n")));

    const pending = (await db.select().from(agentToken).where(eq(agentToken.authoringNoticePending, true))).map((t) => t.label);
    expect(pending).toEqual(["writer"]);
    expect(writer.id).not.toBe(reader.id);
  });

  it("a token made through the app afterwards is never marked", async () => {
    const f = await agentFixtures({ agentAccess: "read_write", agentAreas: ["tasks"] });
    const [communityRow] = await db.select().from(community).where(eq(community.id, f.community.id));
    const { token: row } = await createAgentToken(f.bob, {
      label: "new",
      areas: ["tasks"],
      writeAreas: ["tasks"],
      expiresInDays: 30,
      acknowledgedNoticeVersion: communityRow.agentNoticeVersion,
      acknowledged: true,
    });
    const [stored] = await db.select().from(agentToken).where(eq(agentToken.id, row.id));
    expect(stored.authoringNoticePending).toBe(false);
  });
});

describe("the one notice to existing write tokens", () => {
  const keys = generateVAPIDKeys();
  const saved = { pub: process.env.VAPID_PUBLIC_KEY, priv: process.env.VAPID_PRIVATE_KEY, subject: process.env.VAPID_SUBJECT };
  let sent: { title: string; body: string; url: string }[];

  beforeEach(async () => {
    await resetDatabase();
    process.env.VAPID_PUBLIC_KEY = keys.publicKey;
    process.env.VAPID_PRIVATE_KEY = keys.privateKey;
    process.env.VAPID_SUBJECT = "mailto:admin@orchard.test";
    sent = [];
    setPushTransportForTests(async (_subscription, payload) => {
      sent.push(JSON.parse(payload));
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
    // Push is off by default for this category (email is the default channel), so these members opted in.
    await db.insert(notificationPreference).values({ memberId: who.id, category: "agent_task_authoring", channel: "push", enabled: true });
    await registerPushSubscription(
      who as never,
      { endpoint: `https://fcm.googleapis.com/fcm/send/${randomBytes(12).toString("hex")}`, keys: { p256dh: generateVAPIDKeys().publicKey, auth: randomBytes(16).toString("base64url") } },
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    );
  }
  const owe = (id: string) => db.update(agentToken).set({ authoringNoticePending: true }).where(eq(agentToken.id, id));
  const pendingCount = async () => (await db.select().from(agentToken).where(eq(agentToken.authoringNoticePending, true))).length;

  it("tells each member once, naming their connections, and never again", async () => {
    const fx = await createFixtures();
    await addDevice(fx.alice);
    await addDevice(fx.bob);
    const a1 = await token(fx.alice, "laptop");
    const a2 = await token(fx.alice, "phone");
    const b1 = await token(fx.bob, "desk");
    await token(fx.bob, "never marked");
    for (const t of [a1, a2, b1]) await owe(t.id);

    expect(await tellAuthoringTokenHolders()).toEqual({ members: 2 });
    expect(sent).toHaveLength(2);
    const aliceMessage = sent.find((m) => m.body.includes("laptop"));
    expect(aliceMessage?.body).toContain('"laptop", "phone"');
    expect(aliceMessage?.title).toContain("connections");
    expect(aliceMessage?.url).toBe("/profile#connected-agents");
    expect(sent.find((m) => m.body.includes("desk"))?.title).toContain("connection can");
    expect(await pendingCount()).toBe(0);

    // A second run, or a restart, says nothing.
    expect(await tellAuthoringTokenHolders()).toEqual({ members: 0 });
    expect(sent).toHaveLength(2);
  });

  it("does not pause or change the token, and does not tell about a connection that is gone", async () => {
    const fx = await createFixtures();
    await addDevice(fx.alice);
    const live = await token(fx.alice, "live");
    const gone = await token(fx.alice, "gone");
    await owe(live.id);
    await owe(gone.id);
    await db.update(agentToken).set({ revokedAt: new Date() }).where(eq(agentToken.id, gone.id));
    await tellAuthoringTokenHolders();
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toContain('"live"');
    expect(sent[0].body).not.toContain("gone");
    const [after] = await db.select().from(agentToken).where(eq(agentToken.id, live.id));
    expect(after.revokedAt).toBeNull();
    expect(after.scopes).toEqual(["tasks:read", "tasks:write"]);
    expect(await pendingCount()).toBe(0);
  });

  it("two runs at once tell the member once", async () => {
    const fx = await createFixtures();
    await addDevice(fx.alice);
    await owe((await token(fx.alice, "laptop")).id);
    await Promise.all([tellAuthoringTokenHolders(), tellAuthoringTokenHolders()]);
    expect(sent).toHaveLength(1);
  });

  it("the scheduled job waits until a tool that creates tasks is registered", async () => {
    const fx = await createFixtures();
    await addDevice(fx.alice);
    await owe((await token(fx.alice, "laptop")).id);
    const live = TOOLS.some((t) => t.name === "create_task" || t.name === "plan_tasks");
    expect(authoringToolsAreRegistered()).toBe(live);
    await runAuthoringNoticeJob();
    expect(sent).toHaveLength(live ? 1 : 0);
    expect(await pendingCount()).toBe(live ? 0 : 1);
  });
});

describe("whoami says what the member curates", () => {
  beforeEach(resetDatabase);

  async function whoamiCuration(f: Awaited<ReturnType<typeof agentFixtures>>, who = f.bob) {
    const { raw } = await connect(who);
    const res = await callTool(raw, "whoami");
    expect(res.isError).toBe(false);
    return res.data;
  }

  it("a member who curates nothing, in a closed community with Admins held, curates nothing and is no Admin", async () => {
    const f = await agentFixtures();
    const data = await whoamiCuration(f);
    expect(data.curation).toEqual({ open: false, covers: { branches: [], events: [] }, admin_fallback: false });
  });

  it("an Admin has Admin as the fallback", async () => {
    const f = await agentFixtures();
    expect((await whoamiCuration(f, f.alice)).curation).toMatchObject({ open: false, admin_fallback: true });
  });

  it("a branch curator is told which branch, and an event curator which event", async () => {
    const f = await agentFixtures();
    const [event] = await db.insert(cycle).values({ communityId: f.community.id, name: "Summer", status: "active" }).returning();
    await holdGrantTask(f.bob, f.branch.id, "task_curation");
    await holdGrantTask(f.bob, f.branch.id, "task_curation", event.id);
    const data = await whoamiCuration(f);
    expect(data.curation).toEqual({ open: false, covers: { branches: ["Fruit"], events: ["Summer"] }, admin_fallback: false });
    expect(data.untrusted_fields).toEqual(expect.arrayContaining(["curation.covers.branches", "curation.covers.events"]));
  });

  it("community-wide curation, and the whole community's openness, both read as everything, and openness is said to be why", async () => {
    const f = await agentFixtures();
    await holdGrantTask(f.bob, f.branch.id, "community_task_curation");
    expect((await whoamiCuration(f)).curation).toEqual({ open: false, covers: "everything", admin_fallback: false });

    await db.insert(openPermissionGrant).values({ communityId: f.community.id, moduleKey: "task_curation" });
    expect((await whoamiCuration(f)).curation).toMatchObject({ open: true, covers: "everything" });
  });

  it("a curator whose grant is paused or lapsed stops reading as one (the gate's own answer)", async () => {
    const f = await agentFixtures();
    const grantTask = await holdGrantTask(f.bob, f.branch.id, "task_curation");
    expect((await whoamiCuration(f)).curation.covers).toEqual({ branches: ["Fruit"], events: [] });
    await db.update(taskAssignment).set({ confirmationLapsedAt: new Date() }).where(and(eq(taskAssignment.taskId, grantTask.id), eq(taskAssignment.memberId, f.bob.id)));
    expect((await whoamiCuration(f)).curation.covers).toEqual({ branches: [], events: [] });
  });

  it("is left out when the token cannot read Tasks", async () => {
    const f = await agentFixtures();
    const { raw } = await connect(f.bob);
    // The community un-ticks Tasks after the token was made.
    await db.update(community).set({ agentAreas: [] }).where(eq(community.id, f.community.id));
    const data = (await callTool(raw, "whoami")).data;
    expect(data.curation).toBeUndefined();
  });

  it("the sentence the token form reads out follows the same answer", async () => {
    const f = await agentFixtures();
    await holdGrantTask(f.bob, f.branch.id, "task_curation");
    expect(describeCurationForMember(await resolveCurationSummary(f.bob))).toBe("You curate Fruit, so this also lets the agent create and change tasks there.");
    expect(describeCurationForMember(await resolveCurationSummary(f.alice))).toMatch(/Admin/);
    expect(describeCurationForMember({ open: true, covers: "everything", admin_fallback: true })).toMatch(/open to everyone/);
    expect(describeCurationForMember({ open: false, covers: { branches: [], events: [] }, admin_fallback: false })).toMatch(/doesn't yet let the agent create/);
  });
});

describe("what the read tools now say", () => {
  beforeEach(resetDatabase);

  it("describe_community gives the requirement values and the milestone dates the writing tools will take", async () => {
    const f = await agentFixtures();
    const { raw } = await connect(f.bob);
    const { vocabulary } = (await callTool(raw, "describe_community")).data;
    expect(Object.keys(vocabulary.requirement_values).sort()).toEqual(["completed_task", "custom", "language", "tier"]);
    expect(Object.keys(vocabulary.milestone_dates).sort()).toEqual(["absolute", "is_deadline", "relative"]);
  });

  it("get_task says whether an agent created the task", async () => {
    const f = await agentFixtures();
    const t = await token(f.alice);
    const made = await createTask(f.alice, { branchId: f.branch.id, title: "By agent", ...ONE_OFF }, undefined, { skipCurationGate: true, viaTokenId: t.id });
    const plain = await insertTask(f.community.id, f.branch.id, f.alice.id, { title: "By hand" });
    const { raw } = await connect(f.bob);
    expect((await callTool(raw, "get_task", { task_id: made.id })).data.task.created_via_agent).toBe(true);
    expect((await callTool(raw, "get_task", { task_id: plain.id })).data.task.created_via_agent).toBe(false);
    expect(await db.select({ id: task.id }).from(task).where(and(isNull(task.createdViaTokenId), eq(task.id, plain.id)))).toHaveLength(1);
  });
});
