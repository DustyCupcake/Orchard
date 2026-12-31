import { beforeEach, describe, expect, it } from "vitest";
import { and, count, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { community, eventProposal, mcpCallLog, permissionGrant, requirement, task, taskDependency, taskMilestone } from "@/db/schema";
import { createAgentToken } from "@/lib/agents/tokens";
import { AUTHOR_CALLS_IN_FLIGHT_PER_MEMBER, AUTHOR_LOCK_WAIT_MS } from "@/lib/tasks/agent-authoring";
import { updateTask } from "@/lib/tasks/crud";
import { findGrantCarryingTaskIds, lockPermissionGrantTask } from "@/lib/permissions";
import { listEventProposalsForReview } from "@/lib/event-scheduling";
import { holdGrantTask, insertMember, insertTask, resetDatabase } from "./helpers";
import { agentFixtures, callTool, connect } from "./mcp-helpers";

// The security review of feat/mcp-s4 (C1, I1 and the minors): each test here
// failed on the code that review read. Through the real route, against a real
// database. Alice is an Admin (so a curator by the Admin fallback); Bob curates
// nothing.

type Fixtures = Awaited<ReturnType<typeof agentFixtures>>;
const READ_WRITE = { agentAccess: "read_write" as const, agentAreas: ["tasks"] };

async function writer(f: Fixtures, owner = f.alice) {
  const [row] = await db.select().from(community).where(eq(community.id, owner.communityId));
  return createAgentToken(owner, {
    label: "author",
    areas: ["tasks"],
    writeAreas: ["tasks"],
    expiresInDays: 30,
    acknowledgedNoticeVersion: row.agentNoticeVersion,
    acknowledged: true,
  });
}

function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${what} did not finish within ${ms}ms`)), ms)),
  ]);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The size of the app's connection pool, read from the db setup. */
function poolSize(): number {
  const max = (db as unknown as { $client: { options: { max: number } } }).$client.options.max;
  expect(max).toBeGreaterThan(1);
  return max;
}

/** Hold `n` pooled connections, each in an open transaction, until `release()` is called. */
async function holdConnections(n: number) {
  const releases: (() => void)[] = [];
  const done: Promise<unknown>[] = [];
  for (let i = 0; i < n; i++) {
    let acquired!: () => void;
    const got = new Promise<void>((r) => (acquired = r));
    done.push(
      db.transaction(async (tx) => {
        await tx.execute(sql`select 1`);
        acquired();
        await new Promise<void>((r) => releases.push(r));
      }),
    );
    await got;
  }
  return {
    release: async () => {
      releases.forEach((r) => r());
      await Promise.all(done);
    },
  };
}

/** Hold an advisory lock on a hashtext key in an open transaction, until `release()`. */
async function holdAdvisoryLock(key: string) {
  let release!: () => void;
  let acquired!: () => void;
  const got = new Promise<void>((r) => (acquired = r));
  const done = db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
    acquired();
    await new Promise<void>((r) => (release = r));
  });
  await got;
  return { release: async () => { release(); await done; } };
}

describe("C1: nothing under the authoring lock waits on a second connection", () => {
  beforeEach(resetDatabase);

  it("create_task, plan_tasks and split_subtask finish when the pool has exactly one connection to spare", async () => {
    const f = await agentFixtures(READ_WRITE);
    const parent = await insertTask(f.community.id, f.branch.id, f.alice.id, { title: "Parent" });
    const { raw } = await writer(f);
    const held = await holdConnections(poolSize() - 1);
    try {
      const created = await within(callTool(raw, "create_task", { title: "One", branch: "Fruit", effort: "one_off" }), 8000, "create_task");
      expect(created.isError).toBe(false);

      const planned = await within(
        callTool(raw, "plan_tasks", {
          dry_run: false,
          tasks: [
            { ref: "a", title: "Plan A", branch: "Fruit", effort: "one_off", requirements: [{ type: "custom", flag: "x" }], milestones: [{ label: "m", date: { type: "absolute", date: "2027-06-02" } }] },
            { ref: "b", title: "Plan B", branch: "Fruit", effort: "one_off", dependsOn: ["a"] },
          ],
        }),
        8000,
        "plan_tasks",
      );
      expect(planned.isError).toBe(false);

      const split = await within(callTool(raw, "split_subtask", { task_id: parent.id, title: "Sub", effort: "one_off" }), 8000, "split_subtask");
      expect(split.isError).toBe(false);
    } finally {
      await held.release();
    }
    expect((await db.select({ n: count() }).from(task).where(eq(task.communityId, f.community.id)))[0].n).toBe(1 + 1 + 2 + 1 + 1);
  });

  it("more parallel calls from one token than the pool holds all finish, and another member's query still runs", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { raw } = await writer(f);
    const { raw: bobRaw } = await connect(f.bob);
    const n = poolSize() + 6; // under the 20 writes a minute
    const calls = Array.from({ length: n }, (_, i) =>
      i % 2 === 0
        ? callTool(raw, "create_task", { title: `Task ${i}`, branch: "Fruit", effort: "one_off" })
        : callTool(raw, "plan_tasks", {
            dry_run: false,
            tasks: [
              { ref: "a", title: `Plan ${i} a`, branch: "Fruit", effort: "one_off" },
              { ref: "b", title: `Plan ${i} b`, branch: "Fruit", effort: "one_off", dependsOn: ["a"] },
            ],
          }),
    );
    // Another member, with a token of their own, while the storm is in flight.
    const bobRead = within(callTool(bobRaw, "list_tasks"), 15000, "another member's read");
    const bobQuery = within(db.select({ id: task.id }).from(task).where(eq(task.communityId, f.community.id)).limit(1), 15000, "another member's query");

    const results = await within(Promise.all(calls), 25000, "the storm of calls");
    expect((await bobRead).isError).toBe(false);
    await bobQuery;

    // Each call ended as a success or as a "busy, try again" (a 429), never as a hang or a failure.
    const ok = results.filter((r) => !r.isError);
    const busy = results.filter((r) => r.isError && r.data.code === "rate_limited");
    expect(ok.length + busy.length).toBe(n);
    expect(ok.length).toBeGreaterThan(0);
  });

  it("a call that cannot get the member's authoring lock says busy within the bound, and the calls beyond the in-flight limit do not even wait", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { raw } = await writer(f);
    const { raw: second } = await writer(f);
    const before = (await db.select({ n: count() }).from(task).where(eq(task.communityId, f.community.id)))[0].n;
    const lock = await holdAdvisoryLock(`mcp-author:${f.alice.id}`);
    try {
      const started = Date.now();
      const timed = Array.from({ length: 5 }, (_, i) =>
        callTool(i % 2 === 0 ? raw : second, "create_task", { title: `Blocked ${i}`, branch: "Fruit", effort: "one_off" }).then((r) => ({ r, took: Date.now() - started })),
      );
      const out = await within(Promise.all(timed), AUTHOR_LOCK_WAIT_MS + 8000, "calls behind a held lock");
      for (const { r } of out) {
        expect(r.isError).toBe(true);
        expect(r.data.code).toBe("rate_limited");
        expect(r.data.error).toMatch(/in progress|nothing was changed/i);
      }
      // A member gets a few in flight, over all their connections (one working, the rest waiting); the others are turned away at once, holding no connection.
      expect(out.filter((o) => o.took < AUTHOR_LOCK_WAIT_MS - 1500).length).toBeGreaterThanOrEqual(5 - AUTHOR_CALLS_IN_FLIGHT_PER_MEMBER);
      expect(out.every((o) => o.took < AUTHOR_LOCK_WAIT_MS + 6000)).toBe(true);
    } finally {
      await lock.release();
    }
    expect((await db.select({ n: count() }).from(task).where(eq(task.communityId, f.community.id)))[0].n).toBe(before);
    // And once the lock is free the connection works again.
    expect((await callTool(raw, "create_task", { title: "After", branch: "Fruit", effort: "one_off" })).isError).toBe(false);
  });

  it("a call that cannot get the token's call-limit lock says busy within the bound instead of holding a connection", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { raw, token } = await writer(f);
    const lock = await holdAdvisoryLock(`mcp-call:${token.id}`);
    try {
      const started = Date.now();
      const res = await within(callTool(raw, "whoami"), 15000, "whoami behind a held lock");
      expect(Date.now() - started).toBeLessThan(12000);
      expect(res.isError).toBe(true);
      expect(res.data.code).toBe("rate_limited");
    } finally {
      await lock.release();
    }
    expect((await callTool(raw, "whoami")).isError).toBe(false);
    // The busy refusal took no slot and wrote no row of its own.
    const rows = await db.select().from(mcpCallLog).where(and(eq(mcpCallLog.tokenId, token.id), eq(mcpCallLog.tool, "whoami")));
    expect(rows.every((r) => r.outcome !== "error")).toBe(true);
  }, 25000);
});

describe("I1: an agent never changes a task that carries a grant, on any path", () => {
  beforeEach(resetDatabase);

  async function setup() {
    const f = await agentFixtures(READ_WRITE);
    const grantTask = await holdGrantTask(f.alice, f.branch.id, "task_curation");
    const plain = await insertTask(f.community.id, f.branch.id, f.alice.id, { title: "Plain" });
    const { raw, token } = await writer(f);
    return { f, grantTask, plain, raw, token };
  }
  const refusedAsGrant = (res: Awaited<ReturnType<typeof callTool>>) => {
    expect(res.isError).toBe(true);
    expect(res.data.error).toMatch(/permission grant/);
  };

  it("add_requirement on the grant task, or pointing at it", async () => {
    const { grantTask, plain, raw } = await setup();
    refusedAsGrant(await callTool(raw, "add_requirement", { task_id: grantTask.id, type: "custom", flag: "nobody-has-this" }));
    refusedAsGrant(await callTool(raw, "add_requirement", { task_id: plain.id, type: "completed_task", completed_task_id: grantTask.id }));
    expect((await db.select({ n: count() }).from(requirement))[0].n).toBe(0);
    // An ordinary task is still fine.
    expect((await callTool(raw, "add_requirement", { task_id: plain.id, type: "custom", flag: "ok" })).isError).toBe(false);
  });

  it("add_dependency from or to the grant task", async () => {
    const { grantTask, plain, raw } = await setup();
    refusedAsGrant(await callTool(raw, "add_dependency", { task_id: grantTask.id, depends_on_task_id: plain.id }));
    refusedAsGrant(await callTool(raw, "add_dependency", { task_id: plain.id, depends_on_task_id: grantTask.id }));
    expect((await db.select({ n: count() }).from(taskDependency))[0].n).toBe(0);
  });

  it("remove_dependency at either end", async () => {
    const { grantTask, plain, raw } = await setup();
    await db.insert(taskDependency).values([
      { taskId: grantTask.id, dependsOnTaskId: plain.id },
    ]);
    refusedAsGrant(await callTool(raw, "remove_dependency", { task_id: grantTask.id, depends_on_task_id: plain.id }));
    await db.delete(taskDependency);
    await db.insert(taskDependency).values({ taskId: plain.id, dependsOnTaskId: grantTask.id });
    refusedAsGrant(await callTool(raw, "remove_dependency", { task_id: plain.id, depends_on_task_id: grantTask.id }));
    expect((await db.select({ n: count() }).from(taskDependency))[0].n).toBe(1);
  });

  it("add_milestone on the grant task", async () => {
    const { grantTask, plain, raw } = await setup();
    refusedAsGrant(await callTool(raw, "add_milestone", { task_id: grantTask.id, label: "m", date: "2027-01-01" }));
    expect((await db.select({ n: count() }).from(taskMilestone))[0].n).toBe(0);
    expect((await callTool(raw, "add_milestone", { task_id: plain.id, label: "m", date: "2027-01-01" })).isError).toBe(false);
  });

  it("split_subtask on the grant task, and the refused split uses none of the token's budget", async () => {
    const { f, grantTask, raw } = await setup();
    const before = (await db.select({ n: count() }).from(task).where(eq(task.communityId, f.community.id)))[0].n;
    refusedAsGrant(await callTool(raw, "split_subtask", { task_id: grantTask.id, title: "Sub", effort: "one_off" }));
    expect((await db.select({ n: count() }).from(task).where(eq(task.communityId, f.community.id)))[0].n).toBe(before);
  });

  it("update_task on the grant task", async () => {
    const { grantTask, raw } = await setup();
    refusedAsGrant(await callTool(raw, "update_task", { task_id: grantTask.id, title: "Renamed" }));
    const [row] = await db.select().from(task).where(eq(task.id, grantTask.id));
    expect(row.title).toBe(grantTask.title);
  });

  it("plan_tasks that refers to the grant task as a parent, dependency or requirement", async () => {
    const { f, grantTask, raw } = await setup();
    const before = (await db.select({ n: count() }).from(task).where(eq(task.communityId, f.community.id)))[0].n;
    for (const t of [
      { ref: "a", title: "A", branch: "Fruit", effort: "one_off", dependsOn: [grantTask.id] },
      { ref: "a", title: "A", effort: "one_off", parent: grantTask.id },
      { ref: "a", title: "A", branch: "Fruit", effort: "one_off", requirements: [{ type: "completed_task", completed_task_id: grantTask.id }] },
    ]) {
      const res = await callTool(raw, "plan_tasks", { dry_run: false, tasks: [t] });
      refusedAsGrant(res);
    }
    expect((await db.select({ n: count() }).from(task).where(eq(task.communityId, f.community.id)))[0].n).toBe(before);
  });

  it("the check is made under the task's lock: a grant attached while the edit waits is not edited over", async () => {
    const { f, plain, token } = await setup();
    let release!: () => void;
    let locked!: () => void;
    const lockedP = new Promise<void>((r) => (locked = r));
    // Someone attaching a grant to the task: holds its lock, inserts the grant, commits a moment later.
    const attaching = db.transaction(async (tx) => {
      await lockPermissionGrantTask(tx, plain.id);
      locked();
      await tx.insert(permissionGrant).values({ communityId: f.community.id, moduleKey: "task_curation", taskId: plain.id });
      await new Promise<void>((r) => (release = r));
    });
    await lockedP;
    const edit = updateTask(f.alice, plain.id, { title: "Edited over a grant" }, { viaTokenId: token.id });
    const outcome = edit.then(
      () => "edited",
      (e: Error) => e.message,
    );
    await sleep(300);
    release();
    await attaching;
    expect(await within(outcome, 8000, "the edit")).toMatch(/permission grant/);
    const [row] = await db.select().from(task).where(eq(task.id, plain.id));
    expect(row.title).toBe("Plain");
  });

  it("findGrantCarryingTaskIds answers for a whole list at once, within the community", async () => {
    const { f, grantTask, plain } = await setup();
    const found = await findGrantCarryingTaskIds(db, f.community.id, [grantTask.id, plain.id]);
    expect([...found]).toEqual([grantTask.id]);
    expect((await findGrantCarryingTaskIds(db, f.community.id, [])).size).toBe(0);
  });
});

describe("M3: the read tools do not write", () => {
  beforeEach(resetDatabase);

  it("get_programme and get_needs_action leave the Programme owner's conflict flags alone", async () => {
    const f = await agentFixtures({
      cyclesEnabled: true,
      agentAccess: "read",
      agentAreas: ["tasks", "programme", "dashboard"],
      modulesEnabled: ["event_scheduling"],
    });
    const carol = await insertMember(f.community.id, "Carol");
    await holdGrantTask(carol, f.branch.id, "event_scheduling_owner");
    const at = new Date(Date.now() + 24 * 3_600_000);
    const slot = { startsAt: at.toISOString(), endsAt: new Date(at.getTime() + 3_600_000).toISOString() };
    const base = { communityId: f.community.id, durationMinutes: 60, preferredSlots: [slot], spaceNeeds: "Big tent", submittedBy: f.bob.id, host: "Bob" };
    await db.insert(eventProposal).values([{ ...base, title: "Yoga" }, { ...base, title: "Pilates" }]);
    const statuses = async () => (await db.select({ s: eventProposal.status }).from(eventProposal)).map((r) => r.s);
    expect(await statuses()).toEqual(["proposed", "proposed"]);

    const { raw } = await connect(carol, { areas: ["tasks", "programme", "dashboard"] });
    expect((await callTool(raw, "get_programme")).isError).toBe(false);
    expect((await callTool(raw, "get_needs_action")).isError).toBe(false);
    expect(await statuses()).toEqual(["proposed", "proposed"]);

    // The web page's own call still recomputes, as before.
    await listEventProposalsForReview(carol, null);
    expect((await statuses()).sort()).toEqual(["conflict", "conflict"]);
  });
});
