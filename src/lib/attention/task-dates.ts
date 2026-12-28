import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { db } from "@/db";
import { community, cycle, phase, taskMilestone } from "@/db/schema";
import { effectiveTimeZone, instantFromZoned, recomputeBoundary } from "../dates";
import type { TaskDueDate, TaskStart } from "./compute";

// The dates a task's flag is decided by (docs/plans/task-flagging-plan.md F8):
// its deadline milestone, else its phase's end, else its event's end. Resolved
// in one batch, since the job asks for every open task every five minutes.

const DAY_MS = 24 * 60 * 60 * 1000;
const COMING_UP_DAYS = 7;

export type TaskDates = {
  due: TaskDueDate | null;
  phaseStart: TaskStart | null;
  /** Its event's start, unless a deadline or its phase's end is there to go by (F9). */
  eventStart: TaskStart | null;
  /** From when the date is worth showing as "coming up" (F10). Null when there is no date. */
  comingUpFrom: Date | null;
};

type TaskRef = { id: string; communityId: string; cycleId: string | null; phaseId: string | null };

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function startOfDay(date: string, timeZone: string): Date {
  return instantFromZoned(`${date}T00:00`, timeZone);
}

export async function loadTaskDates(tasks: TaskRef[]): Promise<Map<string, TaskDates>> {
  if (tasks.length === 0) return new Map();
  const cycleIds = [...new Set(tasks.flatMap((t) => t.cycleId ?? []))];
  const phaseIds = [...new Set(tasks.flatMap((t) => t.phaseId ?? []))];

  const [communities, cycles, phases, deadlines] = await Promise.all([
    db
      .select({ id: community.id, phasesEnabled: community.phasesEnabled, timeZone: community.timeZone })
      .from(community)
      .where(inArray(community.id, [...new Set(tasks.map((t) => t.communityId))])),
    cycleIds.length === 0 ? [] : db.select().from(cycle).where(inArray(cycle.id, cycleIds)),
    cycleIds.length === 0 && phaseIds.length === 0
      ? []
      : db
          .select()
          .from(phase)
          .where(
            or(
              cycleIds.length > 0 ? inArray(phase.cycleId, cycleIds) : undefined,
              phaseIds.length > 0 ? inArray(phase.id, phaseIds) : undefined,
            ),
          ),
    // Only a deadline a holder stands behind, and only while it is still to be
    // met: a suggested date flags nobody, and one marked done has been kept.
    db
      .select()
      .from(taskMilestone)
      .where(
        and(
          inArray(
            taskMilestone.taskId,
            tasks.map((t) => t.id),
          ),
          eq(taskMilestone.isDeadline, true),
          eq(taskMilestone.status, "confirmed"),
          isNull(taskMilestone.completedAt),
        ),
      ),
  ]);
  const communityById = new Map(communities.map((c) => [c.id, c]));
  const cycleById = new Map(cycles.map((c) => [c.id, c]));
  const phaseById = new Map(phases.map((p) => [p.id, p]));
  const deadlineByTask = new Map(deadlines.map((m) => [m.taskId, m]));

  const deadlineDate = (t: TaskRef, m: (typeof deadlines)[number]): string | null => {
    if (m.dateType === "absolute") return m.absoluteDate;
    if (!m.parentType || !m.relativeBasis || m.relativeValue === null) return null;
    const parentPhaseId = m.phaseId ?? t.phaseId;
    const parent =
      m.parentType === "phase"
        ? parentPhaseId && phaseById.get(parentPhaseId)
        : t.cycleId && cycleById.get(t.cycleId);
    if (!parent) return null;
    return recomputeBoundary(
      { dateType: m.dateType, date: m.absoluteDate, relativeBasis: m.relativeBasis, relativeValue: m.relativeValue },
      parent.startDate,
      parent.endDate,
    ).date;
  };

  return new Map(
    tasks.map((t) => {
      const home = communityById.get(t.communityId);
      const event = t.cycleId ? cycleById.get(t.cycleId) : undefined;
      const ownPhase = home?.phasesEnabled && t.phaseId ? phaseById.get(t.phaseId) : undefined;
      const timeZone = effectiveTimeZone(event, home ?? {});

      const milestone = deadlineByTask.get(t.id);
      const milestoneDate = milestone ? deadlineDate(t, milestone) : null;
      let due: Omit<TaskDueDate, "overAt"> | null = null;
      if (milestone && milestoneDate) due = { source: "deadline", label: milestone.label, date: milestoneDate };
      else if (ownPhase?.endDate) due = { source: "phase", label: ownPhase.name, date: ownPhase.endDate };
      else if (event?.endDate) due = { source: "event", label: event.name, date: event.endDate };

      // The last week, or the last quarter of a phase when that is shorter: in a
      // four-day phase everything would otherwise be "coming up" from before it began.
      let leadDays = COMING_UP_DAYS;
      if (due?.source === "phase" && ownPhase?.startDate) {
        const length = Math.round((Date.parse(due.date) - Date.parse(ownPhase.startDate)) / DAY_MS) + 1;
        leadDays = Math.min(COMING_UP_DAYS, Math.max(1, Math.ceil(length / 4)));
      }

      return [
        t.id,
        {
          due: due && { ...due, overAt: startOfDay(addDays(due.date, 1), timeZone) },
          phaseStart: ownPhase?.startDate
            ? { label: ownPhase.name, date: ownPhase.startDate, startsAt: startOfDay(ownPhase.startDate, timeZone) }
            : null,
          eventStart:
            event?.startDate && due?.source !== "deadline" && due?.source !== "phase"
              ? { label: event.name, date: event.startDate, startsAt: startOfDay(event.startDate, timeZone) }
              : null,
          comingUpFrom: due && startOfDay(addDays(due.date, -leadDays), timeZone),
        },
      ] as const;
    }),
  );
}
