export type AttentionLevel = "ok" | "soft" | "hard" | "escalated";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function daysBetween(earlier: Date, later: Date): number {
  return Math.floor((later.getTime() - earlier.getTime()) / MS_PER_DAY);
}

/**
 * What can be waiting for somebody because they hold a task
 * (docs/plans/task-flagging-plan.md §3). For the first four, looking is enough
 * until the task's date comes; for the rest a person is stuck until they are
 * answered, so looking changes nothing.
 *
 * Conflict reports and mediation are left out on purpose: the flag alone would
 * tell everyone that a report exists.
 */
export const LOOK_DUTIES = ["programme_proposals", "budget_proposals", "kitchen_ideas", "placement_changes"] as const;
export type LookDuty = (typeof LOOK_DUTIES)[number];
export const ANSWER_DUTIES = ["join_requests", "joining", "budget_entries", "shift_marks"] as const;
export type Duty = LookDuty | (typeof ANSWER_DUTIES)[number];

/** What is waiting on one task, of one kind. */
export type WaitingDuty = {
  duty: Duty;
  /** Not looked at, or not answered where looking isn't enough. */
  ignored: { count: number; oldest: Date } | null;
  /** Looked at, and still to be decided. */
  undecided: { count: number; oldest: Date } | null;
};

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
  | { kind: "phase_near"; label: string; date: string }
  /** Held, and things are waiting that nobody has looked at (or answered); `since` is the oldest's instant. */
  | { kind: "duty_ignored"; duty: Duty; count: number; since: string }
  /** Held, and things only of use before the event are still undecided when it starts. */
  | { kind: "duty_undecided"; duty: LookDuty; count: number; label: string; date: string };

export type TaskDueDate = {
  source: "deadline" | "phase" | "event";
  label: string;
  /** YYYY-MM-DD. */
  date: string;
  /** The instant that day ends on the event's clock: the task is overdue from here, not before. */
  overAt: Date;
};

/** The day a phase or an event starts. */
export type TaskStart = { label: string; date: string; startsAt: Date };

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
  phaseStart: TaskStart | null;
  /** The start of its event, when it has no nearer date of its own (F9). */
  eventStart: TaskStart | null;
  duties: WaitingDuty[];
  /** Nothing counts as having waited since before this. */
  dutiesCountedFrom: Date;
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
// something else, so it's held at "ok" until it unblocks. Its duties are the
// exception, blocked or parked: other people are waiting on those regardless.
//
// "escalated" is never produced here: it is a coordinator's own act, and the job
// leaves an escalated task alone.
export function computeAttention(
  input: TaskAttentionInput,
  thresholds: AttentionThresholds,
  now: Date = new Date(),
): Attention {
  if (input.status === "done") return OK;
  if (input.status === "unclaimed") return input.unblocked ? unclaimedAttention(input, thresholds, now) : OK;
  // Parking is one of the answers to a passed date, so while a task is parked
  // the date its holder chose is the only one that counts.
  if (input.status === "waiting") {
    return louder(
      waitingAttention(input.nextCheckinAt, thresholds, now),
      ignoredDutyAttention(input, thresholds, now),
    );
  }
  return louder(
    input.unblocked ? heldAttention(input, thresholds, now) : OK,
    louder(ignoredDutyAttention(input, thresholds, now), undecidedDutyAttention(input, thresholds, now)),
  );
}

const LOUDNESS: Record<AttentionLevel, number> = { ok: 0, soft: 1, hard: 2, escalated: 3 };

/** A task carries one flag: the louder one, or the first of two equals. */
function louder(first: Attention, second: Attention): Attention {
  return LOUDNESS[second.level] > LOUDNESS[first.level] ? second : first;
}

function latest(...dates: Date[]): Date {
  return new Date(Math.max(...dates.map((d) => d.getTime())));
}

const BEFORE_EVENT_DUTIES: ReadonlySet<Duty> = new Set<LookDuty>([
  "programme_proposals",
  "kitchen_ideas",
  "placement_changes",
]);

