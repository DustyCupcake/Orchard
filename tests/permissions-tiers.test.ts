import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { branch, branchPermissionModule, cycle, settingsChange } from "@/db/schema";
import {
  addBranchPermissionLink,
  LINKABLE_PERMISSION_MODULE_KEYS,
  listBranchPermissionLinks,
  listLinkedModuleKeys,
  removeBranchPermissionLink,
  setBranchPermissionLinks,
} from "@/lib/branch-permission-modules";
import {
  applyTaskGrantSelection,
  canAttachGrant,
  requireCanAttachGrant,
  resolveGrantAttach,
} from "@/lib/grant-attach";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import { activateProposal, createProposal } from "@/lib/proposals";
import {
  listGrantingTaskIds,
  listModuleKeysGrantedByTask,
  PERMISSION_MODULE_KEYS,
  setModuleOpen,
  TASK_GRANTABLE_PERMISSION_MODULE_KEYS,
  type PermissionModuleKey,
} from "@/lib/permissions";
import { createFixtures, holdAdminsTask, holdGrantTask, insertMember, insertTask, resetDatabase } from "./helpers";

// Slice 2 of docs/plans/permissions-overhaul-plan.md: who may attach which
// grant. Curation is CLOSED here (a fixture community) and Admins is held by
// carol, so alice, bob and dave are ordinary members unless a test gives them
// a curation task. Without a held Admins task every member is an admin (the
// bootstrap), which one test pins on purpose.

const SENSITIVE: PermissionModuleKey[] = ["admin", "support", "backstop", "budget", "conflict_team", "announcements"];

async function setup() {
  const fx = await createFixtures();
  const fruit = fx.branch;
  const [veg] = await db.insert(branch).values({ communityId: fx.community.id, name: "Veg" }).returning();
  const [event] = await db
    .insert(cycle)
    .values({ communityId: fx.community.id, name: "Summer", status: "active" })
    .returning();
  const carol = await insertMember(fx.community.id, "Carol");
  await holdAdminsTask(carol, fruit.id);
  const dave = await insertMember(fx.community.id, "Dave");
  const fruitTask = await insertTask(fx.community.id, fruit.id, carol.id, { title: "Fruit chore" });
  const vegTask = await insertTask(fx.community.id, veg.id, carol.id, { title: "Veg chore" });
  const vegEventTask = await insertTask(fx.community.id, veg.id, carol.id, { title: "Veg in Summer", cycleId: event.id });
  return { ...fx, fruit, veg, event, carol, dave, fruitTask, vegTask, vegEventTask };
}
type Setup = Awaited<ReturnType<typeof setup>>;

async function link(s: Setup, branchId: string, ...modules: PermissionModuleKey[]) {
  for (const m of modules) await addBranchPermissionLink(s.carol, branchId, m);
}

async function can(actor: Setup["alice"], t: { communityId: string; branchId: string; cycleId: string | null }, k: PermissionModuleKey) {
  return canAttachGrant(actor, t, k);
}

