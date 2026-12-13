import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  branch,
  community,
  cycle,
  permissionGrant,
  task,
  taskAssignment,
  taskPackItem,
  taskProposal,
} from "@/db/schema";
import { createCycle } from "@/lib/cycles";
import { isAdminHolder, requireAdmins } from "@/lib/settings/admins";
import { isCuratorFor, isRealCuratorFor, openCurationForNewCommunity } from "@/lib/curation";
import { isCoordinationHolder } from "@/lib/coordination";
import {
  commitPackImport,
  exportCycleAsTaskPack,
  exportTaskPackToFile,
  getTaskPack,
  importTaskPackFromFile,
} from "@/lib/task-packs";
import {
  copyPermissionGrants,
  copyableGrantModuleKeys,
  latchAdminsEverClaimedForTask,
  PERMISSION_MODULE_KEYS,
  SENSITIVE_PERMISSION_MODULE_KEYS,
  setModuleOpen,
  type PermissionModuleKey,
} from "@/lib/permissions";
import { createPoll } from "@/lib/scheduling-polls";
import { createProposal, declineProposal } from "@/lib/proposals";
import {
  claimTask,
  deleteTask,
  nominateForTask,
  performClaimInTx,
  updateTask,
  waiveAndClaim,
} from "@/lib/tasks";
import { ConflictError, ForbiddenError } from "@/lib/errors";
import {
  createFixtures,
  grantPermission,
  holdAdminsTask,
  holdGrantTask,
  insertMember,
  insertTask,
  resetDatabase,
} from "./helpers";

// Fixes for the security review of the permissions overhaul (slice 1). Each
// describe names the finding. Real Postgres, no mocks. Most of these need a
// community whose Admins task is held by somebody else: with none, every
// member is an admin (the bootstrap) and nothing would be refused.

const SENSITIVE: PermissionModuleKey[] = ["admin", "support", "backstop", "budget", "conflict_team", "announcements"];

async function enableCycles(communityId: string) {
  await db.update(community).set({ cyclesEnabled: true }).where(eq(community.id, communityId));
}

