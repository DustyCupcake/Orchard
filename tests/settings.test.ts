import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { community, member, permissionGrant, task, taskAssignment } from "@/db/schema";
import { removePermissionGrant } from "@/lib/permissions";
import { claimTask } from "@/lib/tasks";
import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import {
  createBranch,
  createTier,
  deleteBranch,
  deleteTier,
  getCommunity,
  listBranches,
  listCycleTypes,
  listPendingBranches,
  listTiers,
  requireAdmins,
  updateBranch,
  updateCommunity,
  updateTier,
} from "@/lib/settings";
import { updateCommunityInput } from "@/lib/settings/community";
import { listCycles } from "@/lib/cycles";
import { listProfileQuestions } from "@/lib/profile-questions";
import { listTraitAxes } from "@/lib/trait-axes";
import { listSensitiveFieldAccessRules } from "@/lib/sensitive-data";
import { listForms } from "@/lib/forms";
import { listConsentPurposes } from "@/lib/consent";
import { listTaskPacks } from "@/lib/task-packs";
import { listTasks } from "@/lib/tasks";
import { ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { createFixtures, grantPermission, insertTask, resetDatabase } from "./helpers";

describe("community settings", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("reads and narrowly updates the community", async () => {
    const { community: testCommunity, alice } = await createFixtures();
    const fetched = await getCommunity(alice);
    expect(fetched.id).toBe(testCommunity.id);

    const updated = await updateCommunity(alice, {
      name: "Renamed Community",
      cyclesEnabled: true,
      phasesEnabled: true,
    });
    expect(updated.name).toBe("Renamed Community");
    expect(updated.cyclesEnabled).toBe(true);
    expect(updated.phasesEnabled).toBe(true);
  });

  it("persists the Community date-display default without overwriting member overrides", async () => {
    const { alice, bob } = await createFixtures();
    expect((await getCommunity(alice)).defaultDateDisplayMode).toBe("exact");

    const updated = await updateCommunity(alice, { defaultDateDisplayMode: "period" });
    expect(updated.defaultDateDisplayMode).toBe("period");

    const [bobRow] = await db.select().from(member).where(eq(member.id, bob.id));
    expect(bobRow.dateDisplayMode).toBeNull();
  });

  // The zone an event's programme reads in — see src/lib/dates/timezone.ts.
  it("persists a valid Community time zone and clears it back to inherit", async () => {
    const { alice } = await createFixtures();
    expect((await getCommunity(alice)).timeZone).toBeNull();

    const updated = await updateCommunity(alice, { timeZone: "Europe/Madrid" });
    expect(updated.timeZone).toBe("Europe/Madrid");

    // Null is meaningful here, not absent: it's "let each event decide",
    // which resolves to UTC until an event sets its own.
    expect((await updateCommunity(alice, { timeZone: null })).timeZone).toBeNull();
  });

  // Rejected on write rather than stored and quietly read as UTC, which
  // would leave every time on the programme an hour out from what the
  // Community typed. The schema is the gate here — updateCommunity takes
  // an already-parsed input and the Settings action parses before calling
  // it, the same split every other field on this form has.
  it("refuses a time zone that isn't one", () => {
    expect(() => updateCommunityInput.parse({ timeZone: "Not/AZone" })).toThrow();
    expect(() => updateCommunityInput.parse({ timeZone: "" })).toThrow();
    // Null clears it back to inheriting, and is not a bad value.
    expect(updateCommunityInput.parse({ timeZone: null }).timeZone).toBeNull();
  });

  it("accepts a same-community tier as the cycle-initiation gate", async () => {
    const { alice } = await createFixtures();
    const experienced = await createTier(alice, { name: "Experienced" });

    const updated = await updateCommunity(alice, { cycleInitiationTierId: experienced.id });
    expect(updated.cycleInitiationTierId).toBe(experienced.id);
  });

  it("rejects a cycle-initiation tier from another community", async () => {
    const { alice } = await createFixtures();
    const { alice: strangerAlice } = await createFixtures();
    const strangerTier = await createTier(strangerAlice, { name: "Elsewhere" });

    await expect(
      updateCommunity(alice, { cycleInitiationTierId: strangerTier.id }),
    ).rejects.toThrow(NotFoundError);
  });
});