describe("the grant tiers: branch curators", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("attach a linked module in their own branch, plus the two branch-level roles with no link", async () => {
    const s = await setup();
    await holdGrantTask(s.alice, s.fruit.id, "task_curation");
    await link(s, s.fruit.id, "kitchen");

    expect(await can(s.alice, s.fruitTask, "kitchen")).toBe(true);
    expect(await can(s.alice, s.fruitTask, "branch_coordination")).toBe(true);
    expect(await can(s.alice, s.fruitTask, "task_curation")).toBe(true);
    await requireCanAttachGrant(s.alice, s.fruitTask, "kitchen");

    const result = await applyTaskGrantSelection(s.alice, s.fruitTask.id, new Set(["kitchen", "task_curation"]));
    expect(result.added.sort()).toEqual(["kitchen", "task_curation"]);
    expect([...(await listModuleKeysGrantedByTask(s.community.id, s.fruitTask.id))].sort()).toEqual([
      "kitchen",
      "task_curation",
    ]);
  });

  it("are refused an unlinked module, a sensitive module, the community-wide pair and a task outside their scope", async () => {
    const s = await setup();
    await holdGrantTask(s.alice, s.fruit.id, "task_curation");
    await link(s, s.fruit.id, "kitchen");

    expect(await can(s.alice, s.fruitTask, "recruitment")).toBe(false);
    await expect(requireCanAttachGrant(s.alice, s.fruitTask, "recruitment")).rejects.toThrow(ForbiddenError);
    for (const k of SENSITIVE) expect(await can(s.alice, s.fruitTask, k)).toBe(false);
    await expect(requireCanAttachGrant(s.alice, s.fruitTask, "budget")).rejects.toThrow(/admin/i);
    expect(await can(s.alice, s.fruitTask, "community_coordination")).toBe(false);
    expect(await can(s.alice, s.fruitTask, "community_task_curation")).toBe(false);
    // Linked to Fruit, but the task is in Veg, and a Veg link does not help a Fruit curator.
    expect(await can(s.alice, s.vegTask, "kitchen")).toBe(false);
    expect(await can(s.alice, s.vegEventTask, "task_curation")).toBe(false);
    await link(s, s.veg.id, "recruitment");
    expect(await can(s.alice, s.fruitTask, "recruitment")).toBe(false);

    // Even a link cannot hand them the community-wide pair.
    await link(s, s.fruit.id, "community_coordination");
    expect(await can(s.alice, s.fruitTask, "community_coordination")).toBe(false);

    const result = await applyTaskGrantSelection(s.alice, s.vegTask.id, new Set(["kitchen"]));
    expect(result.added).toEqual([]);
    expect(await listModuleKeysGrantedByTask(s.community.id, s.vegTask.id)).toEqual(new Set());
  });

  it("have a link to one branch count only on tasks in that branch, whatever event they sit in", async () => {
    const s = await setup();
    await holdGrantTask(s.alice, s.veg.id, "task_curation");
    await link(s, s.veg.id, "kitchen");
    // A Veg task placed in an event is still a Veg task for a branch curator.
    expect(await can(s.alice, s.vegEventTask, "kitchen")).toBe(true);
  });
});

describe("the grant tiers: community curators and open curation", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("a community curator attaches unlinked modules anywhere and the community-wide pair, never a sensitive one", async () => {
    const s = await setup();
    await holdGrantTask(s.dave, s.fruit.id, "community_task_curation");
    for (const t of [s.fruitTask, s.vegTask, s.vegEventTask]) {
      for (const k of ["kitchen", "recruitment", "community_coordination", "community_task_curation", "branch_coordination"] as const) {
        expect(await can(s.dave, t, k)).toBe(true);
      }
      for (const k of SENSITIVE) expect(await can(s.dave, t, k)).toBe(false);
    }
    await applyTaskGrantSelection(s.dave, s.vegTask.id, new Set(["recruitment", "kitchen"]));
    expect([...(await listModuleKeysGrantedByTask(s.community.id, s.vegTask.id))].sort()).toEqual(["kitchen", "recruitment"]);
  });

  it("an event-placed curation task covers that event's tasks in any branch, and nothing outside it", async () => {
    const s = await setup();
    await holdGrantTask(s.alice, s.fruit.id, "task_curation", s.event.id);
    expect(await can(s.alice, s.vegEventTask, "recruitment")).toBe(true);
    expect(await can(s.alice, s.vegTask, "recruitment")).toBe(false);
    expect(await can(s.alice, s.vegEventTask, "budget")).toBe(false);
  });

  it("open curation does not widen who may attach: only granted curation counts", async () => {
    const s = await setup();
    await setModuleOpen(s.carol, "task_curation", true);
    await setModuleOpen(s.carol, "community_task_curation", true);
    // Everyone may shape tasks now, but handing out permissions stays with
    // granted curators and admins, as it was admin-only before this slice.
    for (const k of PERMISSION_MODULE_KEYS) expect(await can(s.bob, s.fruitTask, k)).toBe(false);
    // A real curator is unaffected by the open flag.
    await holdGrantTask(s.dave, s.fruit.id, "community_task_curation");
    expect(await can(s.dave, s.fruitTask, "kitchen")).toBe(true);
    expect(await can(s.dave, s.fruitTask, "budget")).toBe(false);
  });

  it("a task in another community is out of scope for everyone, admins included", async () => {
    const s = await setup();
    const other = await createFixtures();
    const foreign = { communityId: other.community.id, branchId: other.branch.id, cycleId: null };
    expect(await can(s.carol, foreign, "kitchen")).toBe(false);
  });
});

