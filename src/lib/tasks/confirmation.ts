import { and, eq, isNull, ne } from "drizzle-orm";
import { db } from "@/db";
import { community, member, task, taskAssignment } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { notInClosedEvent } from "../cycles/open-filter";
import { requireCuratorFor } from "../curation";
import { ConflictError, ForbiddenError } from "../errors";
import { pushOfKind } from "../email/push";
import { sendTaskConfirmationEmail } from "../mailer";
import { notify } from "../notifications/dispatch";
import {
  logPermissionClaim,
  logPermissionRelease,
  lockPermissionGrantTask,
  taskCarriesSensitiveGrant,
} from "../permissions";
import { publicAppUrl } from "../public-url";
import { requireAdmins } from "../settings/admins";
import { describeFieldChange, notifyTaskHolders, recordTaskStructureChange, type TaskFieldChange } from "../task-change-notice";
import { loadTaskForUpdate } from "./lifecycle";

type Member = typeof memberTable.$inferSelect;

// Confirmation: holders of a task the community asked to be confirmed say, every
// so often, that they are still doing it (docs/plans/permissions-overhaul-plan.md
// §2.6). Each task is confirmed on its own, so a person holding three confirms
// three times; the clock is task_assignment.last_confirmed_at.
//
// The life of one assignment on a task with confirmation_required:
//
//   confirmed ── a month before it is due ──▶ reminder (once)
//             ── the due date ──▶ "it is due" notice (once)
//             ── a day after the notice, still unconfirmed ──▶ LAPSED
//
// Lapsed is the handover state that already exists, not a new one: the holder's
// assignment gets isOutgoing = true, plus confirmation_lapsed_at so a lapse can be
// told from someone who chose to step back. The authority rule (grant-pause.ts)
// reads that marker, not is_outgoing: a lapsed holder keeps the task and loses
// every grant it carries, all at once, while a holder who merely stepped back keeps
// theirs until they leave. A lapsed holder's seat counts as open (seatedCount in lifecycle.ts), so
// the task takes new holders through whatever openness it already has: claim,
// request, coordination approval, or a candidacy (for community_endorsed a fresh
// browse window opens if there is not one).
//
// A holder who stepped back on their own (isOutgoing alone, a handover under way)
// is still asked: keeping their authority until they leave is what the handover
// rule says, and the confirmation clock applies to them exactly as to anyone else
// (review H2). Otherwise marking yourself outgoing would be a way to hold a seat
// and its grants indefinitely without ever confirming. Only a holder whose seat has
// already opened (lapsed or displaced) is outside the job.
//
// Confirming later restores them (isOutgoing false, authority back) only while
// their seat is still free: if the task has no capacity left for them because
// somebody else has since taken it, confirming is refused. That is the one rule
// for restoring; it is about the seat, not about time, so a holder who confirms
// a week late on a task nobody else wanted is simply back.
//
// Reminders and lapsing run from runConfirmationJob, registered in
// src/instrumentation.ts beside the other periodic jobs. task.nextCheckinAt is
// not used on purpose: it is the parked task's "I will look again on" date, one
// per task and not per holder, and its reminders are attention levels rather
// than notifications.

export const CONFIRMATION_REMINDER_MONTHS = 1;
// The due-date notice is the last word; the lapse follows a day after it, so a
// holder always gets the notice and a day to answer it, however late the job ran.
export const CONFIRMATION_GRACE_MS = 24 * 60 * 60 * 1000;
// A lapsed holder on a community_endorsed task reopens it for candidates; if its
// browse window has already closed a new one of this length opens.
export const LAPSE_BROWSE_WINDOW_DAYS = 14;

export const MAX_CONFIRMATION_PERIOD_MONTHS = 120;

// Calendar months, UTC, clamped to the end of a shorter month (31 Jan + 1 month
// is 28/29 Feb, not 3 March).
export function addMonths(date: Date, months: number): Date {
  const d = new Date(date.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const daysInTarget = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, daysInTarget));
  return d;
}

