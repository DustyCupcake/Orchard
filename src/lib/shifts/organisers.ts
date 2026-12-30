import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import { cycle, member, shiftOccurrence, shiftSeries, shiftSignup, task, taskAssignment } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { NotFoundError } from "../errors";
import { holdsGrants } from "../grant-pause";
import { isShiftManagerForScope } from "./management";

// The task that organises a set of shifts (shift_series.sourceTaskId): "Set up
// cooking shifts" is held by someone, and the cooking shifts are what it looks
// after. Its holder runs those shifts and no others, next to the scope's shift
// manager. Holding follows the same rule as any authority a task carries
// (holdsGrants): not a shadow, and not paused, lapsed or displaced.

type Member = typeof memberTable.$inferSelect;
type OrganisingTask = { id: string; title: string; branchId: string; cycleId: string | null };

export async function getOrganisingTask(actor: Member, taskId: string): Promise<OrganisingTask> {
  const [row] = await db
    .select({ id: task.id, title: task.title, branchId: task.branchId, cycleId: task.cycleId })
    .from(task)
    .where(and(eq(task.id, taskId), eq(task.communityId, actor.communityId)));
  if (!row) {
    throw new NotFoundError("Task not found in your community");
  }
  return row;
}

export async function isShiftOrganiser(actor: Member, taskId: string): Promise<boolean> {
  const [held] = await db
    .select({ taskId: taskAssignment.taskId })
    .from(taskAssignment)
    .where(and(eq(taskAssignment.taskId, taskId), eq(taskAssignment.memberId, actor.id), holdsGrants))
    .limit(1);
  return Boolean(held);
}

/** Whether this member can add shifts to a task: its holders, and the shift manager where it sits. */
export async function canOrganiseShiftsForTask(actor: Member, t: Pick<OrganisingTask, "id" | "cycleId">) {
  return (await isShiftOrganiser(actor, t.id)) || (await isShiftManagerForScope(actor, t.cycleId));
}

export interface ShiftOrganiser {
  taskId: string;
  title: string;
  holders: { id: string; name: string }[];
  /** Somebody holds the task and it isn't finished, so its shifts are theirs to look after. Otherwise the shift manager's. */
  active: boolean;
}

/** The organising tasks behind these ids, with who holds each. Nulls are skipped. */
export async function listShiftOrganisers(taskIds: (string | null)[]): Promise<Map<string, ShiftOrganiser>> {
  const ids = [...new Set(taskIds.filter((id): id is string => id !== null))];
  const byTask = new Map<string, ShiftOrganiser>();
  if (ids.length === 0) return byTask;
  const rows = await db
    .select({ taskId: task.id, title: task.title, status: task.status, memberId: member.id, memberName: member.name })
    .from(task)
    .leftJoin(taskAssignment, and(eq(taskAssignment.taskId, task.id), holdsGrants))
    .leftJoin(member, eq(member.id, taskAssignment.memberId))
    .where(inArray(task.id, ids))
    .orderBy(asc(member.name), asc(member.id));
  for (const r of rows) {
    const entry = byTask.get(r.taskId) ?? { taskId: r.taskId, title: r.title, holders: [], active: false };
    if (r.memberId && r.memberName !== null) {
      entry.holders.push({ id: r.memberId, name: r.memberName });
      entry.active = r.status !== "done";
    }
    byTask.set(r.taskId, entry);
  }
  return byTask;
}

export interface TaskShifts {
  series: typeof shiftSeries.$inferSelect;
  /** Confirmed, and its roster is open (a standing series always is). */
  signupsOpen: boolean;
  /** In date order, past ones included. */
  occurrences: { id: string; startsAt: Date; endsAt: Date; capacity: number; names: string[] }[];
}

/**
 * The shifts a task organises, with who is signed up for each: any member can
 * read them. Ones still waiting for the shift manager are only listed when
 * `includeUnconfirmed`, for the people running them.
 */
export async function listShiftsForTask(
  actor: Member,
  taskId: string,
  { includeUnconfirmed = false }: { includeUnconfirmed?: boolean } = {},
): Promise<TaskShifts[]> {
  const seriesRows = (
    await db
      .select({ series: shiftSeries, openedAt: cycle.shiftSignupsOpenedAt })
      .from(shiftSeries)
      .leftJoin(cycle, eq(cycle.id, shiftSeries.cycleId))
      .where(
        and(
          eq(shiftSeries.sourceTaskId, taskId),
          eq(shiftSeries.communityId, actor.communityId),
          isNull(shiftSeries.archivedAt),
        ),
      )
      .orderBy(desc(shiftSeries.createdAt))
  ).filter((r) => includeUnconfirmed || r.series.confirmedAt !== null);
  if (seriesRows.length === 0) return [];

  const rows = await db
    .select({ occurrence: shiftOccurrence, name: member.name })
    .from(shiftOccurrence)
    .leftJoin(shiftSignup, eq(shiftSignup.occurrenceId, shiftOccurrence.id))
    .leftJoin(member, eq(member.id, shiftSignup.memberId))
    .where(inArray(shiftOccurrence.seriesId, seriesRows.map((r) => r.series.id)))
    .orderBy(asc(shiftOccurrence.startsAt), asc(shiftOccurrence.id), asc(shiftSignup.signedUpAt));

  return seriesRows.map(({ series, openedAt }) => {
    const occurrences = new Map<string, TaskShifts["occurrences"][number]>();
    for (const { occurrence: o, name } of rows) {
      if (o.seriesId !== series.id) continue;
      const entry = occurrences.get(o.id) ?? {
        id: o.id,
        startsAt: o.startsAt,
        endsAt: o.endsAt,
        capacity: o.capacity ?? series.defaultCapacity,
        names: [],
      };
      if (name !== null) entry.names.push(name);
      occurrences.set(o.id, entry);
    }
    return {
      series,
      signupsOpen: series.confirmedAt !== null && (series.cycleId === null || openedAt !== null),
      occurrences: [...occurrences.values()],
    };
  });
}
