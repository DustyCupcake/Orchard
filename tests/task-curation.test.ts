import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { branch, community, cycle, openPermissionGrant, phase, task, taskAssignment } from "@/db/schema";
import { createCycle } from "@/lib/cycles";
import { commitPackImport, exportCycleAsTaskPack } from "@/lib/task-packs";
import { isCuratorFor, openCurationForNewCommunity, requireCuratorFor } from "@/lib/curation";
import { getOrCreateCommunity } from "@/lib/community";
import { ForbiddenError } from "@/lib/errors";
import { activateProposal, createProposal } from "@/lib/proposals";
import {
  addTaskDependency,
  claimAsShadow,
  claimTask,
  createRequirement,
  createTask,
  deleteRequirement,
  deleteTask,
  removeTaskDependency,
  updateRequirement,
  updateTask,
} from "@/lib/tasks";
import { setModuleOpen } from "@/lib/permissions";
import {
  createFixtures,
  holdAdminsTask,
  holdGrantTask,
  insertMember,
  insertTask,
  resetDatabase,
} from "./helpers";

// Slice 1 of docs/plans/permissions-overhaul-plan.md: shaping tasks is a
// curation act. These run with curation CLOSED (what a fixture community is,
// since only the production creation path opens it) and with Admins held by
// somebody else, so an ordinary member is genuinely ordinary: without a held
// Admins task every member is an admin (the bootstrap), and the gate would
// have nothing to refuse.

const ONE_OFF = { effort: "one_off" as const, effortMagnitude: { duration: "few_hours" } };

async function setup() {
  const fx = await createFixtures();
  const [veg] = await db
    .insert(branch)
    .values({ communityId: fx.community.id, name: "Veg" })
    .returning();
  const [event] = await db
    .insert(cycle)
    .values({ communityId: fx.community.id, name: "Summer", status: "active" })
    .returning();
  const [otherEvent] = await db
    .insert(cycle)
    .values({ communityId: fx.community.id, name: "Winter", status: "active" })
    .returning();
  // Carol holds Admins so that alice and bob are ordinary members.
  const carol = await insertMember(fx.community.id, "Carol");
  await holdAdminsTask(carol, fx.branch.id);
  const fruit = fx.branch;
  return { ...fx, fruit, veg, event, otherEvent, carol };
}

type Setup = Awaited<ReturnType<typeof setup>>;

function newTask(s: Setup, overrides: Partial<Parameters<typeof insertTask>[3]> = {}) {
  return insertTask(s.community.id, s.fruit.id, s.carol.id, overrides);
}