export function effectiveConfirmationMonths(
  taskMonths: number | null,
  communityDefaultMonths: number,
): number {
  return taskMonths ?? communityDefaultMonths;
}

export function confirmationDueAt(lastConfirmedAt: Date, months: number): Date {
  return addMonths(lastConfirmedAt, months);
}

export type ConfirmationStatus = "ok" | "due_soon" | "overdue" | "lapsed";

export function confirmationStatus(
  input: { lastConfirmedAt: Date; lapsedAt: Date | null },
  months: number,
  now: Date,
): ConfirmationStatus {
  if (input.lapsedAt) return "lapsed";
  const due = confirmationDueAt(input.lastConfirmedAt, months);
  if (now.getTime() >= due.getTime()) return "overdue";
  if (now.getTime() >= addMonths(due, -CONFIRMATION_REMINDER_MONTHS).getTime()) return "due_soon";
  return "ok";
}

// ── The settings (structural: curation, or admin on a sensitive task) ──────────

export interface TaskConfirmationInput {
  required?: boolean;
  // null clears the override (the community default applies).
  periodMonths?: number | null;
}

// "Holders confirm they are continuing" and its period are structural fields
// (plan §2.6): changing them needs curation over where the task sits, and an
// admin for a task that carries a sensitive grant (the same rule openness
// follows). Turning confirmation on starts everyone's clock now; otherwise a
// task held for years would be overdue the moment the box was ticked.
export async function setTaskConfirmation(actor: Member, taskId: string, input: TaskConfirmationInput) {
  if (input.periodMonths !== undefined && input.periodMonths !== null) {
    if (
      !Number.isInteger(input.periodMonths) ||
      input.periodMonths < 1 ||
      input.periodMonths > MAX_CONFIRMATION_PERIOD_MONTHS
    ) {
      throw new ConflictError(`The confirmation period is between 1 and ${MAX_CONFIRMATION_PERIOD_MONTHS} months`);
    }
  }

  // Slice 5's change log and holder notice cover these two structural fields.
  const changes: TaskFieldChange[] = [];
  const result = await db.transaction(async (tx) => {
    await lockPermissionGrantTask(tx, taskId);
    const existing = await loadTaskForUpdate(tx, taskId, actor.communityId);

    const nextRequired = input.required ?? existing.confirmationRequired;
    const nextPeriod = input.periodMonths !== undefined ? input.periodMonths : existing.confirmationPeriodMonths;
    if (nextRequired === existing.confirmationRequired && nextPeriod === existing.confirmationPeriodMonths) {
      return existing;
    }

    await requireCuratorFor(actor, { branchId: existing.branchId, cycleId: existing.cycleId });
    if (await taskCarriesSensitiveGrant(actor.communityId, taskId)) {
      await requireAdmins(actor);
    }

    const [updated] = await tx
      .update(task)
      .set({ confirmationRequired: nextRequired, confirmationPeriodMonths: nextPeriod })
      .where(eq(task.id, taskId))
      .returning();

    if (nextRequired && !existing.confirmationRequired) {
      await tx
        .update(taskAssignment)
        .set({ lastConfirmedAt: new Date(), confirmationRemindedAt: null, confirmationDueNotifiedAt: null })
        .where(and(eq(taskAssignment.taskId, taskId), isNull(taskAssignment.confirmationLapsedAt)));
    }

    if (nextRequired !== existing.confirmationRequired) {
      changes.push({
        field: "confirmationRequired",
        action: "updated",
        oldValue: existing.confirmationRequired ? "yes" : "no",
        newValue: nextRequired ? "yes" : "no",
      });
    }
    if (nextPeriod !== existing.confirmationPeriodMonths) {
      const label = (m: number | null) => (m === null ? "the community default" : `${m} month${m === 1 ? "" : "s"}`);
      changes.push({
        field: "confirmationPeriodMonths",
        action: "updated",
        oldValue: label(existing.confirmationPeriodMonths),
        newValue: label(nextPeriod),
      });
    }
    await recordTaskStructureChange(tx, actor, { id: updated.id, title: updated.title }, changes);
    return updated;
  });
  if (changes.length > 0) {
    await notifyTaskHolders(
      actor,
      { id: result.id, title: result.title },
      `changed this task: ${changes.map((c) => describeFieldChange(c)).join("; ")}`,
    );
  }
  return result;
}

