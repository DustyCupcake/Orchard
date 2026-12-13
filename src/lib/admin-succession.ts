import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { db, type DbOrTx, type Tx } from "@/db";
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
// Succession. Once a newer event's admin-granting task has a holder (the authority
// rule in grant-pause.ts), admin-granting tasks in older events stop conferring admin.
// "Newer" is the event that starts later: start_date, or when an event has no
// dates, when its row was started (started_at); an event with neither cannot be
// ordered and is never superseded. Nothing else changes: a cycle-less admin task is
// never superseded (it relies on confirmation), an event without an admin task
// changes nothing, and there is no gap, because the old grant keeps working until
// the newer one has a holder, even after its own event closes.
//
// Succession sticks. The first time a newer event's admin task gets a holder, the
// admin tasks of the older events are stamped (task.admin_superseded_at, by
// recordAdminSuccession) and never un-stamped, so nothing done afterwards can bring
// the old admins back: not editing an event's dates, not moving a task into another
// event or out of events altogether, not the newer holder lapsing or being paused.
// (The read-time comparison below still covers what was held before the stamp
// existed.) And the two edits that could re-order succession at all, moving an
// admin-granting task between events and changing the start date of an event that
// holds one, need a real admin (requireAdmins), not just curation or the right to
// open an event.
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
  // Set once a newer event's admin task had a holder: it no longer confers admin.
  supersededAt: Date | null;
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
      supersededAt: task.adminSupersededAt,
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
    supersededAt: r.supersededAt,
  }));
}

// The admin-granting tasks that currently confer admin: every one, minus those in
// an event older than another event's admin task that has a holder.
export async function listConferringAdminTaskIds(communityId: string): Promise<string[]> {
  // Once stamped as superseded, a task stays out whatever happens to dates later.
  const tasks = (await listAdminGrantingTasks(communityId)).filter((t) => t.supersededAt === null);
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

// Stamps the admin-granting tasks of every event older than `taskId`'s as
// superseded, when `taskId` is an admin-granting task in an event whose date can be
// ordered. Call it where an admin task is known to have just gained a holder
// (latchAdminsEverClaimedForTask does). Idempotent; never clears a stamp.
export async function recordAdminSuccession(tx: Tx, communityId: string, taskId: string): Promise<void> {
  const all = await listAdminGrantingTasks(communityId, tx);
  const mine = all.find((t) => t.taskId === taskId);
  if (!mine || mine.cycleId === null || mine.eventStart === null) return;
  const older = all
    .filter((t) => t.cycleId !== null && t.eventStart !== null && t.eventStart < mine.eventStart!)
    .map((t) => t.taskId);
  if (older.length === 0) return;
  await tx
    .update(task)
    .set({ adminSupersededAt: new Date() })
    .where(and(inArray(task.id, older), isNull(task.adminSupersededAt)));
}

// Whether an event carries an admin-granting task (so changing its start date
// could re-order succession).
export async function eventHasAdminGrantingTask(executor: DbOrTx, communityId: string, cycleId: string): Promise<boolean> {
  const [row] = await executor
    .select({ id: task.id })
    .from(permissionGrant)
    .innerJoin(task, eq(task.id, permissionGrant.taskId))
    .where(
      and(
        eq(permissionGrant.communityId, communityId),
        eq(permissionGrant.moduleKey, "admin"),
        eq(task.cycleId, cycleId),
      ),
    )
    .limit(1);
  return Boolean(row);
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