describe("task curation: the closed gate", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("refuses a non-curator creating a task, and lets a branch curator create in their own branch", async () => {
    const s = await setup();
    const input = { branchId: s.fruit.id, title: "Water", ...ONE_OFF };

    await expect(createTask(s.alice, input)).rejects.toThrow(ForbiddenError);

    await holdGrantTask(s.alice, s.fruit.id, "task_curation");
    const created = await createTask(s.alice, input);
    expect(created.branchId).toBe(s.fruit.id);
    // ...but only in that branch.
    await expect(createTask(s.alice, { ...input, branchId: s.veg.id })).rejects.toThrow(ForbiddenError);
  });

  it("refuses a non-curator activating a proposal, and a curator may", async () => {
    const s = await setup();
    const proposal = await createProposal(s.bob, { title: "Fix the gate" });
    const activation = { branchId: s.fruit.id, ...ONE_OFF };

    await expect(activateProposal(s.alice, proposal.id, activation)).rejects.toThrow(ForbiddenError);

    await holdGrantTask(s.alice, s.fruit.id, "task_curation");
    const { task: created } = await activateProposal(s.alice, proposal.id, {
      ...activation,
      requirements: [{ type: "custom", value: { flag: "tools" } }],
    });
    // The proposer is still credited, and the requirement attached inside the same gate.
    expect(created.createdBy).toBe(s.bob.id);
  });

  it("anyone can still propose a task", async () => {
    const s = await setup();
    const proposal = await createProposal(s.bob, { title: "Plant pears" });
    expect(proposal.status).toBe("pending");
  });

  it("refuses a non-curator changing structure, but lets a holder edit the everyday fields", async () => {
    const s = await setup();
    const t = await newTask(s);
    await claimTask(s.bob, t.id);

    await expect(updateTask(s.bob, t.id, { branchId: s.veg.id })).rejects.toThrow(ForbiddenError);
    await expect(updateTask(s.bob, t.id, { cycleId: s.event.id })).rejects.toThrow(ForbiddenError);
    await expect(updateTask(s.bob, t.id, { critical: true })).rejects.toThrow(ForbiddenError);
    await expect(updateTask(s.bob, t.id, { openness: "coordination_approved" })).rejects.toThrow(ForbiddenError);
    await expect(updateTask(s.bob, t.id, { endorsementThreshold: 3 })).rejects.toThrow(ForbiddenError);

    const edited = await updateTask(s.bob, t.id, {
      title: "Water the young trees",
      description: "Twice a week",
      effort: "ongoing",
      effortMagnitude: { hours_per_week: 3 },
      capacity: 4,
      tags: ["trees"],
    });
    expect(edited.title).toBe("Water the young trees");
    expect(edited.capacity).toBe(4);
    expect(edited.branchId).toBe(s.fruit.id);
  });

  // Review M1: content edits (and capacity, which is a gate on a full
  // grant-bearing task) were open to every member.
  it("refuses a non-holder editing content, including raising capacity on a full task (M1)", async () => {
    const s = await setup();
    const t = await newTask(s);
    await claimTask(s.carol, t.id);
    const grantTask = await holdGrantTask(s.carol, s.fruit.id, "recruitment");

    await expect(updateTask(s.bob, t.id, { title: "Hijacked" })).rejects.toThrow(ForbiddenError);
    await expect(updateTask(s.bob, t.id, { description: "x" })).rejects.toThrow(ForbiddenError);
    await expect(updateTask(s.bob, t.id, { effort: "ongoing" })).rejects.toThrow(ForbiddenError);
    await expect(updateTask(s.bob, t.id, { tags: ["x"] })).rejects.toThrow(ForbiddenError);
    await expect(updateTask(s.bob, t.id, { capacity: 5 })).rejects.toThrow(ForbiddenError);
    // The grant-bearing task is full (capacity 1, held by carol): same refusal.
    await expect(updateTask(s.bob, grantTask.id, { capacity: 5 })).rejects.toThrow(ForbiddenError);
    const [unchanged] = await db.select().from(task).where(eq(task.id, grantTask.id));
    expect(unchanged.capacity).toBe(1);
  });

  it("refuses a shadow editing content, lets a curator for the placement", async () => {
    const s = await setup();
    const t = await newTask(s);
    await claimTask(s.carol, t.id);
    await claimAsShadow(s.bob, t.id);
    await expect(updateTask(s.bob, t.id, { title: "Shadow edit" })).rejects.toThrow(ForbiddenError);

    await holdGrantTask(s.alice, s.fruit.id, "task_curation");
    const edited = await updateTask(s.alice, t.id, { title: "Curated edit", capacity: 3 });
    expect(edited.title).toBe("Curated edit");
    // Only for the placement they curate.
    const veggie = await insertTask(s.community.id, s.veg.id, s.carol.id, { title: "Veg task" });
    await expect(updateTask(s.alice, veggie.id, { title: "Nope" })).rejects.toThrow(ForbiddenError);
  });

  it("lets everyone edit content while curation is open", async () => {
    const s = await setup();
    const t = await newTask(s);
    await openCurationForNewCommunity(s.community.id);
    const edited = await updateTask(s.bob, t.id, { title: "Open edit", capacity: 2 });
    expect(edited.capacity).toBe(2);
  });

  it("does not treat resubmitting unchanged content or structure as an edit by a non-holder", async () => {
    const s = await setup();
    const t = await newTask(s, { cycleId: s.event.id });
    const same = await updateTask(s.bob, t.id, {
      title: t.title,
      description: t.description,
      capacity: t.capacity,
      tags: t.tags,
      effort: t.effort,
      effortMagnitude: t.effortMagnitude as Record<string, unknown>,
      branchId: s.fruit.id,
      cycleId: s.event.id,
    });
    expect(same.title).toBe(t.title);
  });

  it("does not treat resubmitting unchanged structure as a structural edit", async () => {
    const s = await setup();
    const t = await newTask(s, { cycleId: s.event.id, critical: true });
    await claimTask(s.bob, t.id);

    // The edit form sends every field back. A holder who only changed the
    // description must not be refused because the rest is unchanged.
    const edited = await updateTask(s.bob, t.id, {
      branchId: s.fruit.id,
      cycleId: s.event.id,
      phaseId: null,
      critical: true,
      openness: "request",
      description: "Now with detail",
    });
    expect(edited.description).toBe("Now with detail");
  });

  it("lets a holder who is not a curator edit effort, capacity and description of their own task", async () => {
    const s = await setup();
    const t = await newTask(s);
    await claimTask(s.bob, t.id);

    const edited = await updateTask(s.bob, t.id, { capacity: 2, description: "Need a hand", effortMagnitude: { duration: "full_day" } });
    expect(edited.capacity).toBe(2);
    await expect(updateTask(s.bob, t.id, { critical: true })).rejects.toThrow(ForbiddenError);
  });

  it("refuses a non-curator writing requirements and dependencies, and lets a curator", async () => {
    const s = await setup();
    const t = await newTask(s);
    const other = await newTask(s, { title: "Other" });
    const req = await createRequirement(s.carol, t.id, { type: "custom", value: { flag: "tools" } });

    await expect(createRequirement(s.bob, t.id, { type: "custom", value: { flag: "x" } })).rejects.toThrow(ForbiddenError);
    await expect(updateRequirement(s.bob, t.id, req.id, { value: { flag: "y" } })).rejects.toThrow(ForbiddenError);
    await expect(deleteRequirement(s.bob, t.id, req.id)).rejects.toThrow(ForbiddenError);
    await expect(addTaskDependency(s.bob, t.id, other.id)).rejects.toThrow(ForbiddenError);

    await holdGrantTask(s.bob, s.fruit.id, "task_curation");
    await addTaskDependency(s.bob, t.id, other.id);
    await updateRequirement(s.bob, t.id, req.id, { value: { flag: "y" } });
    await removeTaskDependency(s.bob, t.id, other.id);
    await deleteRequirement(s.bob, t.id, req.id);
  });

  it("refuses removing a dependency for a non-curator", async () => {
    const s = await setup();
    const t = await newTask(s);
    const other = await newTask(s, { title: "Other" });
    await addTaskDependency(s.carol, t.id, other.id);

    await expect(removeTaskDependency(s.bob, t.id, other.id)).rejects.toThrow(ForbiddenError);
  });

  it("lets the creator delete their own unclaimed task but nobody else, curator excepted", async () => {
    const s = await setup();
    // alice creates it directly so she is the creator
    const mine = await newTask(s, { createdBy: s.alice.id });
    const theirs = await newTask(s, { createdBy: s.carol.id, title: "Carol's" });

    await expect(deleteTask(s.bob, mine.id)).rejects.toThrow(ForbiddenError);
    await deleteTask(s.alice, mine.id);
    expect(await db.select().from(task).where(eq(task.id, mine.id))).toHaveLength(0);

    await expect(deleteTask(s.alice, theirs.id)).rejects.toThrow(ForbiddenError);
    await holdGrantTask(s.alice, s.fruit.id, "task_curation");
    await deleteTask(s.alice, theirs.id);
    expect(await db.select().from(task).where(eq(task.id, theirs.id))).toHaveLength(0);
  });

  it("lets a curator delete a claimed task, taking its holders and requirement with it", async () => {
    const s = await setup();
    const t = await newTask(s);
    await claimTask(s.bob, t.id);
    await createRequirement(s.carol, t.id, { type: "custom", value: { flag: "tools" } });

    // The creator's own claimed task is not "own unclaimed": a curator is needed.
    await expect(deleteTask(s.bob, t.id)).rejects.toThrow(ForbiddenError);
    await holdGrantTask(s.alice, s.fruit.id, "task_curation");
    await deleteTask(s.alice, t.id);
    expect(await db.select().from(task).where(eq(task.id, t.id))).toHaveLength(0);
    expect(await db.select().from(taskAssignment).where(eq(taskAssignment.taskId, t.id))).toHaveLength(0);
  });

  it("will not delete a task that carries a permission grant", async () => {
    const s = await setup();
    const grantTask = await holdGrantTask(s.alice, s.fruit.id, "task_curation");
    await expect(deleteTask(s.carol, grantTask.id)).rejects.toThrow(/permission grant/);
  });

  it("does not count a shadow as a holder", async () => {
    const s = await setup();
    const grantTask = await holdGrantTask(s.alice, s.fruit.id, "task_curation");
    await db.update(taskAssignment).set({ isShadow: true }).where(eq(taskAssignment.taskId, grantTask.id));

    expect(await isCuratorFor(s.alice, { branchId: s.fruit.id, cycleId: null })).toBe(false);
  });

  it("lets an admin do anything, even holding no curation", async () => {
    const s = await setup();
    expect(await isCuratorFor(s.carol, { branchId: s.veg.id, cycleId: s.event.id })).toBe(true);
    const t = await createTask(s.carol, { branchId: s.veg.id, cycleId: s.event.id, title: "Admin's", ...ONE_OFF });
    expect(t.cycleId).toBe(s.event.id);
  });
});

