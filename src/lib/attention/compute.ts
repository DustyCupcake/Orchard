export type AttentionLevel = "ok" | "soft" | "hard" | "escalated";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function daysBetween(earlier: Date, later: Date): number {
  return Math.floor((later.getTime() - earlier.getTime()) / MS_PER_DAY);
}

/**
 * Why a task is flagged, stored beside the level so every surface can say it
 * (docs/plans/task-flagging-plan.md F2). Only meaningful while the level is
 * "soft" or "hard": lifecycle transitions reset the level alone.
 */
export type AttentionReason =
  /** The task's own date is over: its deadline, else its phase's end, else its event's. */
  | { kind: "date_passed"; source: "deadline" | "phase" | "event"; label: string; date: string }
  /** Parked, and the check-in date the holder set is past. */
  | { kind: "parked" }
  /** Nobody holds it, and it has been available since `since` (an ISO instant). */
  | { kind: "unclaimed"; since: string }
  /** Nobody holds it, and its phase is about to start or has started. */
  | { kind: "phase_near"; label: string; date: string };

export type TaskDueDate = {
  source: "deadline" | "phase" | "event";
  label: string;
  /** YYYY-MM-DD. */
  date: string;
  /** The instant that day ends on the event's clock: the task is overdue from here, not before. */
  overAt: Date;
};

export type TaskPhaseStart = { label: string; date: string; startsAt: Date };

export type TaskAttentionInput = {
  status: "unclaimed" | "claimed" | "waiting" | "done";
  critical: boolean;
  statusChangedAt: Date;
  /** When its browse period closes: before that nobody can claim it. */
  browsePeriodEnd: Date | null;
  nextCheckinAt: Date | null;
  /** false if any dependency isn't done yet. */
  unblocked: boolean;
  due: TaskDueDate | null;
  phaseStart: TaskPhaseStart | null;
};

export type AttentionThresholds = {
  softDays: number;
  hardDays: number;
};

export type Attention = { level: AttentionLevel; reason: AttentionReason | null };

const OK: Attention = { level: "ok", reason: null };

// A held task is flagged for a reason, never for its age
// (docs/plans/task-flagging-plan.md F1): with no date behind it, it stays quiet
// for good. A task nobody holds is the opposite case, since somebody does have
// to act on it, so age still counts there.
//
// A task blocked on an unfinished dependency isn't neglected, it's waiting on
// something else, so it's held at "ok" until it unblocks.
//
// "escalated" is never produced here: it is a coordinator's own act, and the job
// leaves an escalated task alone.
export function computeAttention(
  input: TaskAttentionInput,
  thresholds: AttentionThresholds,
  now: Date = new Date(),
): Attention {
  if (input.status === "done") return OK;
  // Parking is one of the answers to a passed date, so while a task is parked
  // the date its holder chose is the only one that counts.
  if (input.status === "waiting") return waitingAttention(input.nextCheckinAt, thresholds, now);
  if (!input.unblocked) return OK;
  return input.status === "claimed"
    ? heldAttention(input, thresholds, now)
    : unclaimedAttention(input, thresholds, now);
}

function datePassed(due: TaskDueDate): AttentionReason {
  return { kind: "date_passed", source: due.source, label: due.label, date: due.date };
}

// Soft first, which only the holders see (visibleAttention below), then hard
// once softDays more have gone by. That grace runs from the later of the date
// and the last status change, so somebody who picks up a task whose date is
// long gone isn't shown up in front of everyone within minutes.
function heldAttention(input: TaskAttentionInput, thresholds: AttentionThresholds, now: Date): Attention {
  const { due } = input;
  if (!due || now < due.overAt) return OK;
  const since = input.statusChangedAt > due.overAt ? input.statusChangedAt : due.overAt;
  const hard = input.critical || daysBetween(since, now) >= thresholds.softDays;
  return { level: hard ? "hard" : "soft", reason: datePassed(due) };
}