describe("branch settings", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("creates, lists, and updates branches scoped to the community", async () => {
    const { alice } = await createFixtures();
    const created = await createBranch(alice, { name: "Wood", description: "Build stuff" });
    expect(created.name).toBe("Wood");

    const listed = await listBranches(alice);
    // "Fruit" comes from createFixtures, plus the new "Wood".
    expect(listed.map((b) => b.name).sort()).toEqual(["Fruit", "Wood"]);

    const updated = await updateBranch(alice, created.id, { description: "Build and repair" });
    expect(updated.description).toBe("Build and repair");
  });

  it("deletes an unused branch", async () => {
    const { alice } = await createFixtures();
    const created = await createBranch(alice, { name: "Wood" });
    await deleteBranch(alice, created.id);
    expect((await listBranches(alice)).map((b) => b.id)).not.toContain(created.id);
  });

  it("rejects deleting a branch that tasks still reference", async () => {
    const { branch, alice } = await createFixtures();
    await db.insert(task).values({
      communityId: alice.communityId,
      branchId: branch.id,
      title: "Something",
      effort: "one_off",
      effortMagnitude: { duration: "few_hours" },
      createdBy: alice.id,
    });

    await expect(deleteBranch(alice, branch.id)).rejects.toThrow(ConflictError);
  });

  it("enforces tenant isolation", async () => {
    const { alice } = await createFixtures();
    const { alice: strangerAlice } = await createFixtures();
    const strangerBranch = await createBranch(strangerAlice, { name: "Elsewhere" });

    await expect(updateBranch(alice, strangerBranch.id, { name: "Hijacked" })).rejects.toThrow(
      NotFoundError,
    );
  });
});

describe("tier settings", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("creates, lists, and updates tiers, defaulting to manual criterion", async () => {
    const { alice } = await createFixtures();
    const created = await createTier(alice, { name: "Experienced" });
    expect(created.criterionType).toBe("manual");

    const listed = await listTiers(alice);
    expect(listed.map((t) => t.name)).toEqual(["Experienced"]);

    const updated = await updateTier(alice, created.id, { name: "Very Experienced" });
    expect(updated.name).toBe("Very Experienced");
  });

  it("deletes an unused tier", async () => {
    const { alice } = await createFixtures();
    const created = await createTier(alice, { name: "Experienced" });
    await deleteTier(alice, created.id);
    expect(await listTiers(alice)).toHaveLength(0);
  });

  it("rejects deleting a tier currently gating cycle initiation", async () => {
    const { alice } = await createFixtures();
    const created = await createTier(alice, { name: "Experienced" });
    await updateCommunity(alice, { cycleInitiationTierId: created.id });

    await expect(deleteTier(alice, created.id)).rejects.toThrow(ConflictError);
  });
});

