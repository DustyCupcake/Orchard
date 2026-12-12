import { and, eq, inArray, ne } from "drizzle-orm";
import { db } from "@/db";
import { notInClosedEvent } from "../cycles/open-filter";
import { community, phase, task, taskAssignment, taskDependency } from "@/db/schema";
import { computeAttentionLevel } from "./compute";
import { logEngagementEvent } from "../engagement";
import { notifyBackstopOfHardFlag } from "../backstop";

// Recomputes attention_level for every not-done task across every
// Community, writing back only the rows whose level actually changed.
// Called on a schedule (see src/instrumentation.ts) and, for
// verification, from POST /api/attention/recompute. A closed event's
// tasks are left out: closing locks the event, so their flags stay as
// they were at the close, and nobody is told (or logged as ignoring a
// nudge) about work that can no longer be done.
export async function recomputeAttentionLevels(): Promise<{ checked: number; updated: number }> {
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
      createdAt: task.createdAt,
      statusChangedAt: task.statusChangedAt,
      nextCheckinAt: task.nextCheckinAt,
      attentionLevel: task.attentionLevel,
      // date columns come back as "YYYY-MM-DD" strings in Drizzle by
      // default (unlike timestamp columns, which are real Dates).
      phaseEndDate: phase.endDate,
    })
    .from(task)
    .leftJoin(phase, eq(task.phaseId, phase.id))
    .where(and(ne(task.status, "done"), notInClosedEvent(task.cycleId)));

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

  const now = new Date();
  let updated = 0;

  for (const t of tasks) {
    const communityRow = communityById.get(t.communityId);
    if (!communityRow) continue; // orphaned row, shouldn't happen

    const level = computeAttentionLevel(
      {
        status: t.status,
        critical: t.critical,
        createdAt: t.createdAt,
        statusChangedAt: t.statusChangedAt,
        nextCheckinAt: t.nextCheckinAt,
        unblocked: !blockedTaskIds.has(t.id),
        phaseEndDate:
          communityRow.phasesEnabled && t.phaseEndDate ? new Date(t.phaseEndDate) : null,
      },
      { softDays: communityRow.stalenessSoftDays, hardDays: communityRow.stalenessHardDays },
      now,
    );

    if (level !== t.attentionLevel) {
      await db.update(task).set({ attentionLevel: level }).where(eq(task.id, t.id));
      updated++;

      // D7 (docs/plans/archive/cycle-scope-remediation-plan.md §4.7) — the only
      // backstop notification: a critical task's hard-flag transition
      // tells the scope's backstop it happened. The scope is the task's
      // own placement (§2.1); a cycle-less critical resolves to the
      // community/evergreen backstop. Nobody is told on browse-close —
      // that's visible on the backstop's duty view and the board
      // "Backstop: {name}" marker.
      if (t.critical && level === "hard") {
        await notifyBackstopOfHardFlag({
          communityId: t.communityId,
          cycleId: t.cycleId,
          taskId: t.id,
          taskTitle: t.title,
        });
      }

      // "Ignoring the nudge past a grace period re-flags the task" —
      // see docs/spec.md's Owner-set nudges and
      // docs/plans/development-plan.md's Phase 52. Only the exact transition
      // into hard for a still-Waiting task counts as "the nudge got
      // ignored" — a soft→hard flip from ordinary staleness or a
      // passed phase end date is a different trigger entirely, not
      // logged here. nextCheckinAt/waitingNote are task-level, not
      // per-holder, so every current real (non-shadow) co-holder is
      // collectively answerable for it — logged for each.
      if (t.status === "waiting" && level === "hard") {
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

  return { checked: tasks.length, updated };
}
