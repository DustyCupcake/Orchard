import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { task, taskAssignment } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { notInClosedEvent } from "../cycles/open-filter";
import type { TaskDueDate } from "./compute";
import { loadTaskDates } from "./task-dates";

export type ComingUpTask = {
  id: string;
  title: string;
  cycleId: string | null;
  phaseId: string | null;
  due: TaskDueDate;
};

/**
 * Tasks this member holds whose date is near, soonest first. Something to know
 * about, not a flag (docs/plans/task-flagging-plan.md F10), so the sidebar's
 * count leaves it out. A parked task is quiet until the date its holder chose.
 */
export async function listComingUpTasks(
  actor: typeof memberTable.$inferSelect,
  now: Date = new Date(),
): Promise<ComingUpTask[]> {
  const held = await db
    .select({
      id: task.id,
      title: task.title,
      communityId: task.communityId,
      cycleId: task.cycleId,
      phaseId: task.phaseId,
    })
    .from(taskAssignment)
    .innerJoin(task, eq(taskAssignment.taskId, task.id))
    .where(
      and(
        eq(taskAssignment.memberId, actor.id),
        eq(taskAssignment.isShadow, false),
        eq(task.communityId, actor.communityId),
        eq(task.status, "claimed"),
        notInClosedEvent(task.cycleId),
      ),
    );
  const dates = await loadTaskDates(held);
  return held
    .flatMap(({ id, title, cycleId, phaseId }) => {
      const { due, comingUpFrom } = dates.get(id)!;
      return due && comingUpFrom && now >= comingUpFrom && now < due.overAt
        ? [{ id, title, cycleId, phaseId, due }]
        : [];
    })
    .sort((a, b) => a.due.date.localeCompare(b.due.date) || a.title.localeCompare(b.title));
}