function unclaimedAttention(input: TaskAttentionInput, thresholds: AttentionThresholds, now: Date): Attention {
  const { due, phaseStart, critical } = input;
  if (due && now >= due.overAt) return { level: "hard", reason: datePassed(due) };

  // From when it last became available, not from when it was made: a task handed
  // back after a month hasn't been waiting for somebody for a month.
  const since =
    input.browsePeriodEnd && input.browsePeriodEnd > input.statusChangedAt
      ? input.browsePeriodEnd
      : input.statusChangedAt;
  const availableDays = daysBetween(since, now);

  if (phaseStart) {
    // Its phase says when it matters. Far off, an old task is just early.
    const msUntil = phaseStart.startsAt.getTime() - now.getTime();
    if (availableDays < thresholds.softDays || msUntil > thresholds.hardDays * MS_PER_DAY) return OK;
    const hard = critical || msUntil <= thresholds.softDays * MS_PER_DAY;
    return {
      level: hard ? "hard" : "soft",
      reason: { kind: "phase_near", label: phaseStart.label, date: phaseStart.date },
    };
  }

  const reason: AttentionReason = { kind: "unclaimed", since: since.toISOString() };
  if (availableDays >= thresholds.hardDays) return { level: "hard", reason };
  // A critical task skips the soft stage and goes straight to hard.
  if (!critical && availableDays >= thresholds.softDays) return { level: "soft", reason };
  return OK;
}

// "Ignoring the nudge past a grace period re-flags the task" — reuses
// softDays as that grace period rather than adding a third near-
// identical community-configurable column.
function waitingAttention(nextCheckinAt: Date | null, thresholds: AttentionThresholds, now: Date): Attention {
  if (!nextCheckinAt || nextCheckinAt >= now) return OK;
  return {
    level: daysBetween(nextCheckinAt, now) > thresholds.softDays ? "hard" : "soft",
    reason: { kind: "parked" },
  };
}

/**
 * Is this flag still between the task and the people holding it? The first step
 * of a held task's flag is theirs alone (F3); everyone else, coordination
 * included, sees it once it turns hard. An unclaimed task's soft flag has no
 * holder to be private to.
 */
export function isPrivateToHolders(t: { status: string; attentionLevel: string }): boolean {
  return t.attentionLevel === "soft" && (t.status === "claimed" || t.status === "waiting");
}

/** The task as somebody may see it: a flag private to its holders reads as no flag to anyone else. */
export function visibleAttention<
  T extends { status: string; attentionLevel: AttentionLevel; attentionReason: AttentionReason | null },
>(t: T, viewerHolds: boolean): T {
  return viewerHolds || !isPrivateToHolders(t) ? t : { ...t, attentionLevel: "ok", attentionReason: null };
}

/**
 * The flag's reason as a sentence. `day` writes a date the way the page around it
 * does. Null when there is no computed flag, or none has been given a reason yet.
 */
export function attentionReasonText(
  t: { attentionLevel: string; attentionReason: AttentionReason | null },
  day: (date: string) => string,
  now: Date = new Date(),
): string | null {
  const reason = t.attentionReason;
  if (!reason || (t.attentionLevel !== "soft" && t.attentionLevel !== "hard")) return null;
  switch (reason.kind) {
    case "date_passed":
      if (reason.source === "deadline") return `${reason.label} was due ${day(reason.date)}`;
      return `Its ${reason.source}, ${reason.label}, ended ${day(reason.date)}`;
    case "parked":
      return "Parked, and its check-in date has passed";
    case "unclaimed":
      return `Nobody has taken it in ${daysBetween(new Date(reason.since), now)} days`;
    case "phase_near":
      return `Nobody has it, and its phase, ${reason.label}, ${
        reason.date <= now.toISOString().slice(0, 10) ? "started" : "starts"
      } ${day(reason.date)}`;
  }
}
