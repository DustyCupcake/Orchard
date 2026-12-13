import { and, count, eq, isNull } from "drizzle-orm";
import { db, type DbOrTx, type Tx } from "@/db";
import { task, taskAssignment, taskDependency } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import { resolveEngagementForMember } from "../engagement";
import {
  latchAdminsEverClaimedForTask,
  latchCuratorsEverClaimedForTask,
  logPermissionClaim,
  logPermissionRelease,
} from "../permissions";
import { getUnmetRequirements, describeRequirement } from "./requirements";

type Member = typeof memberTable.$inferSelect;

// Locks the task row for the duration of the transaction — the lifecycle
// endpoints can run concurrently (two people claiming the last slot at
// once), so every transition reads its starting state through this.
export async function loadTaskForUpdate(tx: Tx, taskId: string, communityId: string) {
  const [row] = await tx
    .select()
    .from(task)
    .where(and(eq(task.id, taskId), eq(task.communityId, communityId)))
    .for("update");
  if (!row) {
    throw new NotFoundError("Task not found");
  }
  return row;
}

// A shadow isn't driving the task, just learning alongside whoever is —
// see docs/spec.md's "Shadow slots & succession". Excluded here so a
// shadow can't park/resume/finish the task themselves.
async function requireHolds(tx: Tx, taskId: string, memberId: string) {
  const [row] = await tx
    .select()
    .from(taskAssignment)
    .where(
      and(
        eq(taskAssignment.taskId, taskId),
        eq(taskAssignment.memberId, memberId),
        eq(taskAssignment.isShadow, false),
      ),
    );
  if (!row) {
    throw new ForbiddenError("You don't hold this task");
  }
}

// Real holders only — a shadow "doesn't count toward the task's
// capacity" (docs/spec.md), so every caller that means "how many
// people actually hold this task" (capacity checks, and releaseTask's
// "does the task still have anyone" check) gets that for free by
// excluding shadow rows here rather than needing to remember to at
// each call site.
export async function assignmentCount(tx: Tx, taskId: string) {
  const [row] = await tx
    .select({ value: count() })
    .from(taskAssignment)
    .where(and(eq(taskAssignment.taskId, taskId), eq(taskAssignment.isShadow, false)));
  return row.value;
}

// Holders whose seat is actually taken: real holders minus any whose
// confirmation lapsed (docs/plans/permissions-overhaul-plan.md §2.6) or whom an
// objection round did not endorse (§2.8). A lapsed
// holder keeps the task but their seat reads as open, which is how the task
// "reopens for candidates through its normal openness". Capacity checks use this;
// "does anyone still hold this" (releasing the last holder) keeps using
// assignmentCount, because a lapsed holder is still on the task.
export async function seatedCount(tx: DbOrTx, taskId: string) {
  const [row] = await tx
    .select({ value: count() })
    .from(taskAssignment)
    .where(
      and(
        eq(taskAssignment.taskId, taskId),
        eq(taskAssignment.isShadow, false),
        isNull(taskAssignment.confirmationLapsedAt),
        // Also open: a holder an objection round did not endorse (§2.8).
        isNull(taskAssignment.displacedAt),
      ),
    );
  return row.value;
}

// Set when branch coordination is waiving this specific claim's
// individual_gate Requirements — see docs/spec.md's "Waiving a
// requirement, deliberately" (Coordination mechanics). Scoped to this
// one claim, not a permanent change to the task: the Requirement stays
// real for everyone else, this just skips the check for this insert
// and leaves a standing, visible flag on the resulting assignment.
export type WaiverInfo = { waivedBy: string; reason: string };

