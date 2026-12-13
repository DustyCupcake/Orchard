import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { community, cycle, member, openPermissionGrant, permissionGrant, task, taskAssignment } from "@/db/schema";
import { getOrCreateCommunity } from "@/lib/community";
import { isCurationOpen, isCuratorFor, requireCuratorFor } from "@/lib/curation";
import { ForbiddenError } from "@/lib/errors";
import { founderBootstrapFor, getFounderId } from "@/lib/founder";
import { firstLoginDestination } from "@/lib/first-login";
import {
  claimFoundingTasks,
  computeFoundingSetup,
  createSetupTasks,
  listFoundingRoleStatus,
  listSetupPresets,
  setupDefaultsReview,
} from "@/lib/founding-setup";
import { setBranchPermissionLinks } from "@/lib/branch-permission-modules";
import { addPermissionGrant } from "@/lib/permissions";
import { createBranch, isAdmin, requireAdmins, updateCommunity } from "@/lib/settings";
import { createCycle } from "@/lib/cycles";
import { claimTask } from "@/lib/tasks/lifecycle";
import { createTask } from "@/lib/tasks/crud";
import { createFixtures, insertTask, resetDatabase } from "./helpers";

// docs/plans/permissions-overhaul-plan.md §4 and §4.1 (slice 8): a community
// created through the app starts with curation closed and the founder
// standing in as admin and curator until Admins and community coordination
// are held, and a walkthrough with computed steps creates the tasks that hold
// them.

const earlier = new Date("2026-01-01T00:00:00Z");
const later = new Date("2026-02-01T00:00:00Z");

async function foundingCommunity() {
  await resetDatabase();
  const c = await getOrCreateCommunity();
  const [founder] = await db
    .insert(member)
    .values({ communityId: c.id, name: "Founder", joinedAt: earlier })
    .returning();
  const [second] = await db
    .insert(member)
    .values({ communityId: c.id, name: "Second", joinedAt: later })
    .returning();
  const [third] = await db
    .insert(member)
    .values({ communityId: c.id, name: "Third", joinedAt: new Date("2026-03-01T00:00:00Z") })
    .returning();
  const fruit = await createBranch(founder, { name: "Fruit" });
  return { c, founder, second, third, fruit };
}

type Fc = Awaited<ReturnType<typeof foundingCommunity>>;

async function grantsOf(taskId: string) {
  const rows = await db.select({ k: permissionGrant.moduleKey }).from(permissionGrant).where(eq(permissionGrant.taskId, taskId));
  return rows.map((r) => r.k).sort();
}

async function taskByTitle(c: Fc["c"], title: string) {
  const [row] = await db.select().from(task).where(and(eq(task.communityId, c.id), eq(task.title, title)));
  return row;
}

describe("a new community starts with curation closed", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("has no open curation rows, and is flagged as a founding community", async () => {
    const c = await getOrCreateCommunity();
    expect(c.foundingBootstrap).toBe(true);
    expect(await db.select().from(openPermissionGrant).where(eq(openPermissionGrant.communityId, c.id))).toEqual([]);
    expect(await isCurationOpen(c.id)).toBe(false);
  });

  it("leaves an existing community untouched: open curation stays open and every member is still the bootstrap admin", async () => {
    const fx = await createFixtures();
    expect(fx.community.foundingBootstrap).toBe(false);
    await db.insert(openPermissionGrant).values([
      { communityId: fx.community.id, moduleKey: "task_curation", openedBy: null },
      { communityId: fx.community.id, moduleKey: "community_task_curation", openedBy: null },
    ]);
    expect(await isCurationOpen(fx.community.id)).toBe(true);
    // The old Admins bootstrap: nobody has claimed, so every member passes.
    expect(await isAdmin(fx.alice)).toBe(true);
    expect(await isAdmin(fx.bob)).toBe(true);
    expect(await founderBootstrapFor(fx.alice)).toEqual({ admin: false, curator: false });
    const t = await createTask(fx.bob, {
      branchId: fx.branch.id,
      title: "Anyone can",
      effort: "one_off",
      effortMagnitude: { duration: "few_hours" },
    });
    expect(t.title).toBe("Anyone can");
  });

  it("an existing community whose curation is closed keeps the every-member admin bootstrap", async () => {
    const fx = await createFixtures();
    // No flag, no open rows, no Admins task: exactly the pre-slice-8 state.
    expect(await isAdmin(fx.bob)).toBe(true);
    await expect(requireCuratorFor(fx.bob, { branchId: fx.branch.id, cycleId: null })).resolves.toBeUndefined();
  });
});