// The clock runs from the oldest item, but never from before the current
// holders took the task on: a backlog they inherited is a week old to them on
// the day they have had it for a week.
function ignoredDutyAttention(input: TaskAttentionInput, thresholds: AttentionThresholds, now: Date): Attention {
  let worst = OK;
  let worstDays = -1;
  for (const { duty, ignored } of input.duties) {
    if (!ignored) continue;
    const days = daysBetween(latest(ignored.oldest, input.statusChangedAt, input.dutiesCountedFrom), now);
    if (days < thresholds.softDays || days <= worstDays) continue;
    worstDays = days;
    worst = {
      level: input.critical || days >= thresholds.hardDays ? "hard" : "soft",
      reason: { kind: "duty_ignored", duty, count: ignored.count, since: ignored.oldest.toISOString() },
    };
  }
  return worst;
}

// Seen but undecided is quiet until the task's date (F4), and heldAttention
// covers that. The one date it can't is the event's end, which is too late to
// settle a programme or a menu, so for those it is the event's start (F9).
function undecidedDutyAttention(input: TaskAttentionInput, thresholds: AttentionThresholds, now: Date): Attention {
  const { eventStart } = input;
  if (!eventStart || now < eventStart.startsAt) return OK;
  for (const { duty, undecided } of input.duties) {
    if (!undecided || !BEFORE_EVENT_DUTIES.has(duty)) continue;
    const since = latest(eventStart.startsAt, undecided.oldest, input.statusChangedAt, input.dutiesCountedFrom);
    const hard = input.critical || daysBetween(since, now) >= thresholds.softDays;
    return {
      level: hard ? "hard" : "soft",
      reason: {
        kind: "duty_undecided",
        duty: duty as LookDuty,
        count: undecided.count,
        label: eventStart.label,
        date: eventStart.date,
      },
    };
  }
  return OK;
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

// What is waiting, for one and for several, and how it is being ignored. Anyone
// may read these once a flag is hard, so "joining" covers candidates and declined
// people in one phrase: "1 declined person not told" would point at somebody.
const DUTY_WORDS: Record<Duty, { one: string; many: string; ignored: string }> = {
  programme_proposals: { one: "programme proposal", many: "programme proposals", ignored: "not looked at" },
  budget_proposals: { one: "budget proposal", many: "budget proposals", ignored: "not looked at" },
  kitchen_ideas: { one: "kitchen suggestion", many: "kitchen suggestions", ignored: "not looked at" },
  placement_changes: { one: "layout change", many: "layout changes", ignored: "not looked at" },
  join_requests: { one: "request to join", many: "requests to join", ignored: "not answered" },
  joining: { one: "person joining", many: "people joining", ignored: "waiting on the community" },
  budget_entries: { one: "budget entry", many: "budget entries", ignored: "not confirmed" },
  shift_marks: { one: "past shift", many: "past shifts", ignored: "not marked" },
};

function dayCount(since: Date, now: Date): string {
  const days = daysBetween(since, now);
  return `${days} ${days === 1 ? "day" : "days"}`;
}

/** "3 programme proposals": what is waiting, on its own. */
export function waitingCountText(duty: Duty, count: number): string {
  return `${count} ${count === 1 ? DUTY_WORDS[duty].one : DUTY_WORDS[duty].many}`;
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
      return `Nobody has taken it in ${dayCount(new Date(reason.since), now)}`;
    case "phase_near":
      return `Nobody has it, and its phase, ${reason.label}, ${
        reason.date <= now.toISOString().slice(0, 10) ? "started" : "starts"
      } ${day(reason.date)}`;
    case "duty_ignored": {
      const age = dayCount(new Date(reason.since), now);
      return `${waitingCountText(reason.duty, reason.count)} ${DUTY_WORDS[reason.duty].ignored}, ${
        reason.count === 1 ? "for" : "the oldest for"
      } ${age}`;
    }
    case "duty_undecided":
      return `${waitingCountText(reason.duty, reason.count)} still undecided, and ${reason.label} started ${day(reason.date)}`;
  }
}