describe("task curation: scope", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("a branch curator in Fruit cannot restructure a Veg task, nor pull one in", async () => {
    const s = await setup();
    await holdGrantTask(s.alice, s.fruit.id, "task_curation");
    const veggie = await insertTask(s.community.id, s.veg.id, s.carol.id, { title: "Veg task" });
    const fruity = await newTask(s);

    await expect(updateTask(s.alice, veggie.id, { critical: true })).rejects.toThrow(ForbiddenError);
    await expect(updateTask(s.alice, veggie.id, { branchId: s.fruit.id })).rejects.toThrow(ForbiddenError);
    await expect(createRequirement(s.alice, veggie.id, { type: "custom", value: { flag: "x" } })).rejects.toThrow(ForbiddenError);

    // Inside Fruit it works.
    const updated = await updateTask(s.alice, fruity.id, { critical: true });
    expect(updated.critical).toBe(true);
  });

  it("moving between branches needs curation over both", async () => {
    const s = await setup();
    const fruity = await newTask(s);
    const fruitCurator = await insertMember(s.community.id, "Fran");
    await holdGrantTask(fruitCurator, s.fruit.id, "task_curation");

    // Source only: refused.
    await expect(updateTask(fruitCurator, fruity.id, { branchId: s.veg.id })).rejects.toThrow(ForbiddenError);

    // Both: allowed.
    await holdGrantTask(fruitCurator, s.veg.id, "task_curation");
    const moved = await updateTask(fruitCurator, fruity.id, { branchId: s.veg.id });
    expect(moved.branchId).toBe(s.veg.id);

    // A Veg-only curator can't pull a task *out* of Veg into Fruit either.
    const vera = await insertMember(s.community.id, "Vera");
    await holdGrantTask(vera, s.veg.id, "task_curation");
    await expect(updateTask(vera, fruity.id, { branchId: s.fruit.id })).rejects.toThrow(ForbiddenError);
  });

  it("moving between events needs curation over both ends", async () => {
    const s = await setup();
    const inSummer = await newTask(s, { cycleId: s.event.id });
    // A Fruit-wide curator (cycle-less) covers Fruit in every event.
    await holdGrantTask(s.alice, s.fruit.id, "task_curation");
    const moved = await updateTask(s.alice, inSummer.id, { cycleId: s.otherEvent.id });
    expect(moved.cycleId).toBe(s.otherEvent.id);

    // An event-placed Fruit curator covers Summer as a whole, like coordination (plan §2.1).
    const summerOnly = await insertMember(s.community.id, "Sam");
    await holdGrantTask(summerOnly, s.fruit.id, "task_curation", s.event.id);
    const another = await newTask(s, { cycleId: s.event.id, title: "Another" });
    await expect(updateTask(summerOnly, another.id, { cycleId: s.otherEvent.id })).rejects.toThrow(ForbiddenError);
    await expect(updateTask(summerOnly, another.id, { critical: true })).resolves.toBeTruthy();
  });

  it("an event-placed branch curator covers that whole event, any branch, like coordination", async () => {
    const s = await setup();
    await holdGrantTask(s.alice, s.fruit.id, "task_curation", s.event.id);

    expect(await isCuratorFor(s.alice, { branchId: s.fruit.id, cycleId: s.event.id })).toBe(true);
    expect(await isCuratorFor(s.alice, { branchId: s.veg.id, cycleId: s.event.id })).toBe(true);
    expect(await isCuratorFor(s.alice, { branchId: s.fruit.id, cycleId: s.otherEvent.id })).toBe(false);
    expect(await isCuratorFor(s.alice, { branchId: s.fruit.id, cycleId: null })).toBe(false);
  });

  it("a community curator works in every branch and event", async () => {
    const s = await setup();
    await holdGrantTask(s.alice, s.fruit.id, "community_task_curation");

    const a = await createTask(s.alice, { branchId: s.veg.id, title: "A", ...ONE_OFF });
    const b = await createTask(s.alice, { branchId: s.fruit.id, cycleId: s.otherEvent.id, title: "B", ...ONE_OFF });
    expect(a.branchId).toBe(s.veg.id);
    expect(b.cycleId).toBe(s.otherEvent.id);
    const moved = await updateTask(s.alice, a.id, { branchId: s.fruit.id, cycleId: s.event.id });
    expect(moved.cycleId).toBe(s.event.id);
  });

  it("an event-placed community curator covers that event only", async () => {
    const s = await setup();
    await holdGrantTask(s.alice, s.fruit.id, "community_task_curation", s.event.id);

    expect(await isCuratorFor(s.alice, { branchId: s.veg.id, cycleId: s.event.id })).toBe(true);
    expect(await isCuratorFor(s.alice, { branchId: s.veg.id, cycleId: s.otherEvent.id })).toBe(false);
    expect(await isCuratorFor(s.alice, { branchId: s.veg.id, cycleId: null })).toBe(false);
  });

  it("moving a task out of an event needs the destination too", async () => {
    const s = await setup();
    await holdGrantTask(s.alice, s.fruit.id, "community_task_curation", s.event.id);
    const t = await newTask(s, { cycleId: s.event.id });

    await expect(updateTask(s.alice, t.id, { cycleId: null })).rejects.toThrow(ForbiddenError);
    await expect(requireCuratorFor(s.alice, { branchId: s.fruit.id, cycleId: s.event.id })).resolves.toBeUndefined();
  });

  it("changing the phase is a structural edit", async () => {
    const s = await setup();
    const [ph] = await db.insert(phase).values({ cycleId: s.event.id, name: "Build", order: 0 }).returning();
    const t = await newTask(s, { cycleId: s.event.id });

    await expect(updateTask(s.bob, t.id, { phaseId: ph.id })).rejects.toThrow(ForbiddenError);
    await holdGrantTask(s.bob, s.fruit.id, "task_curation");
    const moved = await updateTask(s.bob, t.id, { phaseId: ph.id });
    expect(moved.phaseId).toBe(ph.id);
  });

  it("a grant-carrying task's openness still needs Admins on top of curation", async () => {
    const s = await setup();
    const grantTask = await holdGrantTask(s.alice, s.fruit.id, "task_curation");
    // alice curates it but is not an admin: the existing openness gate stands.
    await expect(updateTask(s.alice, grantTask.id, { openness: "coordination_approved" })).rejects.toThrow(ForbiddenError);
    const changed = await updateTask(s.carol, grantTask.id, { openness: "coordination_approved" });
    expect(changed.openness).toBe("coordination_approved");
  });
});