describe("the founder bootstrap", () => {
  let fc: Fc;
  beforeEach(async () => {
    fc = await foundingCommunity();
  });

  it("identifies the founder as the earliest member", async () => {
    expect(await getFounderId(fc.c.id)).toBe(fc.founder.id);
  });

  it("lets the founder through the admin and curation gates", async () => {
    await expect(requireAdmins(fc.founder)).resolves.toBeUndefined();
    expect(await isCuratorFor(fc.founder, { branchId: fc.fruit.id, cycleId: null })).toBe(true);
    const t = await createTask(fc.founder, {
      branchId: fc.fruit.id,
      title: "First task",
      effort: "one_off",
      effortMagnitude: { duration: "few_hours" },
    });
    expect(t.createdBy).toBe(fc.founder.id);
    expect(await founderBootstrapFor(fc.founder)).toEqual({ admin: true, curator: true });
  });

  it("does not open the community to a second or third member", async () => {
    for (const m of [fc.second, fc.third]) {
      await expect(requireAdmins(m)).rejects.toThrow(ForbiddenError);
      expect(await isAdmin(m)).toBe(false);
      expect(await isCuratorFor(m, { branchId: fc.fruit.id, cycleId: null })).toBe(false);
      await expect(
        createTask(m, { branchId: fc.fruit.id, title: "Nope", effort: "one_off", effortMagnitude: { duration: "few_hours" } }),
      ).rejects.toThrow(ForbiddenError);
      expect(await founderBootstrapFor(m)).toEqual({ admin: false, curator: false });
    }
  });

  it("ends the admin half when someone holds an admin-granting task, whoever it is", async () => {
    const admins = await insertTask(fc.c.id, fc.fruit.id, fc.founder.id, { title: "Admins" });
    await addPermissionGrant(fc.founder, "admin", admins.id);
    // The task exists but nobody holds it: still the founder alone.
    await expect(requireAdmins(fc.founder)).resolves.toBeUndefined();
    await expect(requireAdmins(fc.second)).rejects.toThrow(ForbiddenError);

    await claimTask(fc.second, admins.id);
    await expect(requireAdmins(fc.second)).resolves.toBeUndefined();
    // The founder is an ordinary member again: not an admin any more.
    await expect(requireAdmins(fc.founder)).rejects.toThrow(ForbiddenError);
    expect((await founderBootstrapFor(fc.founder)).admin).toBe(false);
  });

  it("ends the curator half when someone holds community coordination, and the bootstrap is over once both are held", async () => {
    const admins = await insertTask(fc.c.id, fc.fruit.id, fc.founder.id, { title: "Admins" });
    await addPermissionGrant(fc.founder, "admin", admins.id);
    const coord = await insertTask(fc.c.id, fc.fruit.id, fc.founder.id, { title: "Coordination" });
    await addPermissionGrant(fc.founder, "community_coordination", coord.id);
    await addPermissionGrant(fc.founder, "community_task_curation", coord.id);

    await claimTask(fc.second, admins.id);
    // Admins held, coordination not: the founder is no admin, still a curator.
    expect(await founderBootstrapFor(fc.founder)).toEqual({ admin: false, curator: true });
    expect(await isCuratorFor(fc.founder, { branchId: fc.fruit.id, cycleId: null })).toBe(true);

    await claimTask(fc.third, coord.id);
    expect(await founderBootstrapFor(fc.founder)).toEqual({ admin: false, curator: false });
    expect(await isCuratorFor(fc.founder, { branchId: fc.fruit.id, cycleId: null })).toBe(false);
    // The holders now have what the founder stood in for.
    expect(await isCuratorFor(fc.third, { branchId: fc.fruit.id, cycleId: null })).toBe(true);
    await expect(requireAdmins(fc.second)).resolves.toBeUndefined();
  });

  it("an event-placed coordination task does not end the community-wide stand-in", async () => {
    const [ev] = await db
      .insert(cycle)
      .values({ communityId: fc.c.id, name: "Summer" })
      .returning();
    const coord = await insertTask(fc.c.id, fc.fruit.id, fc.founder.id, { title: "Summer coordination", cycleId: ev.id });
    await addPermissionGrant(fc.founder, "community_coordination", coord.id);
    await claimTask(fc.second, coord.id);
    expect((await founderBootstrapFor(fc.founder)).curator).toBe(true);
  });

  it("a founding community with no members yet has no founder", async () => {
    await resetDatabase();
    const empty = await getOrCreateCommunity();
    expect(await getFounderId(empty.id)).toBeNull();
  });
});