describe("the settings read gate", () => {
  // Locks the community's Admins shut first. A fresh fixture has
  // adminsEverClaimed false, and requireAdmins lets *anyone* through in that
  // state as the bootstrap path — so without this, "a non-admin" would still
  // be an admin as far as the gate is concerned and the test would prove
  // nothing.
  async function adminGatedFixtures() {
    const { community: testCommunity, branch, alice, bob } = await createFixtures();
    const [adminsTask] = await db
      .insert(task)
      .values({
        communityId: testCommunity.id,
        branchId: branch.id,
        title: "Admins",
        effort: "owns_a_thing",
        effortMagnitude: { hours_per_week: 1 },
        createdBy: alice.id,
        openness: "community_endorsed",
        endorsementThreshold: 1,
        browsePeriodEnd: new Date(Date.now() + 3600000),
      })
      .returning();
    await grantPermission(testCommunity.id, "admin", adminsTask.id);
    await db.insert(taskAssignment).values({ taskId: adminsTask.id, memberId: alice.id });
    await db
      .update(community)
      .set({ adminsEverClaimed: true })
      .where(eq(community.id, testCommunity.id));
    return { testCommunity, branch, alice, bob };
  }

  // The read gate moved from the read to the write, and the loaders had to
  // move with it: while a non-Admin never saw past the refusal banner, ten of
  // these were `authorized ? … : Promise.resolve([])`. Un-gating the page
  // without un-gating them would render a settings screen whose dropdowns and
  // lists are silently empty, so each of these has to actually resolve for a
  // member who holds nothing.
  it("every loader the settings page depends on resolves for a non-admin", async () => {
    const { alice, bob } = await adminGatedFixtures();
    await createTier(alice, { name: "Cohort" });
    await expect(requireAdmins(bob)).rejects.toThrow(ForbiddenError);

    const settled = await Promise.allSettled([
      getCommunity(bob),
      listBranches(bob),
      listTiers(bob),
      listCycleTypes(bob),
      listCycles(bob),
      listProfileQuestions(bob, { includeArchived: true }),
      listTraitAxes(bob, { includeArchived: true }),
      listSensitiveFieldAccessRules(bob),
      listForms(bob, { includeArchived: true }),
      listConsentPurposes(bob),
      listTaskPacks(bob),
      listTasks(bob),
    ]);

    const refused = settled
      .map((r) => (r.status === "rejected" ? String(r.reason?.message ?? r.reason) : null))
      .filter((m): m is string => m !== null);
    expect(refused).toEqual([]);
  });

  it("hands a non-admin the settings themselves, not an empty list", async () => {
    const { alice, bob } = await adminGatedFixtures();
    await createTier(alice, { name: "Cohort" });

    // The failure mode this guards is a loader that resolves to [] rather than
    // throwing: a green test either way, and a Branches tab showing nothing.
    expect((await listTiers(bob)).map((t) => t.name)).toEqual(["Cohort"]);
    expect((await listBranches(bob)).map((b) => b.name)).toEqual(["Fruit"]);
    expect((await getCommunity(bob)).id).toBe(bob.communityId);
  });

  it("still refuses the pending-branch queue, which stays an admin work queue", async () => {
    const { bob } = await adminGatedFixtures();
    // Not a privilege so much as a fact about the data: a pending branch is a
    // request from a member awaiting confirmation, so the list is a queue of
    // member requests rather than branch configuration. It is also the one
    // loader that would throw rather than return [], since it calls
    // requireAdmins itself.
    await expect(listPendingBranches(bob)).rejects.toThrow(ForbiddenError);
  });
});

