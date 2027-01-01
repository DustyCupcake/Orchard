import { and, eq, gt, inArray, ne } from "drizzle-orm";
import { db } from "@/db";
import { shiftOccurrence, shiftSeries, shiftSignup, task, taskAssignment, type member as memberTable } from "@/db/schema";
import { listConferringAdminTaskIds } from "../admin-succession";
import { holdsGrants } from "../grant-pause";
import { isAdminHolder } from "../settings/admins";

/** What a member should know before leaving: what they let go of, and whether anybody is left to run things. */
export async function describeLeaving(actor: typeof memberTable.$inferSelect) {
  const [tasks, shifts, adminTaskIds, isHolder] = await Promise.all([
    db
      .select({ id: task.id, title: task.title })
      .from(taskAssignment)
      .innerJoin(task, eq(task.id, taskAssignment.taskId))
      .where(and(eq(taskAssignment.memberId, actor.id), ne(task.status, "done")))
      .orderBy(task.title),
    db
      .select({ id: shiftSignup.id, title: shiftSeries.title, startsAt: shiftOccurrence.startsAt })
      .from(shiftSignup)
      .innerJoin(shiftOccurrence, eq(shiftOccurrence.id, shiftSignup.occurrenceId))
      .innerJoin(shiftSeries, eq(shiftSeries.id, shiftOccurrence.seriesId))
      .where(and(eq(shiftSignup.memberId, actor.id), gt(shiftOccurrence.startsAt, new Date())))
      .orderBy(shiftOccurrence.startsAt),
    listConferringAdminTaskIds(actor.communityId),
    isAdminHolder(actor),
  ]);
  const [other] =
    isHolder && adminTaskIds.length > 0
      ? await db
          .select({ id: taskAssignment.memberId })
          .from(taskAssignment)
          .where(and(inArray(taskAssignment.taskId, adminTaskIds), holdsGrants, ne(taskAssignment.memberId, actor.id)))
          .limit(1)
      : [];
  return { tasks, shifts, lastAdmin: isHolder && !other };
}