// ── Confirming ─────────────────────────────────────────────────────────────────

// "Still doing this": one click, on the task or from the notification. It does
// not re-run endorsement. Only the actor's own assignment, only as a real holder
// (a shadow is learning, not carrying the task). Returns whether it restored a
// lapsed holder.
export async function confirmContinuing(actor: Member, taskId: string): Promise<{ restored: boolean }> {
  return db.transaction(async (tx) => {
    const current = await loadTaskForUpdate(tx, taskId, actor.communityId);
    const [mine] = await tx
      .select()
      .from(taskAssignment)
      .where(
        and(
          eq(taskAssignment.taskId, taskId),
          eq(taskAssignment.memberId, actor.id),
          eq(taskAssignment.isShadow, false),
        ),
      );
    if (!mine) throw new ForbiddenError("You don't hold this task");
    if (!current.confirmationRequired) {
      throw new ConflictError("This task doesn't ask its holders to confirm");
    }

    let restored = false;
    if (mine.confirmationLapsedAt) {
      // Their seat is free only if the task still has room for them without
      // pushing anyone out: nobody else has taken it (capacity null is unlimited).
      if (current.capacity !== null) {
        const others = await tx
          .select({ memberId: taskAssignment.memberId })
          .from(taskAssignment)
          .where(
            and(
              eq(taskAssignment.taskId, taskId),
              eq(taskAssignment.isShadow, false),
              isNull(taskAssignment.confirmationLapsedAt),
              isNull(taskAssignment.displacedAt),
            ),
          );
        if (others.length >= current.capacity) {
          throw new ConflictError(
            "Your confirmation lapsed and someone else has taken your place on this task, so it can't be restored",
          );
        }
      }
      restored = true;
    }

    await tx
      .update(taskAssignment)
      .set({
        lastConfirmedAt: new Date(),
        confirmationRemindedAt: null,
        confirmationDueNotifiedAt: null,
        ...(restored && { isOutgoing: false, confirmationLapsedAt: null }),
      })
      .where(and(eq(taskAssignment.taskId, taskId), eq(taskAssignment.memberId, actor.id)));

    if (restored) await logPermissionClaim(tx, actor, current);
    return { restored };
  });
}

// ── Reading it ─────────────────────────────────────────────────────────────────

export interface ConfirmationHolderState {
  memberId: string;
  name: string;
  lastConfirmedAt: Date;
  dueAt: Date;
  status: ConfirmationStatus;
}

export interface TaskConfirmationState {
  required: boolean;
  /** The task's own override, or null when the community default applies. */
  periodMonths: number | null;
  effectiveMonths: number;
  communityDefaultMonths: number;
  holders: ConfirmationHolderState[];
}