// The actual act of claiming — insert the assignment, flip the task to
// claimed. Shared by claimTask() (a member claiming for themselves),
// join-requests.ts's acceptJoinRequest() (a holder accepting on behalf
// of the requester), and coordination.ts's waiveAndClaim() (a
// coordinator claiming on behalf of someone who doesn't meet a
// Requirement) so the capacity/Requirement checks live in exactly one
// place regardless of which door someone came in through. Capacity
// still applies even under a waiver — waiving is about the
// Requirement gate specifically, not a capacity override.
export async function performClaimInTx(
  tx: Tx,
  member: Member,
  taskId: string,
  waiver?: WaiverInfo,
) {
  const current = await loadTaskForUpdate(tx, taskId, member.communityId);

  // A waiting (parked) task takes a new holder too — a nomination, an
  // accepted request, a waiver or a plain claim can all land on one — and
  // joining it never changes it: the status, the check-in date and the
  // "waiting on…" note stay exactly as the holder set them (see below).
  // The newcomer reads the task and presses Resume themselves if having
  // them there is what unblocked it; waking it for them would throw away
  // a note and a date the previous holder chose, and a provisional claim
  // (a nomination that is then declined) would leave it woken for nothing
  // (docs/plans/task-interface-plan.md D5).
  if (current.status !== "unclaimed" && current.status !== "claimed" && current.status !== "waiting") {
    throw new ConflictError(`Cannot claim a task that is ${current.status}`);
  }

  const [existing] = await tx
    .select()
    .from(taskAssignment)
    .where(and(eq(taskAssignment.taskId, taskId), eq(taskAssignment.memberId, member.id)));
  if (existing) {
    throw new ConflictError(
      existing.isShadow
        ? "You're currently shadowing this task — release that first to claim it for real"
        : "You already hold this task",
    );
  }

  if (current.capacity !== null) {
    const held = await seatedCount(tx, taskId);
    if (held >= current.capacity) {
      throw new ConflictError("Task is at capacity");
    }
  }

  if (!waiver) {
    const unmet = await getUnmetRequirements(tx, member, taskId);
    if (unmet.length > 0) {
      const summary = unmet.map((r) => describeRequirement(r)).join("; ");
      throw new ForbiddenError(`You don't meet this task's requirements: ${summary}`);
    }
  }

  await tx.insert(taskAssignment).values({
    taskId,
    memberId: member.id,
    ...(waiver && { gateWaivedBy: waiver.waivedBy, gateWaivedReason: waiver.reason }),
  });

  // A claimed/unclaimed task becomes (or stays) claimed with a fresh
  // clock. A waiting one is left alone entirely: its status, check-in,
  // note and attention level are the parking holder's, and an overdue
  // check-in is a separate signal that someone joining doesn't answer.
  let updated = current;
  if (current.status !== "waiting") {
    [updated] = await tx
      .update(task)
      .set({ status: "claimed", statusChangedAt: new Date(), attentionLevel: "ok" })
      .where(eq(task.id, taskId))
      .returning();
  }

  // The holding log, and the reason this lives here rather than at each
  // door: this is the single point every real claim passes through —
  // claimTask, waiveAndClaim, acceptJoinRequest, a confirmed candidacy,
  // and a nomination's accept — so one call covers all five. Written last
  // and inside the same transaction as the assignment it describes, so a
  // crash cannot leave a claim unrecorded; a log that can have gaps is
  // worse than none, because it reads as complete.
  await logPermissionClaim(tx, member, current);

  // The Admins bootstrap latch, set here so every route to a holding sets it
  // (see latchAdminsEverClaimedForTask).
  await latchAdminsEverClaimedForTask(tx, member.communityId, taskId);
  // And the founder's curator stand-in ends for good once community-wide
  // coordination or curation has a holder (see latchCuratorsEverClaimedForTask).
  await latchCuratorsEverClaimedForTask(tx, member.communityId, taskId);

  return updated;
}

export async function claimTask(actor: Member, taskId: string) {
  return db.transaction((tx) => performClaimInTx(tx, actor, taskId));
}

