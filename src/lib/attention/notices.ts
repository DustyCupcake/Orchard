import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { db } from "@/db";
import { dutyLook, taskAssignment } from "@/db/schema";
import { formatExactDate } from "../dates";
import { holdsGrants } from "../grant-pause";
import { sendDutyWaitingEmail, sendHeldTaskFlaggedEmail } from "../mailer";
import { notify } from "../notifications/dispatch";
import { attentionReasonText, waitingCountText, type AttentionLevel, type AttentionReason, type Duty } from "./compute";
import type { TaskDuty } from "./duties";
import { dutyHref } from "./duty-links";

// Telling the people who hold a task (docs/plans/task-flagging-plan.md §3, slice
// C). At most twice for the same thing: when something starts waiting, and when
// that, or a date gone by, first flags the task, which is the step only they can
// see. Never once per item, and nothing when the flag turns public.

type HeldTask = { id: string; communityId: string; cycleId: string | null; title: string; status: string };

// The duties whose first item is announced. Requests to join and new
// applications have notifications of their own already, and a shift that has just
// ended is usually marked by the people who were on it.
const ANNOUNCED: ReadonlySet<Duty> = new Set<Duty>([
  "programme_proposals",
  "budget_proposals",
  "kitchen_ideas",
  "placement_changes",
  "budget_entries",
]);

/**
 * One notice when a list goes from nothing waiting to something, then silence
 * until somebody has dealt with it (or looked, where that is enough). A holder
 * who joins the task later is told on their own account.
 */
export async function announceWaitingDuties(
  tasks: HeldTask[],
  dutiesByTask: ReadonlyMap<string, TaskDuty[]>,
  countedFrom: (communityId: string) => Date,
): Promise<void> {
  const held = tasks.filter((t) => t.status === "claimed" || t.status === "waiting");
  if (held.length === 0) return;
  const heldIds = held.map((t) => t.id);
  const [told, holders] = await Promise.all([
    db
      .select()
      .from(dutyLook)
      .where(and(inArray(dutyLook.taskId, heldIds), isNotNull(dutyLook.toldAt))),
    db
      .select({
        taskId: taskAssignment.taskId,
        memberId: taskAssignment.memberId,
        claimedAt: taskAssignment.claimedAt,
      })
      .from(taskAssignment)
      .where(and(inArray(taskAssignment.taskId, heldIds), holdsGrants)),
  ]);
  const toldAt = new Map(told.map((r) => [`${r.taskId}:${r.duty}`, r.toldAt!]));

  // Dealt with, so the next thing to arrive is news again.
  for (const r of told) {
    const stillWaiting = dutiesByTask.get(r.taskId)?.some((d) => d.duty === r.duty && d.ignored);
    if (stillWaiting) continue;
    await db
      .update(dutyLook)
      .set({ toldAt: null })
      .where(and(eq(dutyLook.taskId, r.taskId), eq(dutyLook.duty, r.duty), eq(dutyLook.toldAt, r.toldAt!)));
  }

  // Somebody on two tasks that share a list hears about the list once.
  const heard = new Set<string>();
  for (const t of held) {
    const from = countedFrom(t.communityId);
    for (const { duty, ignored, waiting } of dutiesByTask.get(t.id) ?? []) {
      if (!ignored || !ANNOUNCED.has(duty)) continue;
      const last = toldAt.get(`${t.id}:${duty}`);
      const recipients = holders
        .filter((h) => h.taskId === t.id && (!last || h.claimedAt > last))
        // What was there before the upgrade is news only to someone who came after
        // it, and what they sent in themselves is news to nobody.
        .filter((h) => waiting.some((w) => w.by !== h.memberId && (w.since >= from || h.claimedAt >= from)))
        .map((h) => h.memberId);
      if (recipients.length === 0) continue;

      // Marked before sending, so two overlapping runs can't both send.
      const now = new Date();
      const [claimed] = await db
        .insert(dutyLook)
        .values({ taskId: t.id, duty, toldAt: now })
        .onConflictDoUpdate({
          target: [dutyLook.taskId, dutyLook.duty],
          set: { toldAt: now },
          setWhere: last ? eq(dutyLook.toldAt, last) : isNull(dutyLook.toldAt),
        })
        .returning({ taskId: dutyLook.taskId });
      if (!claimed) continue;

      const list = `${duty}:${t.communityId}:${t.cycleId ?? ""}`;
      const unheard = recipients.filter((id) => !heard.has(`${id}:${list}`));
      for (const id of unheard) heard.add(`${id}:${list}`);

      const what = waitingCountText(duty, ignored.count);
      const url = dutyHref(duty, t);
      await notify({
        category: "held_task_waiting",
        recipientIds: unheard,
        push: {
          title: "Something is waiting on a task you hold",
          body: `${t.title}: ${what}`,
          url,
          tag: `duty:${t.id}:${duty}`,
        },
        email: ({ address, memberId }) =>
          sendDutyWaitingEmail(address, { memberId, taskTitle: t.title, waiting: what, listUrl: url }),
      });
    }
  }
}

/** The holders' own step: the task they hold has just been flagged, and this is why. */
export async function notifyHoldersOfFlag(
  t: { id: string; title: string },
  flag: { level: AttentionLevel; reason: AttentionReason },
): Promise<void> {
  const why = attentionReasonText({ attentionLevel: flag.level, attentionReason: flag.reason }, formatExactDate);
  if (!why) return;
  // A duty is for whoever can act on it. A date is for everyone on the task.
  const isDuty = flag.reason.kind === "duty_ignored" || flag.reason.kind === "duty_undecided";
  const holders = await db
    .select({ memberId: taskAssignment.memberId })
    .from(taskAssignment)
    .where(and(eq(taskAssignment.taskId, t.id), isDuty ? holdsGrants : eq(taskAssignment.isShadow, false)));
  const url = `/tasks/${t.id}`;
  await notify({
    category: "held_task_waiting",
    recipientIds: holders.map((h) => h.memberId),
    push: {
      title: "A task you hold needs attention",
      body: `${t.title}: ${why}`,
      url,
      tag: `held-flag:${t.id}`,
    },
    email: ({ address, memberId }) =>
      sendHeldTaskFlaggedEmail(address, { memberId, taskTitle: t.title, reason: why, taskUrl: url }),
  });
}
