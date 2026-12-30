import type { profileQuestion as profileQuestionTable } from "@/db/schema";
import {
  INDICATOR_FAMILY_LABELS,
  canPublishAsIndicator,
  indicatorBlocker,
  indicatorFamilyFor,
} from "@/lib/profile-questions/indicators";

/** The "publish this as a community indicator" control, disabled with the
 *  rule that blocks it attached.
 *
 *  Two things are being protected: a member's expectation that a fact
 *  about them is private unless the community said otherwise, and the
 *  aggregate's ability to render whatever it ends up pointed at. A
 *  checkbox that refuses to tick and says why teaches the rule; one that
 *  just isn't there leaves someone wondering where the option went.
 */
export function IndicatorToggle({ question }: { question: typeof profileQuestionTable.$inferSelect }) {
  const canPublish = canPublishAsIndicator(question);
  const blocker = indicatorBlocker(question);
  const family = canPublish ? indicatorFamilyFor(question.responseType) : null;
  return (
    <div className="flex flex-col gap-1">
      <label
        className={`flex items-center gap-2 text-[length:var(--text-body)] ${canPublish ? "text-[var(--text)]" : "text-[var(--text-muted)]"}`}
      >
        <input
          type="checkbox"
          name="publishedAsIndicator"
          defaultChecked={question.publishedAsIndicator}
          disabled={!canPublish}
        />{" "}
        show the answers on the community page
      </label>
      {canPublish && family ? (
        <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
          Shown as {INDICATOR_FAMILY_LABELS[family].toLowerCase()} &mdash; the form follows from the
          answer type, so it can&rsquo;t end up describing the answers wrongly.
        </p>
      ) : (
        blocker && (
          <p className="max-w-[560px] text-[length:var(--text-meta)] text-[var(--text-muted)]">
            Not available here, because {blocker.reason}. {blocker.remedy}
          </p>
        )
      )}
    </div>
  );
}

/** Emergency access, on a question that already exists.
 *
 *  The counterpart to `sensitive`, and the reason it isn't simply another
 *  fixed attribute: emergency access *overrides* a restriction, and the
 *  restriction is now chosen once and for all. Turning it on later is a
 *  widening — a standing promise that whoever activates emergency mode on
 *  this member's page can read this fact — so it is a decision an Admin
 *  makes deliberately about questions they already know exist, and they can
 *  take it back without disclosing anything.
 */
export function EmergencyToggle({ question }: { question: typeof profileQuestionTable.$inferSelect }) {
  // Only blocks turning it ON. A question somehow already marked without
  // being restricted must still be tickable-off, or the state would be
  // unescapable except by deleting the question.
  const blocked =
    (question.emergencyAccess && question.publishedAsIndicator) ||
    (!question.sensitive && !question.emergencyAccess);
  return (
    <div className="flex flex-col gap-1">
      <label
        className={`flex items-center gap-2 text-[length:var(--text-body)] ${blocked ? "text-[var(--text-muted)]" : "text-[var(--text)]"}`}
      >
        <input
          type="checkbox"
          name="emergencyAccess"
          defaultChecked={question.emergencyAccess}
          disabled={blocked}
        />
        readable through Emergency access
        <span className="text-[var(--text-muted)]">
          &mdash; whoever turns on emergency mode, and they&rsquo;re notified
        </span>
      </label>
      {question.emergencyAccess && question.publishedAsIndicator ? (
        <p className="max-w-[560px] text-[length:var(--text-meta)] text-[var(--text-muted)]">
          Not available while this question is published on the community page. An indicator is
          already readable by the whole community, so there&rsquo;s nothing for an emergency override
          to reach — and this isn&rsquo;t the kind of question anyone needs in an emergency.
          Unpublish it first, or leave this off.
        </p>
      ) : !question.sensitive && !question.emergencyAccess ? (
        <p className="max-w-[560px] text-[length:var(--text-meta)] text-[var(--text-muted)]">
          Not available on a public question. Emergency access overrides a restriction, so it needs
          one to override — and on a question everyone can already read there&rsquo;s nothing to
          reveal, which would put a read of public data in the log as though it had been protected.
        </p>
      ) : !question.emergencyAccess ? (
        <p className="max-w-[560px] text-[length:var(--text-meta)] text-[var(--text-muted)]">
          Turning this on for a question people have already answered asks each of them. They
          answered a question whose answers couldn&rsquo;t be pulled out in a crisis, and the reach
          is now being handed to whoever activates Emergency access on their page — so they get asked
          on their profile, and it stays off for them until they say yes. Turning it<em> off</em>{" "}
          asks nobody, because it discloses nothing.
        </p>
      ) : null}
    </div>
  );
}