// The actual act of releasing one member's assignment — shared by
// releaseTask() (a member releasing their own, actor-gated below) and
// nominations.ts's own decline/not_now/auto-expire paths, none of
// which have a real "acting member" the way releaseTask's caller does
// (a nomination response is authorized by the response itself — an
// accept/decline click, or a consumed one-click-email token — not by
// the responder separately holding the task the way a release does).
// Deletes the given member's own row, unclaimed once nobody's left —
// same rules either way, just keyed by an explicit memberId instead of
// actor.id.
export async function releaseAssignmentInTx(tx: Tx, taskId: string, communityId: string, memberId: string) {
  const current = await loadTaskForUpdate(tx, taskId, communityId);

  if (current.status !== "claimed" && current.status !== "waiting") {
    throw new ConflictError(`Cannot release a task that is ${current.status}`);
  }

  const deleted = await tx
    .delete(taskAssignment)
    .where(and(eq(taskAssignment.taskId, taskId), eq(taskAssignment.memberId, memberId)))
    .returning();
  if (deleted.length === 0) {
    throw new ForbiddenError("Doesn't hold this task");
  }

  // Above the remaining-holders branch rather than inside it: there are two
  // returns below, and the holding ends when this member lets go — not when
  // the task also happens to become unclaimed. Same single-chokepoint
  // reasoning as the claim side, covering releaseTask, a nomination's
  // decline/not_now/lapse, and a member leaving.
  await logPermissionRelease(tx, taskId, memberId);

  const remaining = await assignmentCount(tx, taskId);
  if (remaining === 0) {
    const [updated] = await tx
      .update(task)
      .set({
        status: "unclaimed",
        nextCheckinAt: null,
        waitingNote: null,
        statusChangedAt: new Date(),
        attentionLevel: "ok",
      })
      .where(eq(task.id, taskId))
      .returning();
    return updated;
  }
  return current;
}

export async function releaseTask(actor: Member, taskId: string) {
  return db.transaction(async (tx) => {
    // "Release" is one of the Waiting-nudge's own four named response
    // options (docs/spec.md's Owner-set nudges) — see
    // docs/plans/development-plan.md's Phase 52. Checked before the release
    // itself changes the status out from under this read.
    const before = await loadTaskForUpdate(tx, taskId, actor.communityId);
    const wasWaiting = before.status === "waiting";
    const updated = await releaseAssignmentInTx(tx, taskId, actor.communityId, actor.id);
    if (wasWaiting) {
      await resolveEngagementForMember(tx, actor.id);
    }
    return updated;
  });
}

export async function parkTask(
  actor: Member,
  taskId: string,
  input: { nextCheckinAt: Date; waitingNote?: string | null },
) {
  return db.transaction(async (tx) => {
    const current = await loadTaskForUpdate(tx, taskId, actor.communityId);

    if (current.status !== "claimed") {
      throw new ConflictError(`Cannot park a task that is ${current.status}`);
    }
    await requireHolds(tx, taskId, actor.id);

    const [updated] = await tx
      .update(task)
      .set({
        status: "waiting",
        nextCheckinAt: input.nextCheckinAt,
        waitingNote: input.waitingNote ?? null,
        statusChangedAt: new Date(),
        attentionLevel: "ok",
      })
      .where(eq(task.id, taskId))
      .returning();
    return updated;
  });
}

export async function resumeTask(actor: Member, taskId: string) {
  return db.transaction(async (tx) => {
    const current = await loadTaskForUpdate(tx, taskId, actor.communityId);

    if (current.status !== "waiting") {
      throw new ConflictError(`Cannot resume a task that is ${current.status}`);
    }
    await requireHolds(tx, taskId, actor.id);

    const [updated] = await tx
      .update(task)
      .set({
        status: "claimed",
        nextCheckinAt: null,
        waitingNote: null,
        statusChangedAt: new Date(),
        attentionLevel: "ok",
      })
      .where(eq(task.id, taskId))
      .returning();

    await resolveEngagementForMember(tx, actor.id);

    return updated;
  });
}