describe("the grant tiers: admins and the sensitive tier", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("only an admin attaches budget or admin, and an admin attaches anything anywhere", async () => {
    const s = await setup();
    await holdGrantTask(s.dave, s.fruit.id, "community_task_curation");
    await holdGrantTask(s.alice, s.fruit.id, "task_curation");
    for (const k of PERMISSION_MODULE_KEYS) {
      expect(await can(s.carol, s.vegEventTask, k), `carol ${k}`).toBe(true);
    }
    for (const k of ["budget", "admin"] as const) {
      expect(await can(s.dave, s.fruitTask, k)).toBe(false);
      expect(await can(s.alice, s.fruitTask, k)).toBe(false);
      expect(await can(s.bob, s.fruitTask, k)).toBe(false);
    }
  });

  it("the Admins bootstrap counts as admin, so a fresh community can set itself up", async () => {
    const fx = await createFixtures();
    const t = await insertTask(fx.community.id, fx.branch.id, fx.alice.id);
    // No Admins task is held yet: every member passes requireAdmins.
    expect(await canAttachGrant(fx.bob, t, "budget")).toBe(true);
    expect(await canAttachGrant(fx.bob, t, "admin")).toBe(true);
  });

  it("budget is an ordinary sensitive module on the task path: TASK_GRANTABLE covers it and an admin attaches it", async () => {
    const s = await setup();
    expect([...TASK_GRANTABLE_PERMISSION_MODULE_KEYS].sort()).toEqual([...PERMISSION_MODULE_KEYS].sort());

    const result = await applyTaskGrantSelection(s.carol, s.fruitTask.id, new Set(["budget"]));
    expect(result.added).toEqual(["budget"]);
    expect(await listGrantingTaskIds(s.community.id, "budget")).toEqual([s.fruitTask.id]);

    // The same request from a community curator is kept back, silently.
    await holdGrantTask(s.dave, s.fruit.id, "community_task_curation");
    const second = await applyTaskGrantSelection(s.dave, s.vegTask.id, new Set(["budget", "kitchen"]));
    expect(second.added).toEqual(["kitchen"]);
    expect(second.kept).toEqual(["budget"]);
    expect(await listGrantingTaskIds(s.community.id, "budget")).toEqual([s.fruitTask.id]);
  });

  it("proposal activation attaches budget for an admin and skips it for a curator", async () => {
    const s = await setup();
    await holdGrantTask(s.dave, s.fruit.id, "community_task_curation");
    const activation = { branchId: s.fruit.id, effort: "one_off" as const, effortMagnitude: { duration: "few_hours" } };

    const p1 = await createProposal(s.bob, { title: "By a curator" });
    const { task: t1 } = await activateProposal(s.dave, p1.id, { ...activation, grantModuleKeys: ["budget", "kitchen"] });
    expect([...(await listModuleKeysGrantedByTask(s.community.id, t1.id))]).toEqual(["kitchen"]);

    const p2 = await createProposal(s.bob, { title: "By an admin" });
    const { task: t2 } = await activateProposal(s.carol, p2.id, { ...activation, grantModuleKeys: ["budget"] });
    expect([...(await listModuleKeysGrantedByTask(s.community.id, t2.id))]).toEqual(["budget"]);
  });
});

