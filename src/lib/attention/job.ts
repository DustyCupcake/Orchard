import { and, eq, inArray, ne } from "drizzle-orm";
import { db } from "@/db";
import { notInClosedEvent } from "../cycles/open-filter";
import { community, task, taskAssignment, taskDependency } from "@/db/schema";
import { computeAttention, type AttentionReason } from "./compute";
import { loadWaitingDuties } from "./duties";
import { announceWaitingDuties, notifyHoldersOfFlag } from "./notices";
import { loadTaskDates } from "./task-dates";
import { logEngagementEvent } from "../engagement";
import { notifyBackstopOfHardFlag } from "../backstop";

// Recomputes attention_level for every not-done task across every
// Community, writing back only the rows whose level actually changed.
// Called on a schedule (see src/instrumentation.ts) and, for
// verification, from POST /api/attention/recompute. A closed event's
// tasks are left out: closing locks the event, so their flags stay as
// they were at the close, and nobody is told (or logged as ignoring a
// nudge) about work that can no longer be done. An escalated task is left
// out too: a coordinator put it there, so it stays until it is de-escalated
// or a lifecycle transition clears it.
//
// `taskIds` narrows the run to those tasks, for an action whose answer
// should show at once rather than at the next tick.
export async function recomputeAttentionLevels(
  options: { taskIds?: string[] } = {},
): Promise<{ checked: number; updated: number }> {
  const communities = await db.select().from(community);
  const communityById = new Map(communities.map((c) => [c.id, c]));

  const tasks = await db
    .select({
      id: task.id,
      communityId: task.communityId,
      cycleId: task.cycleId,
      title: task.title,
      status: task.status,
      critical: task.critical,
      phaseId: task.phaseId,
      browsePeriodEnd: task.browsePeriodEnd,
      statusChangedAt: task.statusChangedAt,
      nextCheckinAt: task.nextCheckinAt,
      attentionLevel: task.attentionLevel,
      attentionReason: task.attentionReason,
    })
    .from(task)
    .where(
      and(
        ne(task.status, "done"),
        ne(task.attentionLevel, "escalated"),
        notInClosedEvent(task.cycleId),
        options.taskIds ? inArray(task.id, options.taskIds) : undefined,
      ),
    );

  if (tasks.length === 0) {
    return { checked: 0, updated: 0 };
  }

  const depRows = await db
    .select({ taskId: taskDependency.taskId, dependsOnStatus: task.status })
    .from(taskDependency)
    .innerJoin(task, eq(taskDependency.dependsOnTaskId, task.id))
    .where(
      inArray(
        taskDependency.taskId,
        tasks.map((t) => t.id),
      ),
    );
  const blockedTaskIds = new Set(
    depRows.filter((d) => d.dependsOnStatus !== "done").map((d) => d.taskId),
  );

  const [datesByTask, dutiesByTask] = await Promise.all([loadTaskDates(tasks), loadWaitingDuties(tasks)]);

  const now = new Date();
  let updated = 0;

  for (const t of tasks) {
    const communityRow = communityById.get(t.communityId);
    if (!communityRow) continue; // orphaned row, shouldn't happen

    const dates = datesByTask.get(t.id)!;
    const { level, reason } = computeAttention(
      {
        status: t.status,
        critical: t.critical,
        statusChangedAt: t.statusChangedAt,
        browsePeriodEnd: t.browsePeriodEnd,
        nextCheckinAt: t.nextCheckinAt,
        unblocked: !blockedTaskIds.has(t.id),
        due: dates.due,
        phaseStart: dates.phaseStart,
        eventStart: dates.eventStart,
        duties: dutiesByTask.get(t.id) ?? [],
        dutiesCountedFrom: communityRow.dutiesCountedFrom,
      },
      { softDays: communityRow.stalenessSoftDays, hardDays: communityRow.stalenessHardDays },
      now,
    );

    const levelChanged = level !== t.attentionLevel;
    if (levelChanged || !sameReason(reason, t.attentionReason)) {
      // Only over the level read above: not over an escalation made since, and
      // when two runs overlap, only one of them goes on to tell anybody.
      const written = await db
        .update(task)
        .set({ attentionLevel: level, attentionReason: reason })
        .where(and(eq(task.id, t.id), eq(task.attentionLevel, t.attentionLevel)))
        .returning({ id: task.id });
      if (written.length === 0) continue;
      updated++;
      // The same flag with a different reason is not a new event for anybody.
      if (!levelChanged) continue;

      // D7 (docs/plans/archive/cycle-scope-remediation-plan.md §4.7) — the only
      // backstop notification: an unclaimed critical task's hard-flag transition
      // tells the scope's backstop it happened. The scope is the task's
      // own placement (§2.1); a cycle-less critical resolves to the
      // community/evergreen backstop. Nobody is told on browse-close —
      // that's visible on the backstop's duty view and the board
      // "Backstop: {name}" marker.
      if (t.critical && t.status === "unclaimed" && level === "hard") {
        await notifyBackstopOfHardFlag({
          communityId: t.communityId,
          cycleId: t.cycleId,
          taskId: t.id,
          taskTitle: t.title,
        });
      }

      // A held task's first flag is its holders' to deal with, so they are told
      // then and not again when it turns hard. Whatever began before the community
      // had this stays quiet: the upgrade is not a reason to write to everyone.
      if (t.status !== "unclaimed" && t.attentionLevel === "ok" && reason) {
        const began =
          reason.kind === "date_passed"
            ? dates.due?.overAt
            : reason.kind === "parked"
              ? t.nextCheckinAt
              : reason.kind === "duty_undecided"
                ? dates.eventStart?.startsAt
                : null;
        if (!began || began >= communityRow.dutiesCountedFrom) await notifyHoldersOfFlag(t, { level, reason });
      }

      // "Ignoring the nudge past a grace period re-flags the task" —
      // see docs/spec.md's Owner-set nudges and
      // docs/plans/development-plan.md's Phase 52. Only the exact transition
      // into hard for a still-Waiting task counts as "the nudge got
      // ignored" — a flag from a passed date or an ignored duty is a
      // different trigger entirely, not logged here. nextCheckinAt/waitingNote are task-level, not
      // per-holder, so every current real (non-shadow) co-holder is
      // collectively answerable for it — logged for each.
      if (t.status === "waiting" && level === "hard" && reason?.kind === "parked") {
        const holders = await db
          .select({ memberId: taskAssignment.memberId })
          .from(taskAssignment)
          .where(and(eq(taskAssignment.taskId, t.id), eq(taskAssignment.isShadow, false)));
        for (const h of holders) {
          await logEngagementEvent(db, h.memberId, "nudge_ignored", t.id);
        }
      }
    }
  }

  // Only on the schedule: a run narrowed to some tasks is somebody's own action
  // showing its answer, not the moment to look for news.
  if (!options.taskIds) {
    await announceWaitingDuties(tasks, dutiesByTask, (id) => communityById.get(id)!.dutiesCountedFrom);
  }

  return { checked: tasks.length, updated };
}

// Field by field: jsonb doesn't keep the order the keys were written in.
function sameReason(a: AttentionReason | null, b: AttentionReason | null): boolean {
  if (!a || !b) return a === b;
  const left = Object.entries(a);
  const right = new Map(Object.entries(b));
  return left.length === right.size && left.every(([key, value]) => right.get(key) === value);
}
