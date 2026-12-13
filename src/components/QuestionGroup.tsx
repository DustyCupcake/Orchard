import { getViewerClock } from "@/lib/view-clock";
import { toFieldShape } from "@/lib/field-shape";
import type { listOutstandingQuestions } from "@/lib/profile-questions";
import type { Audience } from "@/lib/sensitive-data";
import ProfileQuestionForm from "@/components/ProfileQuestionForm";
import { CARD } from "@/components/ui/kit";

// One titled group of outstanding profile questions, each with its answer
// form. Shared by /questions and the getting-started walkthrough's questions
// step, which pass their own server action so each owns its revalidation.
export default async function QuestionGroup({
  title,
  blurb,
  items,
  audiencesByQuestion,
  consentsByAnswer,
  cycleId,
  action,
}: {
  action: (formData: FormData) => Promise<void>;
  title: string;
  blurb: string;
  items: Awaited<ReturnType<typeof listOutstandingQuestions>>;
  audiencesByQuestion: Map<string, Audience[]>;
  consentsByAnswer: Map<string, Set<string>>;
  // Stamped onto each form so a per-event answer lands against the event
  // this page is focused on rather than whatever the member last declared
  // on. Null for the once-ever group, which never carries an event.
  cycleId: string | null;
}) {
  const clock = await getViewerClock();
  if (items.length === 0) return null;
  return (
    <section className="mb-6">
      <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">{title}</h2>
      <p className="mb-3 mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">{blurb}</p>
      <div className="flex flex-col gap-2">
        {items.map(({ question, existingAnswer }) => (
          <div key={`${question.id}-${cycleId ?? "once"}`} className={CARD}>
            <p className="text-[length:var(--text-body)] font-medium text-[var(--text)]">
              {question.label}
              {question.required ? " *" : ""}
              {question.requiredBy && (
                <span className="ml-2 text-[length:var(--text-meta)] font-normal text-[var(--text-muted)]">
                  needed by {clock.date(question.requiredBy)}
                </span>
              )}
            </p>
            {question.helpText && (
              <p className="mt-0.5 text-[length:var(--text-meta)] text-[var(--text-muted)]">{question.helpText}</p>
            )}
            {existingAnswer?.status === "deferred" && (
              <p className="mt-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">You said you didn&rsquo;t know yet.</p>
            )}
            <ProfileQuestionForm
              action={action}
              questionId={question.id}
              cycleId={cycleId ?? undefined}
              shape={toFieldShape(question)}
              feedsCapacitySignal={question.feedsCapacitySignal}
              allowDeferral={question.allowDeferral}
              allowPreferNotToSay={question.allowPreferNotToSay}
              publishedAsIndicator={question.publishedAsIndicator}
              emergencyAccess={question.emergencyAccess}
              access={
                question.sensitive
                  ? {
                      kind: "restricted",
                      audiences: audiencesByQuestion.get(question.id) ?? [],
                      // Only a real answer has consents to restore; a
                      // deferral holds nothing, so its boxes start where
                      // the next real answer would.
                      defaultSharedRuleIds: existingAnswer
                        ? [...(consentsByAnswer.get(existingAnswer.id) ?? [])]
                        : undefined,
                    }
                  : { kind: "public" }
              }
            />
          </div>
        ))}
      </div>
    </section>
  );
}