describe("Admins gate (requireAdmins)", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("allows any member before an Admins task has ever been claimed", async () => {
    const { alice, bob } = await createFixtures();
    await expect(requireAdmins(alice)).resolves.toBeUndefined();
    await expect(requireAdmins(bob)).resolves.toBeUndefined();
  });

  it("once claimed, allows only a current holder of the community_endorsed task granted the admin module", async () => {
    const { community: testCommunity, branch, alice, bob } = await createFixtures();
    const [adminsTask] = await db
      .insert(task)
      .values({
        communityId: testCommunity.id,
        branchId: branch.id,
        title: "Admins",
        effort: "owns_a_thing",
        effortMagnitude: { hours_per_week: 1 },
        createdBy: alice.id,
        openness: "community_endorsed",
        endorsementThreshold: 1,
        browsePeriodEnd: new Date(Date.now() + 3600000),
      })
      .returning();
    await grantPermission(testCommunity.id, "admin", adminsTask.id);
    await db.insert(taskAssignment).values({ taskId: adminsTask.id, memberId: alice.id });
    await db
      .update(community)
      .set({ adminsEverClaimed: true })
      .where(eq(community.id, testCommunity.id));

    await expect(requireAdmins(alice)).resolves.toBeUndefined();
    await expect(requireAdmins(bob)).rejects.toThrow(ForbiddenError);
  });

  it("is false for an ordinary task's own tags — granting is per-task now, not a tag match (Phase 63)", async () => {
    const { community: testCommunity, branch, alice } = await createFixtures();
    const [adminsTask] = await db
      .insert(task)
      .values({
        communityId: testCommunity.id,
        branchId: branch.id,
        title: "Not quite Admins",
        effort: "owns_a_thing",
        effortMagnitude: { hours_per_week: 1 },
        createdBy: alice.id,
        openness: "community_endorsed",
        tags: ["admin"],
        endorsementThreshold: 1,
        browsePeriodEnd: new Date(Date.now() + 3600000),
      })
      .returning();
    await db.insert(taskAssignment).values({ taskId: adminsTask.id, memberId: alice.id });
    // The community does have an Admins task — a different one, which Alice
    // does not hold. Without it there would be no Admins grant at all, and
    // that state is open to every member (see the last-grant tests below),
    // which would make this prove nothing about the tag.
    const realAdmins = await insertTask(testCommunity.id, branch.id, alice.id, {
      title: "Admins",
      openness: "community_endorsed",
    });
    await grantPermission(testCommunity.id, "admin", realAdmins.id);
    await db
      .update(community)
      .set({ adminsEverClaimed: true })
      .where(eq(community.id, testCommunity.id));

    await expect(requireAdmins(alice)).rejects.toThrow(ForbiddenError);
  });

  it("stays gated during a gap with no current Admins holder, once ever claimed", async () => {
    const { community: testCommunity, branch, alice } = await createFixtures();
    // An Admins grant that exists but that nobody holds right now: a role
    // waiting to be claimed, which is a different state from having no
    // Admins grant at all.
    const vacant = await insertTask(testCommunity.id, branch.id, alice.id, {
      title: "Admins",
      openness: "community_endorsed",
    });
    await grantPermission(testCommunity.id, "admin", vacant.id);
    await db
      .update(community)
      .set({ adminsEverClaimed: true })
      .where(eq(community.id, alice.communityId));

    await expect(requireAdmins(alice)).rejects.toThrow(ForbiddenError);
  });

  // A community whose Admins task has been claimed: one real Admins grant,
  // held by Alice, with the ever-claimed latch set.
  async function claimedAdmins() {
    const { community: testCommunity, branch, alice, bob } = await createFixtures();
    const adminsTask = await insertTask(testCommunity.id, branch.id, alice.id, {
      title: "Admins",
      openness: "community_endorsed",
    });
    await grantPermission(testCommunity.id, "admin", adminsTask.id);
    await db.insert(taskAssignment).values({ taskId: adminsTask.id, memberId: alice.id });
    await db.update(community).set({ adminsEverClaimed: true }).where(eq(community.id, testCommunity.id));
    return { testCommunity, branch, alice, bob };
  }

  // The way out of a community with no working Admins task. This used to be
  // a trap: the ever-claimed latch was checked first and a missing grant
  // then threw, so removing the last Admins grant locked everyone out of the
  // only screen that could create a new one.
  it("opens to every member again when no Admins grant exists, even after Admins were once claimed", async () => {
    const { alice, bob } = await createFixtures();
    await db
      .update(community)
      .set({ adminsEverClaimed: true })
      .where(eq(community.id, alice.communityId));

    await expect(requireAdmins(alice)).resolves.toBeUndefined();
    await expect(requireAdmins(bob)).resolves.toBeUndefined();
  });

  it("removing the last Admins grant asks for confirmation, then opens settings to everyone", async () => {
    const { testCommunity, branch, alice, bob } = await claimedAdmins();
    const [grant] = await db.select().from(permissionGrant).where(eq(permissionGrant.communityId, testCommunity.id));
    await expect(requireAdmins(bob)).rejects.toThrow(ForbiddenError);

    // Not without being told it is meant: the message says what it will do.
    await expect(removePermissionGrant(alice, "admin", grant!.taskId)).rejects.toThrow(/last Admins grant/);
    await expect(requireAdmins(bob)).rejects.toThrow(ForbiddenError);

    await removePermissionGrant(alice, "admin", grant!.taskId, { confirmedLastAdmin: true });
    await expect(requireAdmins(bob)).resolves.toBeUndefined();
    void branch;
  });

  it("removing one of several Admins grants needs no confirmation and keeps the gate closed", async () => {
    const { testCommunity, branch, alice, bob } = await claimedAdmins();
    const second = await insertTask(testCommunity.id, branch.id, alice.id, {
      title: "Admins (second)",
      openness: "community_endorsed",
    });
    await grantPermission(testCommunity.id, "admin", second.id);

    await removePermissionGrant(alice, "admin", second.id);
    await expect(requireAdmins(bob)).rejects.toThrow(ForbiddenError);
    await expect(requireAdmins(alice)).resolves.toBeUndefined();
  });
});