async function setupClosed() {
  const fx = await createFixtures();
  const carol = await insertMember(fx.community.id, "Carol");
  const adminTask = await holdAdminsTask(carol, fx.branch.id);
  return { ...fx, carol, adminTask };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("H3: the sensitive tier is never copied", () => {
  beforeEach(resetDatabase);

  it("names exactly the six sensitive modules, all real modules", () => {
    expect([...SENSITIVE_PERMISSION_MODULE_KEYS].sort()).toEqual([...SENSITIVE].sort());
    for (const k of SENSITIVE) expect(PERMISSION_MODULE_KEYS).toContain(k);
    expect(copyableGrantModuleKeys(["kitchen", "admin", "budget", "nope", "task_curation"])).toEqual([
      "kitchen",
      "task_curation",
    ]);
  });

  it("copyPermissionGrants skips every sensitive module and keeps the rest", async () => {
    const { community: c, branch: b, alice } = await createFixtures();
    const t = await insertTask(c.id, b.id, alice.id);
    await db.transaction((tx) =>
      copyPermissionGrants(tx, c.id, new Map([[t.id, [...SENSITIVE, "kitchen", "recruitment"] as PermissionModuleKey[]]])),
    );
    const rows = await db.select().from(permissionGrant).where(eq(permissionGrant.taskId, t.id));
    expect(rows.map((r) => r.moduleKey).sort()).toEqual(["kitchen", "recruitment"]);
  });

  it("pack export carries no sensitive module, and the pack file neither", async () => {
    const { community: c, branch: b, alice } = await createFixtures();
    await enableCycles(c.id);
    const cyc = await createCycle(alice, { source: "blank", name: "2027" });
    const t = await insertTask(c.id, b.id, alice.id, { cycleId: cyc.id, title: "Everything" });
    for (const k of [...SENSITIVE, "kitchen"] as PermissionModuleKey[]) {
      if (k === "backstop") continue; // the blank event already has one, single per scope
      await grantPermission(c.id, k, t.id);
    }

    const pack = await exportCycleAsTaskPack(alice, cyc.id, { name: "Pack" });
    const loaded = await getTaskPack(alice, pack.id);
    const item = loaded.items.find((i) => i.title === "Everything")!;
    expect(item.grantModuleKeys).toEqual(["kitchen"]);
    // The event's Backstop task is exported too, with none of its backstop grant.
    expect(loaded.items.find((i) => i.title === "Backstop")!.grantModuleKeys).toEqual([]);

    const file = await exportTaskPackToFile(alice, pack.id);
    expect(file.items.flatMap((i) => i.grantModuleKeys)).toEqual(["kitchen"]);
  });

  it("an uploaded pack file's sensitive and unknown keys are dropped before it is stored", async () => {
    const { community: c, branch: b, alice } = await createFixtures();
    await enableCycles(c.id);
    const cyc = await createCycle(alice, { source: "blank", name: "2027" });
    await insertTask(c.id, b.id, alice.id, { cycleId: cyc.id, title: "One" });
    const pack = await exportCycleAsTaskPack(alice, cyc.id, { name: "Pack" });
    const file = await exportTaskPackToFile(alice, pack.id);
    file.items[0].grantModuleKeys = ["admin", "kitchen", "community_task_curation", "made_up", "budget"];

    const stored = await importTaskPackFromFile(alice, file);
    const loaded = await getTaskPack(alice, stored.id);
    expect(loaded.items[0].grantModuleKeys).toEqual(["kitchen", "community_task_curation"]);
  });

  // A pack stored before this fix (or written straight to the table) can still
  // hold a sensitive key; the commit drops it whatever the pack says.
  async function packWithGrants(actor: Awaited<ReturnType<typeof createFixtures>>["alice"], branchId: string, keys: string[]) {
    await enableCycles(actor.communityId);
    const cyc = await createCycle(actor, { source: "blank", name: "Source" });
    await insertTask(actor.communityId, branchId, actor.id, { cycleId: cyc.id, title: "Item" });
    const pack = await exportCycleAsTaskPack(actor, cyc.id, { name: "Grant pack" });
    const loaded = await getTaskPack(actor, pack.id);
    const item = loaded.items.find((i) => i.title === "Item")!;
    await db.update(taskPackItem).set({ grantModuleKeys: keys }).where(eq(taskPackItem.id, item.id));
    return pack;
  }

  it("importing a pack with grants needs a real Admins holder: a plain member is refused", async () => {
    const s = await setupClosed();
    const pack = await packWithGrants(s.carol, s.branch.id, ["kitchen"]);
    await openCurationForNewCommunity(s.community.id);

    await expect(
      commitPackImport(s.alice, {
        packId: pack.id,
        cycleName: "Import",
        hintResolutions: { [s.branch.name]: { action: "use_existing", branchId: s.branch.id } },
      }),
    ).rejects.toThrow(ForbiddenError);
    expect(await db.select().from(cycle).where(eq(cycle.name, "Import"))).toHaveLength(0);
  });

  it("with no held Admins task (the bootstrap, where isAdmin is true for all) it is still refused", async () => {
    const { community: c, branch: b, alice, bob } = await createFixtures();
    const pack = await packWithGrants(alice, b.id, ["kitchen"]);
    await openCurationForNewCommunity(c.id);

    await expect(
      commitPackImport(bob, {
        packId: pack.id,
        cycleName: "Import",
        hintResolutions: { [b.name]: { action: "use_existing", branchId: b.id } },
      }),
    ).rejects.toThrow(ForbiddenError);
  });

  it("a real Admins holder imports non-sensitive grants, never the sensitive ones", async () => {
    const s = await setupClosed();
    const pack = await packWithGrants(s.carol, s.branch.id, ["kitchen", "admin", "budget", "announcements"]);

    const created = await commitPackImport(s.carol, {
      packId: pack.id,
      cycleName: "Import",
      hintResolutions: { [s.branch.name]: { action: "use_existing", branchId: s.branch.id } },
    });

    const imported = await db.select().from(task).where(and(eq(task.cycleId, created.id), eq(task.title, "Item")));
    const grants = await db.select().from(permissionGrant).where(eq(permissionGrant.taskId, imported[0].id));
    expect(grants.map((g) => g.moduleKey)).toEqual(["kitchen"]);
  });

  it("a pack whose grants are all sensitive imports without Admin (nothing is carried)", async () => {
    const s = await setupClosed();
    const pack = await packWithGrants(s.carol, s.branch.id, ["admin"]);
    await openCurationForNewCommunity(s.community.id);

    const created = await commitPackImport(s.alice, {
      packId: pack.id,
      cycleName: "Import",
      hintResolutions: { [s.branch.name]: { action: "use_existing", branchId: s.branch.id } },
    });
    const imported = await db.select().from(task).where(and(eq(task.cycleId, created.id), eq(task.title, "Item")));
    expect(await db.select().from(permissionGrant).where(eq(permissionGrant.taskId, imported[0].id))).toHaveLength(0);
  });

  it("cloning an event copies non-sensitive grants only; the Backstop is minted fresh, with no extra grants", async () => {
    const { community: c, branch: b, alice } = await createFixtures();
    await enableCycles(c.id);
    const source = await createCycle(alice, { source: "blank", name: "2026" });
    const t = await insertTask(c.id, b.id, alice.id, { cycleId: source.id, title: "Everything" });
    for (const k of ["kitchen", "admin", "announcements", "support", "conflict_team", "budget"] as PermissionModuleKey[]) {
      await grantPermission(c.id, k, t.id);
    }
    // L4: somebody attached extra authority to the event's Backstop task.
    const [oldBackstop] = await db
      .select()
      .from(task)
      .where(and(eq(task.cycleId, source.id), eq(task.title, "Backstop")));
    await grantPermission(c.id, "admin", oldBackstop.id);
    await grantPermission(c.id, "task_curation", oldBackstop.id);

    const cloned = await createCycle(alice, { source: "clone_previous", name: "2027", confirmed: true });

    const clonedTasks = await db.select().from(task).where(eq(task.cycleId, cloned.id));
    const cloneOfEverything = clonedTasks.find((x) => x.title === "Everything")!;
    const grants = await db.select().from(permissionGrant).where(eq(permissionGrant.taskId, cloneOfEverything.id));
    expect(grants.map((g) => g.moduleKey)).toEqual(["kitchen"]);

    const backstops = clonedTasks.filter((x) => x.title === "Backstop");
    expect(backstops).toHaveLength(1);
    expect(backstops[0].clonedFromTaskId).toBeNull();
    const backstopGrants = await db.select().from(permissionGrant).where(eq(permissionGrant.taskId, backstops[0].id));
    expect(backstopGrants.map((g) => g.moduleKey)).toEqual(["backstop"]);
    const holders = await db.select().from(taskAssignment).where(eq(taskAssignment.taskId, backstops[0].id));
    expect(holders.map((h) => h.memberId)).toEqual([alice.id]);
  });
});

describe("H4: waive and nominate cannot walk round endorsement or appoint yourself to a sensitive task", () => {
  beforeEach(resetDatabase);

  async function withCoordinator() {
    const s = await setupClosed();
    // alice coordinates the branch.
    await holdGrantTask(s.alice, s.branch.id, "branch_coordination");
    return s;
  }

  it("waive-and-claim refuses a community_endorsed task", async () => {
    const s = await withCoordinator();
    const endorsed = await insertTask(s.community.id, s.branch.id, s.carol.id, {
      openness: "community_endorsed",
      capacity: null,
      endorsementThreshold: 2,
      browsePeriodEnd: new Date(Date.now() + 86_400_000),
    });
    await expect(
      waiveAndClaim(s.alice, endorsed.id, { memberId: s.bob.id, reason: "skip the vote" }),
    ).rejects.toThrow(ConflictError);
    expect(await db.select().from(taskAssignment).where(eq(taskAssignment.taskId, endorsed.id))).toHaveLength(0);
  });

  it("a coordinator cannot waive themselves onto a task carrying a sensitive grant", async () => {
    const s = await withCoordinator();
    const second = await insertTask(s.community.id, s.branch.id, s.carol.id, { title: "Admins 2", capacity: 2 });
    await grantPermission(s.community.id, "admin", second.id);

    await expect(
      waiveAndClaim(s.alice, second.id, { memberId: s.alice.id, reason: "me please" }),
    ).rejects.toThrow(ForbiddenError);
    expect(await db.select().from(taskAssignment).where(eq(taskAssignment.taskId, second.id))).toHaveLength(0);
  });

  it("waiving yourself onto a non-sensitive task still works", async () => {
    const s = await withCoordinator();
    const ordinary = await insertTask(s.community.id, s.branch.id, s.carol.id);
    await grantPermission(s.community.id, "kitchen", ordinary.id);
    const updated = await waiveAndClaim(s.alice, ordinary.id, { memberId: s.alice.id, reason: "covering" });
    expect(updated.status).toBe("claimed");
  });

  it("nomination refuses an endorsed task (already so) and self-nomination onto a sensitive task", async () => {
    const s = await withCoordinator();
    const endorsed = await insertTask(s.community.id, s.branch.id, s.carol.id, {
      openness: "community_endorsed",
      capacity: null,
      endorsementThreshold: 2,
      browsePeriodEnd: new Date(Date.now() + 86_400_000),
    });
    await expect(
      nominateForTask(s.alice, endorsed.id, { memberId: s.bob.id }, "http://localhost:3000"),
    ).rejects.toThrow(ConflictError);

    const second = await insertTask(s.community.id, s.branch.id, s.carol.id, { title: "Admins 2" });
    await grantPermission(s.community.id, "admin", second.id);
    await expect(
      nominateForTask(s.alice, second.id, { memberId: s.alice.id }, "http://localhost:3000"),
    ).rejects.toThrow(ForbiddenError);
    expect(await db.select().from(taskAssignment).where(eq(taskAssignment.taskId, second.id))).toHaveLength(0);
  });
});

describe("H5: a real admin is not the bootstrap", () => {
  beforeEach(resetDatabase);

  it("with NO held Admins task, nobody but the creator-of-an-unclaimed-task can delete (the untested case)", async () => {
    const { community: c, branch: b, alice, bob } = await createFixtures();
    // No Admins task at all: isAdmin is true for everyone (bootstrap).
    expect(await requireAdmins(bob).then(() => true)).toBe(true);
    expect(await isAdminHolder(bob)).toBe(false);

    const claimed = await insertTask(c.id, b.id, alice.id, { title: "Alice's" });
    await claimTask(alice, claimed.id);
    await expect(deleteTask(bob, claimed.id)).rejects.toThrow(ForbiddenError);
    expect(await db.select().from(task).where(eq(task.id, claimed.id))).toHaveLength(1);
    expect(await db.select().from(taskAssignment).where(eq(taskAssignment.taskId, claimed.id))).toHaveLength(1);

    const unclaimed = await insertTask(c.id, b.id, alice.id, { title: "Unclaimed" });
    await expect(deleteTask(bob, unclaimed.id)).rejects.toThrow(ForbiddenError);
    await deleteTask(alice, unclaimed.id); // the creator still can
    expect(await db.select().from(task).where(eq(task.id, unclaimed.id))).toHaveLength(0);
  });

  it("an Admins task nobody holds yet (never claimed) is not a delete route for members", async () => {
    const { community: c, branch: b, alice, bob } = await createFixtures();
    const adminTask = await insertTask(c.id, b.id, alice.id, { title: "Admins" });
    await grantPermission(c.id, "admin", adminTask.id);
    const t = await insertTask(c.id, b.id, alice.id);
    await claimTask(alice, t.id);
    expect(await isRealCuratorFor(bob, { branchId: b.id, cycleId: null })).toBe(false);
    await expect(deleteTask(bob, t.id)).rejects.toThrow(ForbiddenError);
  });

  it("with Admin opened to everyone, members still cannot delete other people's tasks", async () => {
    const s = await setupClosed();
    await setModuleOpen(s.carol, "admin", true, { confirmedBlastRadius: true, confirmedReportExposure: true });
    const t = await insertTask(s.community.id, s.branch.id, s.carol.id);
    await claimTask(s.carol, t.id);
    expect(await isAdminHolder(s.bob)).toBe(false);
    await expect(deleteTask(s.bob, t.id)).rejects.toThrow(ForbiddenError);
  });

  it("a real holder of Admins can delete; a shadow or lapsed holder is not a real admin, one stepping back is", async () => {
    const s = await setupClosed();
    const t = await insertTask(s.community.id, s.branch.id, s.alice.id);
    await claimTask(s.alice, t.id);
    expect(await isAdminHolder(s.carol)).toBe(true);

    // Stepping back keeps authority until they leave: a handover has no gap.
    await db.update(taskAssignment).set({ isOutgoing: true }).where(eq(taskAssignment.taskId, s.adminTask.id));
    expect(await isAdminHolder(s.carol)).toBe(true);

    await db
      .update(taskAssignment)
      .set({ confirmationLapsedAt: new Date() })
      .where(eq(taskAssignment.taskId, s.adminTask.id));
    expect(await isAdminHolder(s.carol)).toBe(false);
    await expect(deleteTask(s.carol, t.id)).rejects.toThrow(ForbiddenError);

    await db
      .update(taskAssignment)
      .set({ isOutgoing: false, confirmationLapsedAt: null, isShadow: true })
      .where(eq(taskAssignment.taskId, s.adminTask.id));
    expect(await isAdminHolder(s.carol)).toBe(false);

    await db.update(taskAssignment).set({ isShadow: false }).where(eq(taskAssignment.taskId, s.adminTask.id));
    await deleteTask(s.carol, t.id);
    expect(await db.select().from(task).where(eq(task.id, t.id))).toHaveLength(0);
  });
});

describe("L3: a holder who lapsed carries no authority; one stepping back keeps it until they leave", () => {
  beforeEach(resetDatabase);

  it("a lapsed holder is not an admin, a curator or a coordinator; one stepping back still is", async () => {
    const s = await setupClosed();
    const grantAlice = await holdGrantTask(s.alice, s.branch.id, "task_curation");
    const coordBob = await holdGrantTask(s.bob, s.branch.id, "branch_coordination");
    const placement = { branchId: s.branch.id, cycleId: null };
    expect(await isCuratorFor(s.alice, placement)).toBe(true);
    expect(await isCoordinationHolder(s.bob, placement)).toBe(true);

    const tasks = [grantAlice.id, coordBob.id, s.adminTask.id];
    const mark = (set: Partial<typeof taskAssignment.$inferInsert>) =>
      Promise.all(tasks.map((id) => db.update(taskAssignment).set(set).where(eq(taskAssignment.taskId, id))));

    await mark({ isOutgoing: true });
    expect(await isCuratorFor(s.alice, placement)).toBe(true);
    expect(await isCoordinationHolder(s.bob, placement)).toBe(true);
    await expect(requireAdmins(s.carol)).resolves.toBeUndefined();

    await mark({ confirmationLapsedAt: new Date() });
    expect(await isCuratorFor(s.alice, placement)).toBe(false);
    expect(await isCoordinationHolder(s.bob, placement)).toBe(false);
    await expect(requireAdmins(s.carol)).rejects.toThrow(ForbiddenError);
  });

  it("a lapsed or displaced holder does not latch the Admins bootstrap; one stepping back does", async () => {
    const { community: c, branch: b, alice } = await createFixtures();
    const t = await insertTask(c.id, b.id, alice.id);
    await grantPermission(c.id, "admin", t.id);
    const latched = async () => {
      await db.transaction((tx) => latchAdminsEverClaimedForTask(tx, c.id, t.id));
      const [row] = await db.select().from(community).where(eq(community.id, c.id));
      return row.adminsEverClaimed;
    };
    const lapsedRow = { taskId: t.id, memberId: alice.id, isOutgoing: true, confirmationLapsedAt: new Date() };
    await db.insert(taskAssignment).values(lapsedRow);
    expect(await latched()).toBe(false);
    await db.update(taskAssignment).set({ confirmationLapsedAt: null, displacedAt: new Date() }).where(eq(taskAssignment.taskId, t.id));
    expect(await latched()).toBe(false);
    await db.update(taskAssignment).set({ displacedAt: null }).where(eq(taskAssignment.taskId, t.id));
    expect(await latched()).toBe(true);
  });
});

describe("M2: scheduling a poll is a curation act over its branch", () => {
  beforeEach(resetDatabase);

  const input = (branchId: string) => ({
    branchId,
    title: "Call",
    resolutionMode: "max_attendance" as const,
    minAttendance: 2,
    rangeStart: "2027-01-01",
    rangeEnd: "2027-01-03",
  });

  it("refuses a non-curator and creates nothing; a branch curator may, only for their branch", async () => {
    const s = await setupClosed();
    const [veg] = await db.insert(branch).values({ communityId: s.community.id, name: "Veg" }).returning();

    await expect(createPoll(s.alice, input(s.branch.id))).rejects.toThrow(ForbiddenError);
    expect(await db.select().from(task).where(eq(task.title, 'Facilitate "Call"'))).toHaveLength(0);

    await holdGrantTask(s.alice, s.branch.id, "task_curation");
    const poll = await createPoll(s.alice, input(s.branch.id));
    expect(poll.organizedBy).toBe(s.alice.id);
    await expect(createPoll(s.alice, input(veg.id))).rejects.toThrow(ForbiddenError);
  });

  it("open curation still means everyone", async () => {
    const s = await setupClosed();
    await openCurationForNewCommunity(s.community.id);
    const poll = await createPoll(s.bob, input(s.branch.id));
    expect(poll.organizedBy).toBe(s.bob.id);
  });
});

describe("M3: declining a proposal", () => {
  beforeEach(resetDatabase);

  it("is refused for an unrelated member, allowed for the proposer (a withdrawal) and for a curator", async () => {
    const s = await setupClosed();
    const mine = await createProposal(s.bob, { title: "Mine" });
    await expect(declineProposal(s.alice, mine.id, "no")).rejects.toThrow(ForbiddenError);
    const [stillPending] = await db.select().from(taskProposal).where(eq(taskProposal.id, mine.id));
    expect(stillPending.status).toBe("pending");

    const withdrawn = await declineProposal(s.bob, mine.id, "changed my mind");
    expect(withdrawn.status).toBe("declined");

    const other = await createProposal(s.bob, { title: "Other" });
    await holdGrantTask(s.alice, s.branch.id, "task_curation");
    const declined = await declineProposal(s.alice, other.id, "not now");
    expect(declined.status).toBe("declined");
  });

  it("follows the suggested placement: a curator elsewhere cannot, and anyone curating anywhere can when none is suggested", async () => {
    const s = await setupClosed();
    const [veg] = await db.insert(branch).values({ communityId: s.community.id, name: "Veg" }).returning();
    await holdGrantTask(s.alice, s.branch.id, "task_curation");

    const vegProposal = await createProposal(s.bob, { title: "Veg", suggestedBranchId: veg.id });
    await expect(declineProposal(s.alice, vegProposal.id)).rejects.toThrow(ForbiddenError);
    const fruitProposal = await createProposal(s.bob, { title: "Fruit", suggestedBranchId: s.branch.id });
    await declineProposal(s.alice, fruitProposal.id);
    const unplaced = await createProposal(s.bob, { title: "Anywhere" });
    await declineProposal(s.alice, unplaced.id);
  });
});

describe("M5 / L2: the read-check-write is one locked transaction", () => {
  beforeEach(resetDatabase);

  it("deleteTask by the creator cannot delete a task someone claims meanwhile", async () => {
    const s = await setupClosed();
    const t = await insertTask(s.community.id, s.branch.id, s.alice.id, { capacity: 2 });

    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    // Bob's claim holds the task row lock until we say so.
    const claim = db.transaction(async (tx) => {
      await performClaimInTx(tx, s.bob, t.id);
      await gate;
    });
    await sleep(150);
    const del = deleteTask(s.alice, t.id).then(
      () => "deleted" as const,
      (e: unknown) => e,
    );
    await sleep(250);
    release();
    await claim;

    const outcome = await del;
    expect(outcome).toBeInstanceOf(ForbiddenError);
    expect(await db.select().from(task).where(eq(task.id, t.id))).toHaveLength(1);
    expect(await db.select().from(taskAssignment).where(eq(taskAssignment.taskId, t.id))).toHaveLength(1);
  });

  it("updateTask rechecks curation against the placement as it is when the row lock is won", async () => {
    const s = await setupClosed();
    const [veg] = await db.insert(branch).values({ communityId: s.community.id, name: "Veg" }).returning();
    await holdGrantTask(s.alice, s.branch.id, "task_curation"); // alice curates Fruit only
    const t = await insertTask(s.community.id, s.branch.id, s.carol.id);

    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    // Somebody moves the task to Veg and has not committed yet.
    const move = db.transaction(async (tx) => {
      await tx.update(task).set({ branchId: veg.id }).where(eq(task.id, t.id));
      await gate;
    });
    await sleep(150);
    const edit = updateTask(s.alice, t.id, { critical: true }).then(
      () => "edited" as const,
      (e: unknown) => e,
    );
    await sleep(250);
    release();
    await move;

    expect(await edit).toBeInstanceOf(ForbiddenError);
    const [row] = await db.select().from(task).where(eq(task.id, t.id));
    expect(row.branchId).toBe(veg.id);
    expect(row.critical).toBe(false);
  });
});

describe("L1: the Admins latch under interleaved grant and claim", () => {
  beforeEach(resetDatabase);

  it("ends latched whichever of the two commits first", async () => {
    const { community: c, branch: b, alice, bob } = await createFixtures();
    const t = await insertTask(c.id, b.id, alice.id, { capacity: 2 });

    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const claim = db.transaction(async (tx) => {
      await performClaimInTx(tx, bob, t.id);
      await gate;
    });
    await sleep(150);
    // The grant is attached (and the latch read made) while the claim is open.
    const attach = db.transaction(async (tx) => {
      await tx.insert(permissionGrant).values({ communityId: c.id, moduleKey: "admin", taskId: t.id });
      await latchAdminsEverClaimedForTask(tx, c.id, t.id);
    });
    await sleep(250);
    release();
    await Promise.all([claim, attach]);

    const [row] = await db.select().from(community).where(eq(community.id, c.id));
    expect(row.adminsEverClaimed).toBe(true);
  });
});
