// How long Orchard keeps things (docs/plans/data-privacy-plan.md §6). One table,
// read by the nightly sweep that deletes (./sweep.ts) and by the privacy notice
// that promises it (src/lib/privacy/template.ts), so the two can't disagree.
// Pure: no database here. The periods are the same for every community.

export type Period = { months: number } | { days: number };

export const PERIODS = {
  /** From the day they were declined, or withdrew. */
  applicant: { months: 6 },
  /** From the day an invitation was revoked, used up or ran out without becoming a member. */
  invitation: { months: 6 },
  /** From the day it was sent. */
  inquiry: { months: 12 },
  /** From the last time they tried, or from when an administrator dealt with it. */
  unmatchedSignIn: { days: 30 },
  /** Login links, one-click links and sessions: from when they stop working. */
  expiredAccess: { days: 7 },
  engagement: { months: 12 },
  emergencyAccess: { months: 24 },
  viewAs: { months: 24 },
  /** The text goes; who sent it, to whom and when stays. */
  messageText: { months: 12 },
  emailDelivery: { days: 30 },
  agentCalls: { days: 90 },
} as const satisfies Record<string, Period>;

export type PeriodKey = keyof typeof PERIODS;

/** "6 months", "30 days". */
export function periodText(key: PeriodKey): string {
  const p: Period = PERIODS[key];
  return "months" in p ? `${p.months} months` : `${p.days} days`;
}

/** Anything whose clock started before this has been kept long enough. */
export function cutoff(key: PeriodKey, now: Date): Date {
  const p: Period = PERIODS[key];
  const at = new Date(now);
  if ("days" in p) {
    at.setUTCDate(at.getUTCDate() - p.days);
    return at;
  }
  const day = at.getUTCDate();
  at.setUTCMonth(at.getUTCMonth() - p.months);
  // 31 August less 6 months is the last day of February, not 3 March.
  if (at.getUTCDate() !== day) at.setUTCDate(0);
  return at;
}