describe("the preset step", () => {
  let fc: Fc;
  beforeEach(async () => {
    fc = await foundingCommunity();
    await createBranch(fc.founder, { name: "Seed" });
    await updateCommunity(fc.founder, { modulesEnabled: ["budget", "kitchen"] });
  });

  it("offers Admins, community coordination, a coordination task per branch and an owner per enabled module", async () => {
    const presets = await listSetupPresets(fc.c.id);
    expect(presets.map((p) => p.title).sort()).toEqual(
      ["Admins", "Budget owner", "Community coordination", "Fruit coordination", "Kitchen owner", "Seed coordination"].sort(),
    );
    expect(presets.find((p) => p.key === "admin")?.defaultEndorsed).toBe(true);
    expect(presets.find((p) => p.key === "module:kitchen")?.defaultEndorsed).toBe(false);
    expect(presets.every((p) => !p.present)).toBe(true);
  });

  it("turns confirmation on only for the tasks that asked, leaving the period to the community default", async () => {
    await createSetupTasks(fc.founder, fc.fruit.id, [
      { key: "admin", endorsed: false, confirmation: false },
      { key: "community_coordination", endorsed: false, confirmation: true },
      { key: "module:budget", endorsed: false, confirmation: true },
    ]);
    const admins = await taskByTitle(fc.c, "Admins");
    const coord = await taskByTitle(fc.c, "Community coordination");
    const budget = await taskByTitle(fc.c, "Budget owner");
    expect(admins.confirmationRequired).toBe(false);
    expect(coord.confirmationRequired).toBe(true);
    expect(coord.confirmationPeriodMonths).toBeNull();
    expect(budget.confirmationRequired).toBe(true);
  });

  it("creates the chosen tasks with the right grants, placement and openness", async () => {
    const created = await createSetupTasks(fc.founder, fc.fruit.id, [
      { key: "admin", endorsed: true, confirmation: false },
      { key: "community_coordination", endorsed: true, confirmation: true },
      { key: `branch:${fc.fruit.id}`, endorsed: false, confirmation: false },
      { key: "module:budget", endorsed: false, confirmation: false },
      { key: "module:kitchen", endorsed: false, confirmation: false },
    ]);
    expect(created.map((c) => c.title).sort()).toEqual(
      ["Admins", "Budget owner", "Community coordination", "Fruit coordination", "Kitchen owner"].sort(),
    );

    const admins = await taskByTitle(fc.c, "Admins");
    expect(await grantsOf(admins.id)).toEqual(["admin"]);
    expect(admins.cycleId).toBeNull();
    expect(admins.openness).toBe("community_endorsed");
    expect(admins.endorsementThreshold).toBe(2);
    expect(admins.browsePeriodEnd).not.toBeNull();
    expect(admins.capacity).toBeNull();

    const coord = await taskByTitle(fc.c, "Community coordination");
    expect(await grantsOf(coord.id)).toEqual(["community_coordination", "community_task_curation"]);

    const fruit = await taskByTitle(fc.c, "Fruit coordination");
    expect(await grantsOf(fruit.id)).toEqual(["branch_coordination", "task_curation"]);
    expect(fruit.branchId).toBe(fc.fruit.id);
    expect(fruit.openness).toBe("request");
    expect(fruit.capacity).toBe(2);

    expect(await grantsOf((await taskByTitle(fc.c, "Budget owner")).id)).toEqual(["budget"]);
    const kitchen = await taskByTitle(fc.c, "Kitchen owner");
    expect(await grantsOf(kitchen.id)).toEqual(["kitchen"]);
    expect(kitchen.capacity).toBe(1);
  });

  it("creates only what the founder leaves ticked, and nothing twice", async () => {
    const first = await createSetupTasks(fc.founder, fc.fruit.id, [{ key: "admin", endorsed: false, confirmation: false }]);
    expect(first).toHaveLength(1);
    const again = await createSetupTasks(fc.founder, fc.fruit.id, [
      { key: "admin", endorsed: false, confirmation: false },
      { key: "community_coordination", endorsed: false, confirmation: false },
    ]);
    expect(again.map((c) => c.title)).toEqual(["Community coordination"]);
    expect(await db.select().from(task).where(eq(task.title, "Admins"))).toHaveLength(1);
    const presets = await listSetupPresets(fc.c.id);
    expect(presets.find((p) => p.key === "admin")?.present).toBe(true);
    expect(presets.find((p) => p.key === "community_coordination")?.present).toBe(true);
  });

  it("refuses somebody who is not the founder or an admin, and an unknown preset", async () => {
    await expect(
      createSetupTasks(fc.second, fc.fruit.id, [{ key: "admin", endorsed: false, confirmation: false }]),
    ).rejects.toThrow(ForbiddenError);
    await expect(
      createSetupTasks(fc.founder, fc.fruit.id, [{ key: "module:nonsense", endorsed: false, confirmation: false }]),
    ).rejects.toThrow("suggested tasks");
  });

  it("lets the founder claim Admins and community coordination, ending the bootstrap", async () => {
    await createSetupTasks(fc.founder, fc.fruit.id, [
      { key: "admin", endorsed: true, confirmation: false },
      { key: "community_coordination", endorsed: true, confirmation: false },
    ]);
    const claimed = await claimFoundingTasks(fc.founder, ["admin", "community_coordination"]);
    expect(claimed.sort()).toEqual(["admin", "community_coordination"]);
    const roles = await listFoundingRoleStatus(fc.founder);
    expect(roles.every((r) => r.heldByActor)).toBe(true);
    // Held by the founder themselves: they pass as a holder, and the stand-in is over.
    await expect(requireAdmins(fc.founder)).resolves.toBeUndefined();
    await expect(requireAdmins(fc.second)).rejects.toThrow(ForbiddenError);
    expect(await founderBootstrapFor(fc.founder)).toEqual({ admin: false, curator: false });
    expect(await isCuratorFor(fc.founder, { branchId: fc.fruit.id, cycleId: null })).toBe(true);
    // Claiming again changes nothing.
    expect(await claimFoundingTasks(fc.founder, ["admin"])).toEqual([]);
  });

  it("the founder can link branches to modules through the setup", async () => {
    await setBranchPermissionLinks(fc.founder, fc.fruit.id, ["kitchen"]);
    const rows = await db.query.branchPermissionModule.findMany({ where: (t, { eq: e }) => e(t.branchId, fc.fruit.id) });
    expect(rows.map((r) => r.moduleKey)).toEqual(["kitchen"]);
    await expect(setBranchPermissionLinks(fc.second, fc.fruit.id, ["kitchen"])).rejects.toThrow(ForbiddenError);
  });
});

