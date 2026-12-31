import type { Instrumentation } from "next";

// Next.js calls register() once when the server starts (both `next dev`
// and the standalone production server) — the supported place to kick
// off a long-lived background process like a cron scheduler. See
// https://nextjs.org/docs/app/building-your-application/optimizing/instrumentation
export async function register() {
  // Only the real Node.js server process should run this — Next also
  // loads instrumentation.ts for the edge runtime, where there's no
  // Postgres connection and node-cron wouldn't run persistently anyway.
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }

  const { registerJob } = await import("@/lib/scheduler");
  const { recomputeAttentionLevels } = await import("@/lib/attention");
  const { resolveBrowsePeriods, resolveObjectionRounds, runGrantPauseJob } = await import("@/lib/tasks");
  const { resolveInputRounds, remindInputRoundClosing } = await import("@/lib/input-rounds");
  const { closeDueChecks } = await import("@/lib/recruitment");
  const { runAccompaniments } = await import("@/lib/accompaniment");
  const { resolveTaskNominationDeadlines, remindPendingNominations, runConfirmationJob } = await import("@/lib/tasks");
  const { remindUpcomingShifts } = await import("@/lib/shifts/reminders");
  const { logCallSummaryUnreadEngagementEvents } = await import("@/lib/engagement");
  const { purgeOldMcpCalls } = await import("@/lib/agents/call-log");
  const { sweepStoredFiles } = await import("@/lib/storage");
  const { purgeOldDeliveries, retryOwedEmails } = await import("@/lib/email/delivery");

  // "polled every few minutes" — see CONTRIBUTING.md's "Architecture" section.
  registerJob("attention-level", "*/5 * * * *", recomputeAttentionLevels);
  // Fails any candidacy that never cleared its endorsement threshold
  // before its task's browse window closed — see endorsements.ts.
  registerJob("browse-period-resolution", "*/5 * * * *", resolveBrowsePeriods);
  // Closes the one-off endorsement rounds that concerns about a holder opened,
  // once their window has run out — see src/lib/tasks/objections.ts.
  registerJob("objection-round-close", "*/5 * * * *", () => resolveObjectionRounds());
  // Reminds the handlers of a conduct concern before a grant pause reaches the
  // community's maximum, and lifts it when it does — see the same file.
  registerJob("grant-pause-expiry", "*/5 * * * *", () => runGrantPauseJob());
  // Cuts a new Input round whenever a Community's cadence clock comes
  // due — see src/lib/input-rounds/scheduler.ts.
  registerJob("input-round-cutoff", "*/5 * * * *", resolveInputRounds);
  // A day before that cutoff replaces the current round, a nudge for anyone who
  // hasn't answered any of it and has asked to be nudged.
  registerJob("input-round-closing-reminder", "*/5 * * * *", remindInputRoundClosing);
  // The one community check (docs/plans/admission-flow.md §5): looks at every open
  // window and does what its record says is due — passes one whose deadline went
  // by with no concern, and finishes any outcome whose last step failed. A concern
  // is never dropped by a clock: a standing one holds its window and stays a duty
  // item for the mediation body. See src/lib/recruitment/check-outcome.ts.
  registerJob("community-check", "*/5 * * * *", closeDueChecks);
  // Ends an accompaniment that has run out or whose task was finished, and tells a new
  // member who has taken on accompanying them — see src/lib/accompaniment.ts.
  registerJob("accompaniment", "*/5 * * * *", () => runAccompaniments());
  // Auto-releases a nominated-but-unconfirmed task assignment once its
  // response deadline passes with no reply — see
  // src/lib/tasks/nominations.ts.
  registerJob("task-nomination-deadline", "*/5 * * * *", resolveTaskNominationDeadlines);
  // The halfway reminder for a nomination nobody has answered, and the
  // "your shift starts within the hour" notification — both one-shot per row
  // (a marker column), both through notify() so a member's own choices apply.
  registerJob("task-nomination-reminder", "*/5 * * * *", remindPendingNominations);
  // Holders of a task that asks them to confirm they are still doing it: the
  // reminder a month before, the notice on the day, and the lapse after a missed
  // one (the holder goes outgoing and loses what the task grants) — see
  // src/lib/tasks/confirmation.ts. Hourly would do; it shares the five-minute tick.
  registerJob("task-confirmation", "*/5 * * * *", () => runConfirmationJob());
  registerJob("shift-reminder", "*/5 * * * *", remindUpcomingShifts);
  // Logs an engagement event for anyone who hasn't read a published,
  // require_read CallSummary once its read window passes — see
  // src/lib/engagement.ts.
  registerJob("call-summary-engagement", "*/5 * * * *", logCallSummaryUnreadEngagementEvents);
  // Emails that didn't go are tried again, a few times over about nine hours, and
  // their record is deleted after 30 days — see src/lib/email/delivery.ts.
  registerJob("email-retry", "*/5 * * * *", () => retryOwedEmails());
  registerJob("email-delivery-retention", "37 3 * * *", () => purgeOldDeliveries());
  // Connected agents keep each member's call log for 90 days
  // (docs/plans/mcp-interface-plan.md §7), so this runs once a day.
  registerJob("mcp-call-log-retention", "17 3 * * *", () => purgeOldMcpCalls());
  // Deletes stored files nothing has used for their purpose's retention
  // period, and leftovers a crash could leave in the uploads folder — see
  // src/lib/storage/index.ts. Once a day, at a quiet hour.
  registerJob("stored-file-cleanup", "17 4 * * *", () => sweepStoredFiles());
}

// Next calls this for every error a request throws: a page, a route handler or
// a server action. Next has already logged it.
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }
  const { alertOperator } = await import("@/lib/error-alerts");
  // The route's pattern, not request.path: see alertOperator.
  // Not awaited: Next holds the failing response until this returns, and mail
  // can take many seconds to give up. alertOperator never rejects.
  void alertOperator(`${request.method} ${context.routePath} (${context.routeType})`, err);
};
