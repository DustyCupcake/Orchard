import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { isCuratorFor } from "../curation";
import { db, type DbOrTx } from "@/db";
import { task, taskAssignment } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { ForbiddenError, NotFoundError } from "../errors";
import { refuseAgentGrantEdit } from "../permissions";
import { createTask, createTaskInput } from "./crud";

type Member = typeof memberTable.$inferSelect;

// Splitting off a subtask is a unilateral act by a current holder, not
// a request — see docs/spec.md's "Subtasks" section ("the structural
// equivalent of the 'talk to my coordinator' button"). Branch, event and
// phase always inherit from the parent and cannot be chosen: a subtask is
// work *inside* its parent's placement, so letting the caller pick a
// branch would be a way round the create gate (permissions overhaul
// security review H2).
//
// Who may: a real holder of the parent (not a shadow, not an outgoing
// holder), or a curator for the parent's placement. Structural fields
// (critical, openness, endorsement threshold, browse period) belong to
// curation (plan §2.1), so a holder who does not curate the parent's
// placement gets safe defaults — not critical, open — whatever they sent.
export const splitSubtaskInput = createTaskInput.omit({
  parentTaskId: true,
  cycleId: true,
  phaseId: true,
  branchId: true,
});
export type SplitSubtaskInput = z.infer<typeof splitSubtaskInput>;

// `options.viaTokenId` is the connected-agent token the split came through (D4):
// the subtask carries it as `created_via_token_id`, like any task an agent makes,
// and a parent that carries a permission grant is refused (D7). `curates` is the
// caller's own answer to "does the actor curate the parent's placement?", for a
// caller that holds a lock in `executor`'s transaction and so cannot let this
// function open a second connection to work it out (agent-authoring.ts).
export async function splitSubtask(
  actor: Member,
  parentTaskId: string,
  input: SplitSubtaskInput,
  options: { viaTokenId?: string; executor?: DbOrTx; curates?: boolean } = {},
) {
  const executor = options.executor ?? db;
  const [parent] = await executor
    .select()
    .from(task)
    .where(and(eq(task.id, parentTaskId), eq(task.communityId, actor.communityId)));
  if (!parent) {
    throw new NotFoundError("Task not found");
  }

  const placement = { branchId: parent.branchId, cycleId: parent.cycleId };
  const curates = options.curates ?? (await isCuratorFor(actor, placement));

  const [holds] = await executor
    .select({ taskId: taskAssignment.taskId })
    .from(taskAssignment)
    .where(
      and(
        eq(taskAssignment.taskId, parentTaskId),
        eq(taskAssignment.memberId, actor.id),
        eq(taskAssignment.isShadow, false),
        eq(taskAssignment.isOutgoing, false),
      ),
    );
  if (!holds && !curates) {
    throw new ForbiddenError("Only a current holder of this task, or a curator, can split off a subtask");
  }

  const make = (via: DbOrTx) =>
    createTask(actor, {
      branchId: parent.branchId,
      cycleId: parent.cycleId,
      phaseId: parent.phaseId,
      parentTaskId: parent.id,
      title: input.title,
      description: input.description,
      tags: input.tags,
      effort: input.effort,
      effortMagnitude: input.effortMagnitude,
      capacity: input.capacity,
      ...(curates
        ? {
            openness: input.openness,
            endorsementThreshold: input.endorsementThreshold,
            critical: input.critical,
            browsePeriodEnd: input.browsePeriodEnd,
          }
        : { openness: "open" as const, critical: false }),
    }, undefined, {
      // Authorized by the holder-or-curator check above.
      skipCurationGate: true,
      viaTokenId: options.viaTokenId,
      executor: via,
    });
  if (options.viaTokenId === undefined) return make(executor);
  // An agent splitting a task that carries a grant is refused, under the task's
  // grant lock and in the transaction that writes the subtask.
  return executor.transaction(async (tx) => {
    await refuseAgentGrantEdit(tx, actor.communityId, [parentTaskId]);
    return make(tx);
  });
}

export async function listSubtasks(actor: Member, parentTaskId: string) {
  return db
    .select()
    .from(task)
    .where(and(eq(task.parentTaskId, parentTaskId), eq(task.communityId, actor.communityId)))
    .orderBy(task.createdAt);
}

// For the child's "part of [parent]" link — a minimal projection since
// the detail view only needs the parent's title to link to it.
export async function getParentTaskSummary(actor: Member, parentTaskId: string) {
  const [row] = await db
    .select({ id: task.id, title: task.title })
    .from(task)
    .where(and(eq(task.id, parentTaskId), eq(task.communityId, actor.communityId)));
  return row ?? null;
}