describe("removal follows the same rules", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("a branch curator removes a linked grant but silently keeps one they could not have attached", async () => {
    const s = await setup();
    await holdGrantTask(s.alice, s.fruit.id, "task_curation");
    await link(s, s.fruit.id, "kitchen");
    // The task already carries a linked, an unlinked and a sensitive grant (attached by the admin).
    await applyTaskGrantSelection(s.carol, s.fruitTask.id, new Set(["kitchen", "recruitment", "budget"]));

    // Alice submits an empty selection: the form could not show her the two she cannot touch.
    const result = await applyTaskGrantSelection(s.alice, s.fruitTask.id, new Set());
    expect(result.removed).toEqual(["kitchen"]);
    expect(result.kept.sort()).toEqual(["budget", "recruitment"]);
    expect([...(await listModuleKeysGrantedByTask(s.community.id, s.fruitTask.id))].sort()).toEqual(["budget", "recruitment"]);
  });

  it("a forged selection cannot add what the actor may not attach, and leaves the rest alone", async () => {
    const s = await setup();
    await holdGrantTask(s.alice, s.fruit.id, "task_curation");
    const result = await applyTaskGrantSelection(s.alice, s.fruitTask.id, new Set(["admin", "budget", "kitchen"]));
    expect(result.added).toEqual([]);
    expect(await listModuleKeysGrantedByTask(s.community.id, s.fruitTask.id)).toEqual(new Set());
  });

  it("only an admin removes a sensitive grant", async () => {
    const s = await setup();
    await holdGrantTask(s.dave, s.fruit.id, "community_task_curation");
    await applyTaskGrantSelection(s.carol, s.fruitTask.id, new Set(["budget"]));
    await applyTaskGrantSelection(s.dave, s.fruitTask.id, new Set());
    expect(await listGrantingTaskIds(s.community.id, "budget")).toEqual([s.fruitTask.id]);
    await applyTaskGrantSelection(s.carol, s.fruitTask.id, new Set());
    expect(await listGrantingTaskIds(s.community.id, "budget")).toEqual([]);
  });

  it("refuses a task that is not in the actor's community", async () => {
    const s = await setup();
    const other = await createFixtures();
    const t = await insertTask(other.community.id, other.branch.id, other.alice.id);
    await expect(applyTaskGrantSelection(s.carol, t.id, new Set(["kitchen"]))).rejects.toThrow(NotFoundError);
  });
});

describe("resolveGrantAttach reasons (what the edit page shows)", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("explains each refusal, and allows nothing to someone with no scope", async () => {
    const s = await setup();
    await holdGrantTask(s.alice, s.fruit.id, "task_curation");
    const d = await resolveGrantAttach(s.alice, s.fruitTask);
    const reason = (k: PermissionModuleKey) => {
      const x = d.get(k)!;
      return x.allowed ? null : x.reason;
    };
    expect(reason("budget")).toMatch(/admin/i);
    expect(reason("community_coordination")).toMatch(/community curators/i);
    expect(reason("recruitment")).toMatch(/linked/i);
    expect(reason("kitchen")).toMatch(/linked/i);
    expect(reason("task_curation")).toBeNull();

    const none = await resolveGrantAttach(s.bob, s.fruitTask);
    expect([...none.values()].some((x) => x.allowed)).toBe(false);
    expect(d.size).toBe(PERMISSION_MODULE_KEYS.length);
  });
});

