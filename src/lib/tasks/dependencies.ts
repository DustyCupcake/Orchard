import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, type Tx } from "@/db";
import { task, taskDependency } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { requireCuratorForTask } from "../curation";
import { AppError, ConflictError, NotFoundError } from "../errors";
import { requireNotOnsiteLockedForCommunity } from "../onsite-mode";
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
async function dependsOnTransitively(startId: string, targetId: string): Promise<boolean> {
  const visited = new Set<string>();
  const queue = [startId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current === targetId) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    const rows = await db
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
export async function addTaskDependency(
  actor: Member,
  taskId: string,
  dependsOnTaskId: string,
  options: { skipCurationGate?: boolean } = {},
) {
  await requireNotOnsiteLockedForCommunity(actor.communityId);
  if (options.skipCurationGate) await requireTaskInCommunity(actor, taskId);
  else await requireCuratorForTask(actor, taskId);
  await requireTaskInCommunity(actor, dependsOnTaskId);

  if (taskId === dependsOnTaskId) {
    throw new AppError("A task can't depend on itself");
  }

  const [existing] = await db
    .select()
    .from(taskDependency)
    .where(and(eq(taskDependency.taskId, taskId), eq(taskDependency.dependsOnTaskId, dependsOnTaskId)));
  if (existing) {
    throw new ConflictError("This dependency already exists");
  }

  // If dependsOnTaskId already (transitively) depends on taskId, adding
  // this edge would close a loop no task in it could ever finish out
  // of — see finishTask's own dependency check in lifecycle.ts.
  if (await dependsOnTransitively(dependsOnTaskId, taskId)) {
    throw new ConflictError("That would create a circular dependency");
  }

  const logged = !options.skipCurationGate;
  const [dependsOn] = await db.select({ title: task.title }).from(task).where(eq(task.id, dependsOnTaskId));
  const created = await db.transaction(async (tx) => {
    const [row] = await tx.insert(taskDependency).values({ taskId, dependsOnTaskId }).returning();
    if (logged) await logDependencyChange(tx, actor, taskId, "created", null, dependsOn?.title ?? null);
    return row;
  });
  if (logged) await tellHoldersAboutDependency(actor, taskId, "added", dependsOn?.title ?? "a task");
  return created;
}

async function logDependencyChange(
  tx: Tx,
  actor: Member,
  taskId: string,
  action: "created" | "deleted",
  oldTitle: string | null,
  newTitle: string | null,
) {
  const ref = await getTaskRef(taskId);
  if (!ref) return;
  await recordTaskStructureChange(tx, actor, ref, [
    { field: "dependency", action, oldValue: oldTitle, newValue: newTitle },
  ]);
}

async function tellHoldersAboutDependency(actor: Member, taskId: string, verb: "added" | "removed", title: string) {
  const ref = await getTaskRef(taskId);
  if (ref) await notifyTaskHolders(actor, ref, `changed this task's dependencies: ${verb} '${title}'`);
}

export async function removeTaskDependency(actor: Member, taskId: string, dependsOnTaskId: string) {
  await requireNotOnsiteLockedForCommunity(actor.communityId);
  await requireCuratorForTask(actor, taskId);

  const [dependsOn] = await db.select({ title: task.title }).from(task).where(eq(task.id, dependsOnTaskId));
  const deleted = await db.transaction(async (tx) => {
    const rows = await tx
      .delete(taskDependency)
      .where(and(eq(taskDependency.taskId, taskId), eq(taskDependency.dependsOnTaskId, dependsOnTaskId)))
      .returning();
    if (rows.length > 0) await logDependencyChange(tx, actor, taskId, "deleted", dependsOn?.title ?? null, null);
    return rows;
  });
  if (deleted.length === 0) {
    throw new NotFoundError("Dependency not found");
  }
  await tellHoldersAboutDependency(actor, taskId, "removed", dependsOn?.title ?? "a task");
}
