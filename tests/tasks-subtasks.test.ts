import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import { eq } from "drizzle-orm";
import { branch, community, cycle, member, phase, task, taskAssignment } from "@/db/schema";
import { claimAsShadow, claimTask, getParentTaskSummary, listSubtasks, splitSubtask } from "@/lib/tasks";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import { createFixtures, holdAdminsTask, holdGrantTask, insertMember, resetDatabase } from "./helpers";

// With no held Admins task every member is an admin (the bootstrap) and so a
// curator; tests of who is refused need somebody else to hold Admins.
async function withAdminsHeldByCarol(communityId: string, branchId: string) {
  const carol = await insertMember(communityId, "Carol");
  await holdAdminsTask(carol, branchId);
  return carol;
}

async function insertTask(
  communityId: string,
  branchId: string,
  createdBy: string,
  overrides: Partial<typeof task.$inferInsert> = {},
) {
  const [row] = await db
    .insert(task)
    .values({
      communityId,
      branchId,
      title: "Build the deck",
      effort: "one_off",
      effortMagnitude: { duration: "multi_day" },
      createdBy,
      ...overrides,
    })
    .returning();
  return row;
}

describe("subtasks", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("lets a current holder split off a subtask, inheriting branch/cycle/phase from the parent", async () => {
    const { community, branch: testBranch, alice } = await createFixtures();
    const parent = await insertTask(community.id, testBranch.id, alice.id);
    await claimTask(alice, parent.id);

    const sub = await splitSubtask(alice, parent.id, {
      title: "Sand the railing",
      description: "Just the railing, not the whole deck",
      effort: "one_off",
      effortMagnitude: { duration: "few_hours" },
    });

    expect(sub.parentTaskId).toBe(parent.id);
    expect(sub.branchId).toBe(parent.branchId);
    expect(sub.cycleId).toBe(parent.cycleId);
    expect(sub.phaseId).toBe(parent.phaseId);
    expect(sub.communityId).toBe(community.id);
    expect(sub.createdBy).toBe(alice.id);
    expect(sub.status).toBe("unclaimed");
  });

  it("inherits branch, event and phase from the parent; they cannot be chosen (H2)", async () => {
    const { community, branch: testBranch, alice } = await createFixtures();
    const [event] = await db.insert(cycle).values({ communityId: community.id, name: "Summer", status: "active" }).returning();
    const [ph] = await db.insert(phase).values({ cycleId: event.id, name: "Build", order: 1 }).returning();
    const parent = await insertTask(community.id, testBranch.id, alice.id, { cycleId: event.id, phaseId: ph.id });
    await claimTask(alice, parent.id);
    const [otherBranch] = await db.insert(branch).values({ communityId: community.id, name: "Wood" }).returning();

    // A forged request body can carry a branch; the lib ignores it.
    const sub = await splitSubtask(alice, parent.id, {
      branchId: otherBranch.id,
      cycleId: null,
      phaseId: null,
      title: "Source lumber",
      effort: "one_off",
      effortMagnitude: { duration: "half_day" },
    } as unknown as Parameters<typeof splitSubtask>[2]);

    expect(sub.branchId).toBe(testBranch.id);
    expect(sub.cycleId).toBe(event.id);
    expect(sub.phaseId).toBe(ph.id);
  });

  it("rejects splitting off a subtask from someone who doesn't hold the task", async () => {
    const { community, branch: testBranch, alice, bob } = await createFixtures();
    await withAdminsHeldByCarol(community.id, testBranch.id);
    const parent = await insertTask(community.id, testBranch.id, alice.id);
    await claimTask(alice, parent.id);

    await expect(
      splitSubtask(bob, parent.id, {
        title: "Sneaky subtask",
        effort: "one_off",
        effortMagnitude: { duration: "few_hours" },
      }),
    ).rejects.toThrow(ForbiddenError);
  });

  it("rejects splitting off a subtask from an unclaimed task (no current holder)", async () => {
    const { community, branch: testBranch, alice } = await createFixtures();
    await withAdminsHeldByCarol(community.id, testBranch.id);
    const parent = await insertTask(community.id, testBranch.id, alice.id);

    await expect(
      splitSubtask(alice, parent.id, {
        title: "Too early",
        effort: "one_off",
        effortMagnitude: { duration: "few_hours" },
      }),
    ).rejects.toThrow(ForbiddenError);
  });

  it("refuses a shadow of the parent (H2: a shadow could previously create tasks anywhere)", async () => {
    const { community, branch: testBranch, alice, bob } = await createFixtures();
    await withAdminsHeldByCarol(community.id, testBranch.id);
    const parent = await insertTask(community.id, testBranch.id, alice.id);
    await claimTask(alice, parent.id);
    await claimAsShadow(bob, parent.id);

    await expect(
      splitSubtask(bob, parent.id, {
        title: "From the shadows",
        effort: "one_off",
        effortMagnitude: { duration: "few_hours" },
      }),
    ).rejects.toThrow(ForbiddenError);
    expect(await listSubtasks(alice, parent.id)).toHaveLength(0);
  });

  it("refuses an outgoing holder of the parent", async () => {
    const { community, branch: testBranch, alice } = await createFixtures();
    await withAdminsHeldByCarol(community.id, testBranch.id);
    const parent = await insertTask(community.id, testBranch.id, alice.id);
    await claimTask(alice, parent.id);
    await db.update(taskAssignment).set({ isOutgoing: true }).where(eq(taskAssignment.taskId, parent.id));

    await expect(
      splitSubtask(alice, parent.id, {
        title: "Leaving",
        effort: "one_off",
        effortMagnitude: { duration: "few_hours" },
      }),
    ).rejects.toThrow(ForbiddenError);
  });

  it("gives a holder who does not curate the safe defaults: not critical, open, no endorsement fields", async () => {
    const { community, branch: testBranch, alice } = await createFixtures();
    await withAdminsHeldByCarol(community.id, testBranch.id);
    const parent = await insertTask(community.id, testBranch.id, alice.id);
    await claimTask(alice, parent.id);

    const sub = await splitSubtask(alice, parent.id, {
      title: "Try to be critical",
      effort: "one_off",
      effortMagnitude: { duration: "few_hours" },
      critical: true,
      openness: "community_endorsed",
      endorsementThreshold: 3,
      browsePeriodEnd: "2030-01-01T00:00:00.000Z",
    });

    expect(sub.critical).toBe(false);
    expect(sub.openness).toBe("open");
    expect(sub.endorsementThreshold).toBeNull();
    expect(sub.browsePeriodEnd).toBeNull();
  });

  it("lets a curator for the parent's placement set structural fields, and split off without holding", async () => {
    const { community, branch: testBranch, alice, bob } = await createFixtures();
    await withAdminsHeldByCarol(community.id, testBranch.id);
    const parent = await insertTask(community.id, testBranch.id, alice.id);
    await claimTask(alice, parent.id);
    await holdGrantTask(bob, testBranch.id, "task_curation");

    const sub = await splitSubtask(bob, parent.id, {
      title: "Curated",
      effort: "one_off",
      effortMagnitude: { duration: "few_hours" },
      critical: true,
      openness: "coordination_approved",
    });

    expect(sub.critical).toBe(true);
    expect(sub.openness).toBe("coordination_approved");
    expect(sub.branchId).toBe(testBranch.id);
  });

  it("allows any current holder of a multi-slot task to split one off, not just its creator", async () => {
    const { community, branch: testBranch, alice, bob } = await createFixtures();
    const parent = await insertTask(community.id, testBranch.id, alice.id, { capacity: 2 });
    await claimTask(alice, parent.id);
    await claimTask(bob, parent.id);

    const sub = await splitSubtask(bob, parent.id, {
      title: "Bob's piece",
      effort: "one_off",
      effortMagnitude: { duration: "few_hours" },
    });

    expect(sub.parentTaskId).toBe(parent.id);
    expect(sub.createdBy).toBe(bob.id);
  });

  it("rejects splitting off a subtask from a task outside the actor's community", async () => {
    const { alice } = await createFixtures();

    const [otherCommunity] = await db.insert(community).values({ name: "Other" }).returning();
    const [otherBranch] = await db
      .insert(branch)
      .values({ communityId: otherCommunity.id, name: "Other Branch" })
      .returning();
    const [otherMember] = await db
      .insert(member)
      .values({ communityId: otherCommunity.id, name: "Stranger" })
      .returning();
    const otherTask = await insertTask(otherCommunity.id, otherBranch.id, otherMember.id);

    await expect(
      splitSubtask(alice, otherTask.id, {
        title: "Cross-community sneak",
        effort: "one_off",
        effortMagnitude: { duration: "few_hours" },
      }),
    ).rejects.toThrow(NotFoundError);
  });

  it("lists subtasks for a parent, and lets a child link back to its parent's summary", async () => {
    const { community, branch: testBranch, alice } = await createFixtures();
    const parent = await insertTask(community.id, testBranch.id, alice.id);
    await claimTask(alice, parent.id);

    const sub = await splitSubtask(alice, parent.id, {
      title: "Sand the railing",
      effort: "one_off",
      effortMagnitude: { duration: "few_hours" },
    });

    const subtasks = await listSubtasks(alice, parent.id);
    expect(subtasks).toHaveLength(1);
    expect(subtasks[0].id).toBe(sub.id);

    const parentSummary = await getParentTaskSummary(alice, parent.id);
    expect(parentSummary?.title).toBe(parent.title);
  });
});