describe("branch links", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("an admin adds, lists and removes links, and each change is logged", async () => {
    const s = await setup();
    await addBranchPermissionLink(s.carol, s.fruit.id, "kitchen");
    await addBranchPermissionLink(s.carol, s.fruit.id, "kitchen"); // idempotent
    await addBranchPermissionLink(s.carol, s.veg.id, "recruitment");
    expect(await listLinkedModuleKeys(s.community.id, s.fruit.id)).toEqual(new Set(["kitchen"]));
    expect((await listBranchPermissionLinks(s.community.id)).map((l) => `${l.branchId}:${l.moduleKey}`).sort()).toEqual(
      [`${s.fruit.id}:kitchen`, `${s.veg.id}:recruitment`].sort(),
    );

    await removeBranchPermissionLink(s.carol, s.fruit.id, "kitchen");
    await removeBranchPermissionLink(s.carol, s.fruit.id, "kitchen"); // nothing to remove, nothing logged
    expect(await listLinkedModuleKeys(s.community.id, s.fruit.id)).toEqual(new Set());

    const log = await db
      .select()
      .from(settingsChange)
      .where(and(eq(settingsChange.communityId, s.community.id), eq(settingsChange.entity, "permission_grant")));
    const mine = log.filter((r) => r.field === "branchLinkedModule");
    expect(mine.map((r) => r.action).sort()).toEqual(["created", "created", "deleted"]);
    expect(mine.every((r) => r.actorId === s.carol.id)).toBe(true);
    expect(mine.some((r) => r.entityLabel === "Branch link: Fruit" && r.action === "deleted")).toBe(true);
  });

  it("setBranchPermissionLinks makes a branch's links exactly the given set", async () => {
    const s = await setup();
    await setBranchPermissionLinks(s.carol, s.fruit.id, ["kitchen", "recruitment"]);
    await setBranchPermissionLinks(s.carol, s.fruit.id, ["recruitment", "shift_management"]);
    expect(await listLinkedModuleKeys(s.community.id, s.fruit.id)).toEqual(new Set(["recruitment", "shift_management"]));
  });

  it("is admin-only", async () => {
    const s = await setup();
    await holdGrantTask(s.dave, s.fruit.id, "community_task_curation");
    for (const actor of [s.alice, s.dave]) {
      await expect(addBranchPermissionLink(actor, s.fruit.id, "kitchen")).rejects.toThrow(ForbiddenError);
      await expect(removeBranchPermissionLink(actor, s.fruit.id, "kitchen")).rejects.toThrow(ForbiddenError);
      await expect(setBranchPermissionLinks(actor, s.fruit.id, ["kitchen"])).rejects.toThrow(ForbiddenError);
    }
    expect(await listBranchPermissionLinks(s.community.id)).toEqual([]);
  });

  it("refuses sensitive modules, writing nothing, and a branch from another community", async () => {
    const s = await setup();
    for (const k of SENSITIVE) {
      await expect(addBranchPermissionLink(s.carol, s.fruit.id, k)).rejects.toThrow(/admin-only/);
    }
    await expect(setBranchPermissionLinks(s.carol, s.fruit.id, ["kitchen", "budget"])).rejects.toThrow(/admin-only/);
    expect(await listBranchPermissionLinks(s.community.id)).toEqual([]);
    expect(LINKABLE_PERMISSION_MODULE_KEYS.some((k) => SENSITIVE.includes(k))).toBe(false);

    const other = await createFixtures();
    await expect(addBranchPermissionLink(s.carol, other.branch.id, "kitchen")).rejects.toThrow(NotFoundError);
  });

  it("deleting a branch takes its links with it", async () => {
    const s = await setup();
    const [temp] = await db.insert(branch).values({ communityId: s.community.id, name: "Temp" }).returning();
    await addBranchPermissionLink(s.carol, temp.id, "kitchen");
    await addBranchPermissionLink(s.carol, s.fruit.id, "kitchen");
    await db.delete(branch).where(eq(branch.id, temp.id));
    const rows = await db.select().from(branchPermissionModule).where(eq(branchPermissionModule.communityId, s.community.id));
    expect(rows.map((r) => r.branchId)).toEqual([s.fruit.id]);
  });
});
