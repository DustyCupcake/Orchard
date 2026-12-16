import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, type DbOrTx, type Tx } from "@/db";
import { task, taskDependency } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { requireCuratorForTask } from "../curation";
import { AppError, ConflictError, NotFoundError } from "../errors";
import { requireNotOnsiteLockedForCommunity } from "../onsite-mode";
import { refuseAgentGrantEdit } from "../permissions";
import { getTaskRef, notifyTaskHolders, recordTaskStructureChange } from "../task-change-notice";
import { requireTaskInCommunity } from "./shared";

type Member = typeof memberTable.$inferSelect;

export const addTaskDependencyInput = z.object({ dependsOnTaskId: z.string().uuid() });
export type AddTaskDependencyInput = z.infer<typeof addTaskDependencyInput>;

export async function listTaskDependencies(actor: Member, taskId: string) {
  await requireTaskInCommunity(actor, taskId);
  return db
    .select({ dependsOnTaskId: taskDependency.dependsOnTaskId, title: task.title, status: task.status })
    .from(taskDependency)
    .innerJoin(task, eq(taskDependency.dependsOnTaskId, task.id))
    .where(eq(taskDependency.taskId, taskId));
}

// Walks depends-on edges starting from `startId`, true the moment it
// reaches `targetId`. Used only to answer "would adding taskId -> X
// close a loop" — a plain BFS, same "just do the obvious scan" posture
// this codebase's other small-graph checks already take (e.g.
// requirements.ts's countEligibleMembers).
async function dependsOnTransitively(startId: string, targetId: string, executor: DbOrTx = db): Promise<boolean> {
  const visited = new Set<string>();
  const queue = [startId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current === targetId) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    const rows = await executor
      .select({ dependsOnTaskId: taskDependency.dependsOnTaskId })
      .from(taskDependency)
      .where(eq(taskDependency.taskId, current));
    for (const row of rows) queue.push(row.dependsOnTaskId);
  }
  return false;
}

// Dependencies decide what can be finished before what, so adding or
// removing one is a curation act on the dependent task
// (docs/plans/permissions-overhaul-plan.md §2.1). The task depended on is
// only read: depending on a task you do not curate does not change it.
//
// `executor` and `viaTokenId` are as for createRequirement: the transaction the
// caller is writing in (every read here, including the loop check, goes through
// it, so an edge between two tasks made in the same uncommitted transaction
// works), and the connected-agent token the write came through (D4).
export async function addTaskDependency(
  actor: Member,
  taskId: string,
  dependsOnTaskId: string,
  options: { skipCurationGate?: boolean; viaTokenId?: string; executor?: DbOrTx } = {},
) {
  const executor = options.executor ?? db;
  await requireNotOnsiteLockedForCommunity(actor.communityId, executor);
  if (options.skipCurationGate) await requireTaskInCommunity(actor, taskId, executor);
  else await requireCuratorForTask(actor, taskId, executor);
  await requireTaskInCommunity(actor, dependsOnTaskId, executor);

  if (taskId === dependsOnTaskId) {
    throw new AppError("A task can't depend on itself");
  }

  const [existing] = await executor
    .select()
    .from(taskDependency)
    .where(and(eq(taskDependency.taskId, taskId), eq(taskDependency.dependsOnTaskId, dependsOnTaskId)));
  if (existing) {
    throw new ConflictError("This dependency already exists");
  }

  // If dependsOnTaskId already (transitively) depends on taskId, adding
  // this edge would close a loop no task in it could ever finish out
  // of — see finishTask's own dependency check in lifecycle.ts.
  if (await dependsOnTransitively(dependsOnTaskId, taskId, executor)) {
    throw new ConflictError("That would create a circular dependency");
  }

  const logged = !options.skipCurationGate;
  const [dependsOn] = await executor.select({ title: task.title }).from(task).where(eq(task.id, dependsOnTaskId));
  const created = await executor.transaction(async (tx) => {
    // Either end of the edge: an agent neither changes a task that carries a
    // grant nor hangs work on one (D7). Under the grant locks, in the same
    // transaction as the insert; a task made in this transaction cannot carry one.
    if (options.viaTokenId !== undefined && !options.skipCurationGate) {
      await refuseAgentGrantEdit(tx, actor.communityId, [taskId, dependsOnTaskId]);
    }
    const [row] = await tx.insert(taskDependency).values({ taskId, dependsOnTaskId }).returning();
    if (logged) await logDependencyChange(tx, actor, taskId, "created", null, dependsOn?.title ?? null, options.viaTokenId);
    return row;
  });
  if (logged) await tellHoldersAboutDependency(actor, taskId, "added", dependsOn?.title ?? "a task", options.viaTokenId);
  return created;
}

async function logDependencyChange(
  tx: Tx,
  actor: Member,
  taskId: string,
  action: "created" | "deleted",
  oldTitle: string | null,
  newTitle: string | null,
  viaTokenId?: string,
) {
  const ref = await getTaskRef(taskId, tx);
  if (!ref) return;
  await recordTaskStructureChange(
    tx,
    actor,
    ref,
    [{ field: "dependency", action, oldValue: oldTitle, newValue: newTitle }],
    viaTokenId,
  );
}

async function tellHoldersAboutDependency(
  actor: Member,
  taskId: string,
  verb: "added" | "removed",
  title: string,
  viaTokenId?: string,
) {
  const ref = await getTaskRef(taskId);
  if (ref) {
    await notifyTaskHolders(actor, ref, `changed this task's dependencies: ${verb} '${title}'`, {
      viaAgent: viaTokenId !== undefined,
    });
  }
}

export async function removeTaskDependency(
  actor: Member,
  taskId: string,
  dependsOnTaskId: string,
  options: { viaTokenId?: string } = {},
) {
  await requireNotOnsiteLockedForCommunity(actor.communityId);
  await requireCuratorForTask(actor, taskId);

  const [dependsOn] = await db.select({ title: task.title }).from(task).where(eq(task.id, dependsOnTaskId));
  const deleted = await db.transaction(async (tx) => {
    if (options.viaTokenId !== undefined) await refuseAgentGrantEdit(tx, actor.communityId, [taskId, dependsOnTaskId]);
    const rows = await tx
      .delete(taskDependency)
      .where(and(eq(taskDependency.taskId, taskId), eq(taskDependency.dependsOnTaskId, dependsOnTaskId)))
      .returning();
    if (rows.length > 0) {
      await logDependencyChange(tx, actor, taskId, "deleted", dependsOn?.title ?? null, null, options.viaTokenId);
    }
    return rows;
  });
  if (deleted.length === 0) {
    throw new NotFoundError("Dependency not found");
  }
  await tellHoldersAboutDependency(actor, taskId, "removed", dependsOn?.title ?? "a task", options.viaTokenId);
}