describe("task curation: open", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("an open module lets every member create, restructure and edit requirements", async () => {
    const s = await setup();
    await setModuleOpen(s.carol, "task_curation", true);

    const t = await createTask(s.bob, { branchId: s.veg.id, title: "Anyone", ...ONE_OFF });
    await updateTask(s.bob, t.id, { critical: true, cycleId: s.event.id });
    const req = await createRequirement(s.bob, t.id, { type: "custom", value: { flag: "tools" } });
    await deleteRequirement(s.bob, t.id, req.id);
    expect(await isCuratorFor(s.alice, { branchId: s.fruit.id, cycleId: null })).toBe(true);
  });

  it("either module being open is enough", async () => {
    const s = await setup();
    await setModuleOpen(s.carol, "community_task_curation", true);
    expect(await isCuratorFor(s.bob, { branchId: s.veg.id, cycleId: s.event.id })).toBe(true);
  });

  it("does not widen deletion: opened curation still leaves other people's tasks to creators and real curators", async () => {
    const s = await setup();
    await setModuleOpen(s.carol, "task_curation", true);
    const theirs = await newTask(s, { createdBy: s.carol.id });
    const claimed = await newTask(s, { createdBy: s.bob.id, title: "Claimed" });
    await claimTask(s.bob, claimed.id);

    await expect(deleteTask(s.bob, theirs.id)).rejects.toThrow(ForbiddenError);
    await expect(deleteTask(s.bob, claimed.id)).rejects.toThrow(ForbiddenError);
  });

  it("is CLOSED for a community created through the app (slice 8), and openCurationForNewCommunity still opens it, idempotently", async () => {
    await resetDatabase();
    const created = await getOrCreateCommunity();
    expect(await db.select().from(openPermissionGrant).where(eq(openPermissionGrant.communityId, created.id))).toEqual([]);
    expect(created.foundingBootstrap).toBe(true);

    // The helper is kept for the legacy open state.
    await openCurationForNewCommunity(created.id);
    await openCurationForNewCommunity(created.id);
    const rows = await db.select().from(openPermissionGrant).where(eq(openPermissionGrant.communityId, created.id));
    expect(rows.map((r) => r.moduleKey).sort()).toEqual(["community_task_curation", "task_curation"]);
    expect(rows.every((r) => r.openedBy === null)).toBe(true);
  });
});

