import type { ReactNode } from "react";
import { Banner } from "./kit";

// What a page shows after a Server Action redirects back to it
// (docs/ui-guidelines.md §8). The contract is two query params:
//
//   ?error=<message>  — the action failed; the message is already human copy
//                       (every redirectWithError passes AppError/Zod text).
//   ?notice=<key>     — the action succeeded; the key maps to copy in
//                       NOTICE_COPY, so success wording lives in one table
//                       instead of a string per page.
//
// It is a live region: role="alert" for an error, role="status" for a
// notice, so a screen reader announces the outcome of what was just done.

export const NOTICE_COPY: Record<string, string> = {
  saved: "Saved.",
  created: "Created.",
  milestone_added: "Milestone added.",
  question_queued: "Question added. It goes out with the next Input round.",
  updated: "Changes saved.",
  deleted: "Deleted.",
  archived: "Archived.",
  unarchived: "Unarchived.",
  sent: "Sent.",
  message_sent: "Sent. It's at the top of the list below.",
  decline_sent: "Sent. They have been told, and it is off the to-do list.",
  decline_handled: "Marked as told. Nothing was sent, and it is off the to-do list.",
  done: "Done.",
  event_created: "Event created. Finish setting it up here.",
  event_settings_saved: "Event settings saved.",
  event_lanes_saved: "This event's lanes are saved.",
  waitlist_admitted: "Admitted. They have a place now.",
  phase_added: "Phase added.",
  phase_saved: "Phase saved.",
  event_closed: "Event closed.",
  calendar_invites_sent: "Invites sent.",
  response_saved: "Your response is saved.",
  alerts_on: "You're subscribed. New applications show below.",
  alerts_off: "Unsubscribed.",
  recommendation_saved: "Your recommendation was saved.",
  support_recorded: "Thank you. Your word is recorded.",
  support_asked: "Asked. Each person you named got their own email with the link.",
  interview_booked: "Booked. The person has been told the time.",
  interview_held: "Noted that the interview happened. Reports can be filed now.",
  report_filed: "Report filed. The conflict team can see it, except anyone you left out.",
  report_acknowledged: "You're the point of contact.",
  report_resolved: "Marked resolved.",
  report_deleted: "Report deleted.",
  report_escalated: "Escalated. The whole conflict team can see it, except anyone left out.",
  report_recused: "Done. They no longer see that report.",
  report_recused_self: "Done. You no longer see that report.",
  proposal_submitted: "Proposal submitted.",
  proposal_updated: "Proposal updated.",
  slot_confirmed: "Slot confirmed.",
  proposal_declined: "Proposal declined.",
  host_pinged: "Host pinged.",
  programme_published: "Programme published.",
  series_added: "Shifts added.",
  series_proposed: "Shifts added. The shift manager needs to confirm them before people can see them and sign up.",
  shift_signed_up: "You're signed up.",
  shift_withdrawn: "Withdrawn.",
  shifts_added: "Shifts added.",
  series_archived: "Series archived.",
  series_unarchived: "Series unarchived.",
  shift_completed: "Marked completed.",
  shift_no_show: "Marked no-show.",
  signups_opened: "Sign-ups opened for this event's roster. They can't be closed again.",
  series_confirmed: "Proposal confirmed. It's now on the roster.",
  series_moved: "Series moved.",
  series_saved: "Series saved.",
  series_deleted: "Series deleted.",
  shift_saved: "Shift saved.",
  shift_deleted: "Shift deleted.",
  link_revoked: "Invite revoked. The link no longer works.",
  inquiry_claimed: "Inquiry claimed.",
  inquiry_resolved: "Inquiry marked resolved.",
  invite_resent: "Invitation sent, with a new link.",
  invite_revoked: "Invitation revoked.",
  site_published: "Published. The site shows it once it is live.",
  site_published_live: "Published. The site shows it now.",
  site_live: "The site is on the internet now, at the community's own address.",
  site_offline: "The site is offline. The address shows the app's own front page again.",
  site_restored: "Copied into the draft. Publish it to make it what the site shows.",
  site_photo_removed: "The photo is removed from the draft, every version and the server.",
  voice_published: "Published. Emails now come from this name, and the app wears these colours.",
  voice_restored: "Copied into the draft. Publish it to put it into effect.",
  site_prefix_changed: "The extra pages have their new address, and old links are sent on to it. Give it up to half a minute to start working.",
  site_prefixes_cleared: "The old addresses no longer lead anywhere.",
  wording_published: "Published. The joining pages say this now.",
  wording_restored: "Copied into the draft. Publish it to put it on the pages.",
  wording_reset: "The pages are back to the standard wording.",
  privacy_published: "Published. Anyone can read the notice at /privacy.",
  privacy_kept: "Checked. The notice stays as it is.",
  privacy_restored: "Copied into the draft. Publish it to put it into effect.",
  privacy_section_replaced: "The draft of that section is Orchard's own text again.",
  email_resent: "Sent. It is off the list.",
  email_retrying: "It still didn't go. It will be tried again over the next hours, and comes back here if it never does.",
  email_not_needed: "It wasn't sent: what it was about is settled, or it can't be sent any more.",
  email_dealt_with: "Taken off the list. Nothing was sent.",
  email_published: "Published. The next one sent says this.",
  email_kept: "Kept. The community's own wording stays as it is.",
  email_restored: "Copied into the draft. Publish it to have emails say it.",
  email_reset: "That email is back to the standard wording.",
};

export function noticeText(key: string | undefined): string | null {
  if (!key) return null;
  return NOTICE_COPY[key] ?? null;
}

export default function FlashBanner({
  error,
  notice,
  children,
}: {
  error?: string | null;
  /** A NOTICE_COPY key. Unknown keys show nothing rather than echoing the URL. */
  notice?: string | null;
  /** Overrides the copy for `notice`, for a success worth naming ("Invite sent to Sam."). */
  children?: ReactNode;
}) {
  if (error) {
    return (
      <div role="alert" className="mb-6">
        <Banner tone="danger">{error}</Banner>
      </div>
    );
  }
  const text = children ?? noticeText(notice ?? undefined);
  if (!notice || !text) return null;
  return (
    <div role="status" className="mb-6">
      <Banner tone="success">{text}</Banner>
    </div>
  );
}