describe("the computed steps", () => {
  it("follow what exists, never what was ticked", async () => {
    const fc = await foundingCommunity();
    const steps = async () => Object.fromEntries((await computeFoundingSetup(fc.founder)).steps.map((s) => [s.key, s.done]));

    // A fresh community: a branch exists (Fruit) but nothing else is done.
    expect(await steps()).toEqual({ basics: false, organisation: true, modules: false, who_holds: false, claim: false });

    await updateCommunity(fc.founder, { name: "Orchard Town", timeZone: "Europe/London" });
    expect((await steps()).basics).toBe(true);

    // Events switched on but none made: the organisation step is open again.
    await updateCommunity(fc.founder, { cyclesEnabled: true });
    expect((await steps()).organisation).toBe(false);
    await createCycle(fc.founder, { source: "blank", name: "Summer 2027" });
    expect((await steps()).organisation).toBe(true);

    await updateCommunity(fc.founder, { modulesEnabled: ["kitchen"] });
    expect((await steps()).modules).toBe(true);

    // Admins and a community coordination task exist: who_holds done, claim not.
    await createSetupTasks(fc.founder, fc.fruit.id, [
      { key: "admin", endorsed: false, confirmation: false },
      { key: "community_coordination", endorsed: false, confirmation: false },
    ]);
    expect(await steps()).toMatchObject({ who_holds: true, claim: false });

    await claimFoundingTasks(fc.founder, ["admin"]);
    expect((await steps()).claim).toBe(false); // coordination still unheld
    await claimFoundingTasks(fc.founder, ["community_coordination"]);
    const final = await computeFoundingSetup(fc.founder);
    expect(final.next).toBeNull();
    expect(final.doneCount).toBe(final.totalCount);

    // Take the coordination task away and the steps come back by themselves.
    await db.delete(permissionGrant).where(eq(permissionGrant.moduleKey, "community_coordination"));
    const after = await computeFoundingSetup(fc.founder);
    expect(after.steps.find((s) => s.key === "who_holds")?.done).toBe(false);
    expect(after.next?.key).toBe("who_holds");
  });

  it("a coordination task in every branch counts as coordination being in place", async () => {
    const fc = await foundingCommunity();
    await createSetupTasks(fc.founder, fc.fruit.id, [
      { key: "admin", endorsed: false, confirmation: false },
      { key: `branch:${fc.fruit.id}`, endorsed: false, confirmation: false },
    ]);
    const s = await computeFoundingSetup(fc.founder);
    expect(s.steps.find((x) => x.key === "who_holds")?.done).toBe(true);
  });

  it("for an existing community, shows only what is missing", async () => {
    const fx = await createFixtures();
    await db.update(community).set({ name: "Old Town", timeZone: "UTC", modulesEnabled: ["kitchen"] }).where(eq(community.id, fx.community.id));
    const admins = await insertTask(fx.community.id, fx.branch.id, fx.alice.id, { title: "Admins" });
    await addPermissionGrant(fx.alice, "admin", admins.id);
    await claimTask(fx.alice, admins.id);

    const setup = await computeFoundingSetup(fx.alice);
    expect(setup.steps.filter((s) => !s.done).map((s) => s.key)).toEqual(["who_holds", "claim"]);
    const presets = await listSetupPresets(fx.community.id);
    // Admins is already there, so only the rest is offered.
    expect(presets.find((p) => p.key === "admin")?.present).toBe(true);
    expect(presets.filter((p) => !p.present).map((p) => p.title).sort()).toEqual(
      ["Community coordination", "Fruit coordination", "Kitchen owner"].sort(),
    );
    // And an existing community keeps its own admin rules: alice holds Admins, bob does not.
    await expect(requireAdmins(fx.alice)).resolves.toBeUndefined();
    await expect(requireAdmins(fx.bob)).rejects.toThrow(ForbiddenError);
  });
});