describe("task curation: bulk writes", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  async function packFrom(s: Setup) {
    await db.update(community).set({ cyclesEnabled: true }).where(eq(community.id, s.community.id));
    await insertTask(s.community.id, s.fruit.id, s.carol.id, { cycleId: s.event.id, title: "Packed" });
    return exportCycleAsTaskPack(s.carol, s.event.id, { name: "Pack" });
  }

  it("importing a pack needs curation over each branch it fills, admin passing", async () => {
    const s = await setup();
    const pack = await packFrom(s);
    const input = {
      packId: pack.id,
      cycleName: "Next",
      hintResolutions: { [s.fruit.name]: { action: "use_existing" as const, branchId: s.fruit.id } },
    };

    await expect(commitPackImport(s.bob, input)).rejects.toThrow(ForbiddenError);

    // Fruit curation (cycle-less) covers the new event's Fruit tasks.
    await holdGrantTask(s.bob, s.fruit.id, "task_curation");
    const cycleRow = await commitPackImport(s.bob, input);
    const made = await db.select().from(task).where(eq(task.cycleId, cycleRow.id));
    expect(made.map((t) => t.title)).toContain("Packed");

    // Admin needs nothing else.
    await commitPackImport(s.carol, { ...input, cycleName: "Admin's" });
  });

  it("importing into a brand-new branch needs community-wide curation or admin", async () => {
    const s = await setup();
    const pack = await packFrom(s);
    await holdGrantTask(s.bob, s.fruit.id, "task_curation");
    const input = {
      packId: pack.id,
      cycleName: "Fresh branch",
      hintResolutions: { [s.fruit.name]: { action: "create_new" as const } },
    };

    // Fruit curation says nothing about a branch that does not exist yet.
    await expect(commitPackImport(s.bob, input)).rejects.toThrow(ForbiddenError);

    await holdGrantTask(s.bob, s.fruit.id, "community_task_curation");
    await expect(commitPackImport(s.bob, input)).resolves.toBeTruthy();
  });

  it("cloning the previous event needs curation over its branches", async () => {
    const s = await setup();
    await db.update(community).set({ cyclesEnabled: true }).where(eq(community.id, s.community.id));
    // Whichever event the clone picks as the most recent has a Fruit task.
    for (const e of [s.event, s.otherEvent]) {
      await insertTask(s.community.id, s.fruit.id, s.carol.id, { cycleId: e.id, title: "Cloned" });
    }

    await expect(
      createCycle(s.bob, { source: "clone_previous", name: "Clone A", confirmed: true }),
    ).rejects.toThrow(ForbiddenError);

    await holdGrantTask(s.bob, s.fruit.id, "task_curation");
    const clone = await createCycle(s.bob, { source: "clone_previous", name: "Clone B", confirmed: true });
    const cloned = await db.select().from(task).where(eq(task.cycleId, clone.id));
    expect(cloned.some((t) => t.title === "Cloned")).toBe(true);
  });
});
