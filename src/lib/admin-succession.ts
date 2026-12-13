import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { cycle, permissionGrant, task, taskAssignment } from "@/db/schema";
import { ConflictError } from "./errors";
import { holdsGrants } from "./grant-pause";

// Admin succession by event (docs/plans/permissions-overhaul-plan.md §2.7).
//
// Admin is community-wide however its task is placed, so an event placement can
// only mark *renewal*: "this event's admins". Two rules follow.
//
// One open event at a time. An admin-granting task sits in at most one open event
// (an event with no closedAt); attaching admin to a task in an open event, or
// moving such a task into one, is refused while ANOTHER open event already has an
// admin-granting task. Several admin tasks in the same event are fine.
//
// Succession. Once a newer event's admin-granting task has a holder (non-shadow,
// non-outgoing), admin-granting tasks in older events stop conferring admin.
// "Newer" is the event that starts later: start_date, or when an event has no
// dates, when its row was started (started_at); an event with neither cannot be
// ordered and is never superseded. Nothing else changes: a cycle-less admin task is
// never superseded (it relies on confirmation), an event without an admin task
// changes nothing, and there is no gap, because the old grant keeps working until
// the newer one has a holder, even after its own event closes.
//
// Kept free of permissions.ts and settings/admins.ts (both import this) so it can
// sit under either.

export interface AdminGrantingTask {
  taskId: string;
  title: string;
  cycleId: string | null;
  cycleName: string | null;
  // Epoch ms, or null for a cycle-less task or an event with no dates.
  eventStart: number | null;
  eventClosed: boolean;
}

function eventStartOf(row: { startDate: string | null; startedAt: Date | null }): number | null {
  if (row.startDate) return Date.parse(`${row.startDate}T00:00:00Z`);
  return row.startedAt ? row.startedAt.getTime() : null;
}

export async function listAdminGrantingTasks(communityId: string, executor: DbOrTx = db): Promise<AdminGrantingTask[]> {
  const rows = await executor
    .select({
      taskId: task.id,
      title: task.title,
      cycleId: task.cycleId,
      cycleName: cycle.name,
      startDate: cycle.startDate,
      startedAt: cycle.startedAt,
      closedAt: cycle.closedAt,
    })
    .from(permissionGrant)
    .innerJoin(task, eq(task.id, permissionGrant.taskId))
    .leftJoin(cycle, eq(cycle.id, task.cycleId))
    .where(and(eq(permissionGrant.communityId, communityId), eq(permissionGrant.moduleKey, "admin")));
  return rows.map((r) => ({
    taskId: r.taskId,
    title: r.title,
    cycleId: r.cycleId,
    cycleName: r.cycleName,
    eventStart: r.cycleId ? eventStartOf(r) : null,
    eventClosed: r.closedAt !== null,
  }));
}

// The admin-granting tasks that currently confer admin: every one, minus those in
// an event older than another event's admin task that has a holder.
export async function listConferringAdminTaskIds(communityId: string): Promise<string[]> {
  const tasks = await listAdminGrantingTasks(communityId);
  if (tasks.length === 0) return [];
  const eventTasks = tasks.filter((t) => t.cycleId !== null && t.eventStart !== null);
  if (eventTasks.length < 2) return tasks.map((t) => t.taskId);

  const held = await db
    .selectDistinct({ taskId: taskAssignment.taskId })
    .from(taskAssignment)
    .where(
      and(
        inArray(
          taskAssignment.taskId,
          eventTasks.map((t) => t.taskId),
        ),
        eq(taskAssignment.isShadow, false),
        eq(taskAssignment.isOutgoing, false),
        holdsGrants,
      ),
    );
  const heldIds = new Set(held.map((h) => h.taskId));
  // The start of the newest event whose admin task has a holder.
  const newestHeldStart = eventTasks
    .filter((t) => heldIds.has(t.taskId))
    .reduce<number | null>((max, t) => (max === null || t.eventStart! > max ? t.eventStart! : max), null);

  return tasks
    .filter((t) => !(t.eventStart !== null && newestHeldStart !== null && t.eventStart < newestHeldStart))
    .map((t) => t.taskId);
}

// Refuses to put an admin-granting task into an open event while ANOTHER open
// event already has one. `cycleId` is where the task would be (null: cycle-less,
// always fine); `taskId` is the task being attached or moved, left out of the
// search so it never conflicts with itself.
export async function requireNoAdminInAnotherOpenEvent(
  executor: DbOrTx,
  communityId: string,
  taskId: string,
  cycleId: string | null,
): Promise<void> {
  if (cycleId === null) return;
  const [target] = await executor.select({ closedAt: cycle.closedAt }).from(cycle).where(eq(cycle.id, cycleId));
  if (!target || target.closedAt !== null) return;

  const [other] = await executor
    .select({ title: task.title, cycleName: cycle.name })
    .from(permissionGrant)
    .innerJoin(task, eq(task.id, permissionGrant.taskId))
    .innerJoin(cycle, eq(cycle.id, task.cycleId))
    .where(
      and(
        eq(permissionGrant.communityId, communityId),
        eq(permissionGrant.moduleKey, "admin"),
        ne(task.id, taskId),
        ne(cycle.id, cycleId),
        isNull(cycle.closedAt),
      ),
    )
    .limit(1);
  if (other) {
    throw new ConflictError(
      `Admins can only be set up for one open event at a time. "${other.title}" already grants admin in ${other.cycleName}. Close that event, or move the grant there, first.`,
    );
  }
}