// "Update progress (resets the clock)" — for a claimed task that's
// been flagged stale, the owner can say "I'm still on it" which
// resets statusChangedAt and clears the attention flag. This is the
// claimed-state equivalent of what resumeTask does for waiting.
export async function checkInTask(actor: Member, taskId: string, note?: string) {
  return db.transaction(async (tx) => {
    const current = await loadTaskForUpdate(tx, taskId, actor.communityId);

    if (current.status !== "claimed") {
      throw new ConflictError(`Cannot check in a task that is ${current.status}`);
    }
    await requireHolds(tx, taskId, actor.id);

    const [updated] = await tx
      .update(task)
      .set({
        statusChangedAt: new Date(),
        attentionLevel: "ok",
        // If a note is provided, append it to the waiting note or set it
        waitingNote: note ? note : current.waitingNote,
      })
      .where(eq(task.id, taskId))
      .returning();

    await resolveEngagementForMember(tx, actor.id);

    return updated;
  });
}

// Mark a waiting task as done directly — one of the four nudge-response
// options spec'd in docs/spec.md's Owner-set nudges. Previously this
// required resuming first, then finishing; now it's callable directly
// from waiting.
export async function finishWaitingTask(actor: Member, taskId: string) {
  return db.transaction(async (tx) => {
    const current = await loadTaskForUpdate(tx, taskId, actor.communityId);

    if (current.status !== "waiting") {
      throw new ConflictError(`Cannot finish a task that is ${current.status}`);
    }
    await requireHolds(tx, taskId, actor.id);

    const deps = await tx
      .select({ status: task.status })
      .from(taskDependency)
      .innerJoin(task, eq(taskDependency.dependsOnTaskId, task.id))
      .where(eq(taskDependency.taskId, taskId));
    const openCount = deps.filter((d) => d.status !== "done").length;
    if (openCount > 0) {
      throw new ConflictError(
        `Cannot finish: ${openCount} dependency task(s) not yet done`,
      );
    }

    const [updated] = await tx
      .update(task)
      .set({
        status: "done",
        nextCheckinAt: null,
        waitingNote: null,
        statusChangedAt: new Date(),
        attentionLevel: "ok",
      })
      .where(eq(task.id, taskId))
      .returning();

    await resolveEngagementForMember(tx, actor.id);

    return updated;
  });
}

// Re-snooze a waiting task with a new check-in date and reason — one
// of the four nudge-response options spec'd in docs/spec.md's Owner-set
// nudges. Previously this required resuming first, then parking; now
// it's callable directly from waiting.
export async function resnoozeTask(
  actor: Member,
  taskId: string,
  input: { nextCheckinAt: Date; waitingNote?: string },
) {
  return db.transaction(async (tx) => {
    const current = await loadTaskForUpdate(tx, taskId, actor.communityId);

    if (current.status !== "waiting") {
      throw new ConflictError(`Cannot re-snooze a task that is ${current.status}`);
    }
    await requireHolds(tx, taskId, actor.id);

    const [updated] = await tx
      .update(task)
      .set({
        nextCheckinAt: input.nextCheckinAt,
        waitingNote: input.waitingNote ?? current.waitingNote,
        statusChangedAt: new Date(),
        attentionLevel: "ok",
      })
      .where(eq(task.id, taskId))
      .returning();

    await resolveEngagementForMember(tx, actor.id);

    return updated;
  });
}

export async function finishTask(actor: Member, taskId: string) {
  return db.transaction(async (tx) => {
    const current = await loadTaskForUpdate(tx, taskId, actor.communityId);

    if (current.status !== "claimed") {
      throw new ConflictError(`Cannot finish a task that is ${current.status}`);
    }
    await requireHolds(tx, taskId, actor.id);

    const deps = await tx
      .select({ status: task.status })
      .from(taskDependency)
      .innerJoin(task, eq(taskDependency.dependsOnTaskId, task.id))
      .where(eq(taskDependency.taskId, taskId));
    const openCount = deps.filter((d) => d.status !== "done").length;
    if (openCount > 0) {
      throw new ConflictError(
        `Cannot finish: ${openCount} dependency task(s) not yet done`,
      );
    }

    const [updated] = await tx
      .update(task)
      .set({ status: "done", statusChangedAt: new Date(), attentionLevel: "ok" })
      .where(eq(task.id, taskId))
      .returning();
    return updated;
  });
}
