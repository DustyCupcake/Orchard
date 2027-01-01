import { STATUS_TONE, type Tone } from "@/components/ui/kit";

// Status maps more than one page shows. A status only one page shows keeps its
// map on that page; either way it names a meaning from STATUS_TONE.

export const ASSEMBLY_PHASE_TONE: Record<string, Tone> = {
  agenda: STATUS_TONE.closed,
  notice: STATUS_TONE.closed,
  voting: STATUS_TONE.waiting,
  closed: STATUS_TONE.closed,
};

export const LEDGER_ENTRY_TONE = {
  pending: STATUS_TONE.waiting,
  confirmed: STATUS_TONE.settled,
  rejected: STATUS_TONE.rejected,
} as const;

export const ENGAGEMENT_TONE: Record<string, Tone> = {
  noted: STATUS_TONE.closed,
  soft_flag: STATUS_TONE.waiting,
  pattern: STATUS_TONE.rejected,
};

/** Why each one was noted, said to the member it is about. */
export const ENGAGEMENT_REASON = {
  task_nomination_expired: "You were asked to take on a task, and the time to answer passed.",
  nudge_ignored: "A task you hold went quiet, and a reminder about it got no answer.",
  call_summary_unread_past_window: "A call summary you were asked to read stayed unread.",
} as const;

export const ENGAGEMENT_LABEL: Record<string, string> = {
  noted: "noted",
  soft_flag: "soft flag",
  pattern: "pattern — worth a conversation",
};