describe("where the founder lands", () => {
  it("sends the founder of a new community to /setup once, and nobody else", async () => {
    const fc = await foundingCommunity();
    expect(await firstLoginDestination(fc.second)).not.toBe("/setup");
    expect(await firstLoginDestination(fc.founder)).toBe("/setup");
    const [stamped] = await db.select().from(member).where(eq(member.id, fc.founder.id));
    expect(stamped.gettingStartedShownAt).not.toBeNull();
    // Once: the second login is not sent back.
    expect(await firstLoginDestination(stamped)).not.toBe("/setup");
  });

  it("does not send a member of an existing community", async () => {
    const fx = await createFixtures();
    expect(await firstLoginDestination(fx.alice)).not.toBe("/setup");
  });
});

describe("the review screen", () => {
  it("lists the defaults with the tab each lives on, and the confirmation default linked to its settings tab", async () => {
    const fc = await foundingCommunity();
    const rows = await setupDefaultsReview(fc.c.id);
    expect(rows.map((r) => r.key)).toEqual(["confirmation", "staleness", "nomination", "input_round", "recruitment", "accompaniment"]);
    const confirmation = rows.find((r) => r.key === "confirmation");
    expect(confirmation?.value).toContain("12 months");
    expect(confirmation?.href).toBe("/settings?tab=operations#response-windows");
    await db.update(community).set({ defaultConfirmationPeriodMonths: 1 }).where(eq(community.id, fc.c.id));
    expect((await setupDefaultsReview(fc.c.id)).find((r) => r.key === "confirmation")?.value).toContain("1 month,");
    expect(rows.find((r) => r.key === "nomination")?.href).toContain("/settings?tab=operations");
    expect(rows.find((r) => r.key === "accompaniment")?.href).toContain("tab=recruitment");
    expect(rows.find((r) => r.key === "staleness")?.value).toContain("7 days");
  });
});

describe("holders", () => {
  it("a claim of the founding task is a real, non-shadow assignment", async () => {
    const fc = await foundingCommunity();
    await createSetupTasks(fc.founder, fc.fruit.id, [{ key: "admin", endorsed: true, confirmation: false }]);
    await claimFoundingTasks(fc.founder, ["admin"]);
    const admins = await taskByTitle(fc.c, "Admins");
    const rows = await db.select().from(taskAssignment).where(eq(taskAssignment.taskId, admins.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].isShadow).toBe(false);
    expect(rows[0].memberId).toBe(fc.founder.id);
  });
});
