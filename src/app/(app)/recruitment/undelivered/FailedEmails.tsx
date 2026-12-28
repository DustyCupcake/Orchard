import { BUTTON_GHOST, BUTTON_SECONDARY } from "@/components/ui/kit";
import { SubmitButton } from "@/components/ui/SubmitButton";
import type { FailedEmail } from "@/lib/email/failures";
import type { getViewerClock } from "@/lib/view-clock";
import { dealWithFailedEmailsAction, sendFailedEmailAgainAction } from "./actions";

/**
 * Emails that didn't arrive, for whoever hears of it (community-voice plan §4.4):
 * which ones, never what they said. Used here for people joining, and on the
 * member's own contact page for theirs.
 */
export default function FailedEmails({
  list,
  failed,
  clock,
  canAct,
  dealtWith,
}: {
  list: "mine" | "joining";
  failed: FailedEmail[];
  clock: Awaited<ReturnType<typeof getViewerClock>>;
  canAct: boolean;
  /** What the "no need to send it" button says. */
  dealtWith: string;
}) {
  return (
    <>
      <ul className="flex flex-col divide-y divide-[var(--border)]">
        {failed.map((f) => (
          <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="text-[length:var(--text-body)] text-[var(--text)]">
              “{f.label}”
              <span className="block text-[length:var(--text-meta)] text-[var(--text-muted)]">due {clock.date(f.since)}</span>
            </span>
            {canAct && (
              <form action={sendFailedEmailAgainAction}>
                <input type="hidden" name="list" value={list} />
                <input type="hidden" name="id" value={f.id} />
                <SubmitButton className={BUTTON_SECONDARY}>Send it again</SubmitButton>
              </form>
            )}
          </li>
        ))}
      </ul>
      {canAct && (
        <form action={dealWithFailedEmailsAction} className="mt-2">
          <input type="hidden" name="list" value={list} />
          {failed.map((f) => (
            <input key={f.id} type="hidden" name="id" value={f.id} />
          ))}
          <SubmitButton className={BUTTON_GHOST}>{dealtWith}</SubmitButton>
        </form>
      )}
    </>
  );
}