// The Admins bootstrap latch (permissions-overhaul-plan §2.6): any first
// non-shadow holder of an admin-granting task ends the "every member may"
// state, by whatever route, and the gate then counts holders whatever the
// task's openness. Before, only an endorsement set the latch.
describe("the Admins bootstrap latch", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  async function latched(communityId: string) {
    const [row] = await db.select().from(community).where(eq(community.id, communityId));
    return row.adminsEverClaimed;
  }

  it("an ordinary claim of an open Admins task passes only its holder", async () => {
    const { community: c, branch, alice, bob } = await createFixtures();
    const t = await insertTask(c.id, branch.id, alice.id, { title: "Admins", openness: "open" });
    await grantPermission(c.id, "admin", t.id);
    expect(await latched(c.id)).toBe(false);
    // Bootstrap: nobody holds it yet, so everyone passes.
    await expect(requireAdmins(bob)).resolves.toBeUndefined();

    await claimTask(alice, t.id);

    expect(await latched(c.id)).toBe(true);
    await expect(requireAdmins(alice)).resolves.toBeUndefined();
    await expect(requireAdmins(bob)).rejects.toThrow(ForbiddenError);
  });

  it("attaching admin to a task that is already held latches", async () => {
    const { community: c, branch, alice, bob } = await createFixtures();
    const t = await insertTask(c.id, branch.id, alice.id, { title: "Hosts", openness: "open" });
    await claimTask(alice, t.id);
    expect(await latched(c.id)).toBe(false);

    await grantPermission(c.id, "admin", t.id);

    expect(await latched(c.id)).toBe(true);
    await expect(requireAdmins(alice)).resolves.toBeUndefined();
    await expect(requireAdmins(bob)).rejects.toThrow(ForbiddenError);
  });

  it("a shadow does not latch it or pass the gate", async () => {
    const { community: c, branch, alice, bob } = await createFixtures();
    const t = await insertTask(c.id, branch.id, alice.id, { title: "Admins", openness: "open" });
    await grantPermission(c.id, "admin", t.id);
    await db.insert(taskAssignment).values({ taskId: t.id, memberId: bob.id, isShadow: true });
    await grantPermission(c.id, "admin", t.id);
    expect(await latched(c.id)).toBe(false);

    await claimTask(alice, t.id);
    expect(await latched(c.id)).toBe(true);
    await expect(requireAdmins(bob)).rejects.toThrow(ForbiddenError);
  });

  it("claiming a task with no admin grant does not latch it", async () => {
    const { community: c, branch, alice } = await createFixtures();
    const t = await insertTask(c.id, branch.id, alice.id, { title: "Water the trees", openness: "open" });
    await claimTask(alice, t.id);
    expect(await latched(c.id)).toBe(false);
  });

  it("migration 0140 latches communities whose admin-granting task already has a holder", async () => {
    const { community: c, branch, alice, bob } = await createFixtures();
    const t = await insertTask(c.id, branch.id, alice.id, { title: "Admins", openness: "open" });
    await grantPermission(c.id, "admin", t.id);
    // Written directly, the way a pre-fix claim left the data.
    await db.insert(taskAssignment).values({ taskId: t.id, memberId: alice.id });
    expect(await latched(c.id)).toBe(false);
    expect(bob).toBeTruthy();

    await db.execute(sql.raw(readFileSync("drizzle/0140_admins_latch_backfill.sql", "utf8")));

    expect(await latched(c.id)).toBe(true);
  });
});
