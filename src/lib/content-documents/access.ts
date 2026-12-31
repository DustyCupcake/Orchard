import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { task, taskAssignment, type member } from "@/db/schema";
import { holdsGrants } from "../grant-pause";
import { listGrantingTaskIdsForScope } from "../permissions";
import { isSharedByOpenness } from "../needs-action";
import type { DocumentSpec } from "./spec";

type Member = typeof member.$inferSelect;

/** Whether the actor really holds (seated, not a shadow, not paused) any of these tasks. */
export async function holdsAnyTask(actor: Member, taskIds: readonly string[]): Promise<boolean> {
  if (taskIds.length === 0) return false;
  const [holding] = await db
    .select({ id: task.id })
    .from(task)
    .innerJoin(taskAssignment, eq(taskAssignment.taskId, task.id))
    .where(
      and(
        inArray(task.id, [...taskIds]),
        eq(task.communityId, actor.communityId),
        eq(taskAssignment.memberId, actor.id),
        eq(taskAssignment.isShadow, false),
        holdsGrants,
      ),
    )
    .limit(1);
  return Boolean(holding);
}

/**
 * Whether a document's "changes waiting" item is shared rather than the
 * actor's own: they may publish only because the permission is open to
 * everyone. An administrator the spec names is never "shared" for that reason
 * alone: they would have had it anyway.
 */
export async function isSharedByOpennessFor(actor: Member, spec: DocumentSpec): Promise<boolean> {
  if (!spec.permission) return false;
  const taskIds = await listGrantingTaskIdsForScope(actor.communityId, spec.permission, null);
  return isSharedByOpenness(actor.communityId, spec.permission, actor.id, taskIds);
}