// Real holders only. Someone who chose to step back is listed too (they are asked
// to confirm like anyone else, review H2); so is a lapsed holder, the state that
// matters most to whoever has to fill the seat. A displaced holder is not: their
// seat was taken back by an endorsement round.
export async function getTaskConfirmationState(
  communityId: string,
  taskId: string,
  now: Date = new Date(),
): Promise<TaskConfirmationState | null> {
  const [row] = await db
    .select({
      required: task.confirmationRequired,
      periodMonths: task.confirmationPeriodMonths,
      communityDefault: community.defaultConfirmationPeriodMonths,
    })
    .from(task)
    .innerJoin(community, eq(community.id, task.communityId))
    .where(and(eq(task.id, taskId), eq(task.communityId, communityId)));
  if (!row) return null;
  const effectiveMonths = effectiveConfirmationMonths(row.periodMonths, row.communityDefault);
  const base = {
    required: row.required,
    periodMonths: row.periodMonths,
    effectiveMonths,
    communityDefaultMonths: row.communityDefault,
  };
  if (!row.required) return { ...base, holders: [] };

  const rows = await db
    .select({
      memberId: taskAssignment.memberId,
      name: member.name,
      lastConfirmedAt: taskAssignment.lastConfirmedAt,
      displacedAt: taskAssignment.displacedAt,
      lapsedAt: taskAssignment.confirmationLapsedAt,
    })
    .from(taskAssignment)
    .innerJoin(member, eq(member.id, taskAssignment.memberId))
    .where(and(eq(taskAssignment.taskId, taskId), eq(taskAssignment.isShadow, false)));
  const holders = rows
    .filter((r) => !r.displacedAt)
    .map((r) => ({
      memberId: r.memberId,
      name: r.name,
      lastConfirmedAt: r.lastConfirmedAt,
      dueAt: confirmationDueAt(r.lastConfirmedAt, effectiveMonths),
      status: confirmationStatus({ lastConfirmedAt: r.lastConfirmedAt, lapsedAt: r.lapsedAt }, effectiveMonths, now),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { ...base, holders };
}

// ── The periodic job ───────────────────────────────────────────────────────────

function dueLabel(due: Date): string {
  return due.toISOString().slice(0, 10);
}

// One pass: sends the month-before reminder and the due-date notice (each once
// per confirmation, claimed with a marker before it is sent so two overlapping
// ticks never double-send) and lapses a holder whose due-date notice went out a
// day ago with no answer. `now` is a parameter so a test can walk the clock.
export async function runConfirmationJob(now: Date = new Date()) {
  const candidates = await db
    .select({
      taskId: task.id,
      taskTitle: task.title,
      communityId: task.communityId,
      memberId: taskAssignment.memberId,
      lastConfirmedAt: taskAssignment.lastConfirmedAt,
      remindedAt: taskAssignment.confirmationRemindedAt,
      dueNotifiedAt: taskAssignment.confirmationDueNotifiedAt,
      periodMonths: task.confirmationPeriodMonths,
      communityDefault: community.defaultConfirmationPeriodMonths,
    })
    .from(taskAssignment)
    .innerJoin(task, eq(task.id, taskAssignment.taskId))
    .innerJoin(community, eq(community.id, task.communityId))
    .where(
      and(
        eq(task.confirmationRequired, true),
        // A finished task asks nothing of its holders (review L6).
        ne(task.status, "done"),
        eq(taskAssignment.isShadow, false),
        // Stepping back on your own does not exempt you; a lapsed or displaced seat
        // is already open and is not asked again.
        isNull(taskAssignment.confirmationLapsedAt),
        isNull(taskAssignment.displacedAt),
        // A closed event is read-only history (docs/spec.md, Closing a Cycle):
        // nobody is asked to carry on in it, and nobody lapses there.
        notInClosedEvent(task.cycleId),
      ),
    );

  const result = { checked: candidates.length, reminded: 0, dueNotified: 0, lapsed: 0 };

  for (const c of candidates) {
    const months = effectiveConfirmationMonths(c.periodMonths, c.communityDefault);
    const due = confirmationDueAt(c.lastConfirmedAt, months);
    const key = and(
      eq(taskAssignment.taskId, c.taskId),
      eq(taskAssignment.memberId, c.memberId),
      isNull(taskAssignment.confirmationLapsedAt),
      isNull(taskAssignment.displacedAt),
    );

    if (now.getTime() >= due.getTime()) {
      if (!c.dueNotifiedAt) {
        const [claimed] = await db
          .update(taskAssignment)
          .set({ confirmationDueNotifiedAt: now, ...(c.remindedAt ? {} : { confirmationRemindedAt: now }) })
          .where(and(key, isNull(taskAssignment.confirmationDueNotifiedAt)))
          .returning({ memberId: taskAssignment.memberId });
        if (claimed) {
          await notifyHolder(c, due, true);
          result.dueNotified++;
        }
      } else if (now.getTime() >= Math.max(due.getTime(), c.dueNotifiedAt.getTime()) + CONFIRMATION_GRACE_MS) {
        if (await lapseHolder(c.taskId, c.memberId, now)) result.lapsed++;
      }
    } else if (!c.remindedAt && now.getTime() >= addMonths(due, -CONFIRMATION_REMINDER_MONTHS).getTime()) {
      const [claimed] = await db
        .update(taskAssignment)
        .set({ confirmationRemindedAt: now })
        .where(and(key, isNull(taskAssignment.confirmationRemindedAt)))
        .returning({ memberId: taskAssignment.memberId });
      if (claimed) {
        await notifyHolder(c, due, false);
        result.reminded++;
      }
    }
  }
  return result;
}

async function notifyHolder(
  { memberId, taskId, taskTitle, communityId }: { memberId: string; taskId: string; taskTitle: string; communityId: string },
  due: Date,
  isDue: boolean,
) {
  const taskUrl = `${publicAppUrl()}/tasks/${taskId}`;
  await notify({
    category: "task_confirmation",
    recipientIds: [memberId],
    push: {
      ...(await pushOfKind(communityId, isDue ? "task_confirmation_due" : "task_confirmation_upcoming", {
        task: taskTitle,
        due_date: dueLabel(due),
      })),
      url: `/tasks/${taskId}`,
      tag: `task-confirmation:${taskId}`,
    },
    email: ({ address, memberId }) =>
      sendTaskConfirmationEmail(address, { memberId, taskTitle, dueLabel: dueLabel(due), due: isDue, taskUrl }),
  });
}

// The miss. Decided again from a fresh, locked read (the task row FOR UPDATE, so
// a claim or a confirmation landing at the same moment either goes first or
// waits): not if the holder confirmed since the job looked, or already went
// outgoing.
async function lapseHolder(taskId: string, memberId: string, now: Date): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [t] = await tx.select({ communityId: task.communityId }).from(task).where(eq(task.id, taskId));
    if (!t) return false;
    const current = await loadTaskForUpdate(tx, taskId, t.communityId);
    if (!current.confirmationRequired) return false;

    const [fresh] = await tx
      .select()
      .from(taskAssignment)
      .where(
        and(
          eq(taskAssignment.taskId, taskId),
          eq(taskAssignment.memberId, memberId),
          eq(taskAssignment.isShadow, false),
          isNull(taskAssignment.confirmationLapsedAt),
          isNull(taskAssignment.displacedAt),
        ),
      );
    if (!fresh || !fresh.confirmationDueNotifiedAt) return false;
    const [{ defaultMonths }] = await tx
      .select({ defaultMonths: community.defaultConfirmationPeriodMonths })
      .from(community)
      .where(eq(community.id, t.communityId));
    const due = confirmationDueAt(
      fresh.lastConfirmedAt,
      effectiveConfirmationMonths(current.confirmationPeriodMonths, defaultMonths),
    );
    if (now.getTime() < Math.max(due.getTime(), fresh.confirmationDueNotifiedAt.getTime()) + CONFIRMATION_GRACE_MS) {
      return false;
    }

    await tx
      .update(taskAssignment)
      .set({ isOutgoing: true, confirmationLapsedAt: now })
      .where(and(eq(taskAssignment.taskId, taskId), eq(taskAssignment.memberId, memberId)));

    // Their authority has ended: close the holding episode the claim opened.
    await logPermissionRelease(tx, taskId, memberId);

    // An endorsed task takes candidates only inside a browse window, so give a
    // lapsed one a fresh window if it has none running.
    if (
      current.openness === "community_endorsed" &&
      (!current.browsePeriodEnd || current.browsePeriodEnd.getTime() <= now.getTime())
    ) {
      await tx
        .update(task)
        .set({ browsePeriodEnd: new Date(now.getTime() + LAPSE_BROWSE_WINDOW_DAYS * 24 * 60 * 60 * 1000) })
        .where(eq(task.id, taskId));
    }
    return true;
  });
}

// Whether the task needs a notice shown to curators and coordinators: any
// holder in the reminder window, overdue or lapsed.
export function needsConfirmationAttention(state: TaskConfirmationState | null): boolean {
  return Boolean(state && state.required && state.holders.some((h) => h.status !== "ok"));
}
