import Link from "next/link";
import { redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { getViewingContext } from "@/lib/view-as";
import { listOnceEverAnswers, listOutstandingQuestions } from "@/lib/profile-questions";
import { listAudienceConsentsForAnswers, listAudiencesForQuestions } from "@/lib/sensitive-data";
import { listOwnMemberLanguages, MEMBER_LANGUAGE_LEVELS } from "@/lib/member-languages";
import { listMemberAxisValues, listTraitAxes } from "@/lib/trait-axes";
import { toFieldShape } from "@/lib/field-shape";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import Section from "@/components/ui/Section";
import FlashBanner from "@/components/ui/FlashBanner";
import EmptyState from "@/components/ui/EmptyState";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { BUTTON_GHOST, BUTTON_SECONDARY, CARD, INPUT } from "@/components/ui/kit";
import AxisScaleField from "@/components/AxisScaleField";
import ProfileQuestionForm from "@/components/ProfileQuestionForm";
import SelectField from "@/components/ui/SelectField";
import { addMemberLanguageAction, deleteMemberLanguageAction, submitProfileAnswerAction, updateMemberAxisAction } from "../actions";
import { LANGUAGE_LEVEL_LABELS, PROFILE_BACK } from "../labels";

export const dynamic = "force-dynamic";

// About you: the languages you speak, how you like to work, and the answers
// you've already given to your community's profile questions. Questions not
// yet answered are answered on /questions; this screen edits given answers.
export default async function ProfileTraitsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());
  const { error } = await searchParams;

  const [ownLanguages, traitAxes, ownAxisValues, onceEverAnswers, outstanding] = await Promise.all([
    listOwnMemberLanguages(viewing),
    listTraitAxes(viewing),
    listMemberAxisValues(viewing.id),
    listOnceEverAnswers(viewing),
    listOutstandingQuestions(viewing),
  ]);
  // Who may read each answered question, and which of those audiences this
  // member has already agreed to. Resolved here rather than inside the form
  // because a form can't enumerate its own audiences, and because both reads
  // are batched across the whole list instead of once per question.
  const [audiencesByQuestion, consentsByAnswer] = await Promise.all([
    listAudiencesForQuestions(
      viewing.communityId,
      onceEverAnswers.map(({ question }) => question.id),
    ),
    listAudienceConsentsForAnswers(onceEverAnswers.map(({ answer }) => answer.id)),
  ]);

  return (
    <Page width="content" header={<PageHeader title="About you" back={PROFILE_BACK} />}>
      <FlashBanner error={error} />

      <Section title="Languages" description="Any you speak, at whatever level — used for a task’s language Requirement.">
        {ownLanguages.length === 0 ? (
          <EmptyState>None added yet.</EmptyState>
        ) : (
          <ul className="flex flex-col gap-2">
            {ownLanguages.map((l) => (
              <li key={l.id} className={`flex items-center gap-2 ${CARD}`}>
                <span className="flex-1 text-[length:var(--text-body)] text-[var(--text)]">
                  {l.language} — {LANGUAGE_LEVEL_LABELS[l.level]}
                </span>
                <form action={deleteMemberLanguageAction}>
                  <input type="hidden" name="id" value={l.id} />
                  <SubmitButton className={BUTTON_GHOST} aria-label={`Remove ${l.language}`}>
                    Remove
                  </SubmitButton>
                </form>
              </li>
            ))}
          </ul>
        )}
        <form action={addMemberLanguageAction} className="mt-3 flex flex-wrap items-end gap-2">
          <label className="flex min-w-[160px] flex-1 flex-col gap-1">
            <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">Language</span>
            <input type="text" name="language" required className={INPUT} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">Level</span>
            <SelectField name="level" defaultValue="conversational" className={INPUT}>
              {MEMBER_LANGUAGE_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {LANGUAGE_LEVEL_LABELS[level]}
                </option>
              ))}
            </SelectField>
          </label>
          <SubmitButton className={BUTTON_SECONDARY}>Add</SubmitButton>
        </form>
      </Section>

      {traitAxes.length > 0 && (
        <Section
          title="How you like to work"
          description="Helps surface tasks that fit you — never shown to anyone else, never used to assign you anything."
        >
          <div className="flex flex-col gap-3">
            {traitAxes.map((axis) => (
              <form key={axis.id} action={updateMemberAxisAction} className={CARD}>
                <input type="hidden" name="axisId" value={axis.id} />
                <AxisScaleField axis={axis} name="value" defaultValue={ownAxisValues.get(axis.id) ?? null} />
                <SubmitButton className={`${BUTTON_SECONDARY} mt-2`}>Save</SubmitButton>
              </form>
            ))}
          </div>
        </Section>
      )}

      {/* A pointer, not a second copy of the forms: /questions is where
          outstanding questions are answered, grouped by scope. This screen
          edits answers already given, which /questions deliberately doesn't. */}
      {outstanding.length > 0 && (
        <div className={`mt-8 flex flex-wrap items-center gap-3 ${CARD}`}>
          <p className="flex-1 text-[length:var(--text-body)] text-[var(--text)]">
            {outstanding.length === 1 ? "You have 1 question still to answer." : `You have ${outstanding.length} questions still to answer.`}
          </p>
          <Link href="/questions" className={BUTTON_SECONDARY}>
            Answer {outstanding.length === 1 ? "it" : "them"}
          </Link>
        </div>
      )}

      {onceEverAnswers.length > 0 && (
        <Section title="Your answers" description="What you’ve told your community about yourself. Change any of them here.">
          <div className="flex flex-col gap-2">
            {onceEverAnswers.map(({ question, answer }) => (
              <div key={question.id} className={CARD}>
                <p className="text-[length:var(--text-body)] font-medium text-[var(--text)]">{question.label}</p>
                {question.helpText && <p className="mt-0.5 text-[length:var(--text-meta)] text-[var(--text-muted)]">{question.helpText}</p>}
                {/* A stored deferral or decline needs saying out loud here —
                    the form below is a blank "Save" box otherwise, which reads
                    as though nothing is on record. */}
                {answer.status === "deferred" && (
                  <p className="mt-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                    You said you didn&rsquo;t know yet. Save a value below if you&rsquo;ve since worked it out.
                  </p>
                )}
                {answer.status === "declined" && (
                  <p className="mt-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                    You chose not to answer this. Save a value below if you&rsquo;d like to change that.
                  </p>
                )}
                <ProfileQuestionForm
                  action={submitProfileAnswerAction}
                  questionId={question.id}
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
                          // A member editing an answer they already gave is
                          // shown the audiences they actually agreed to, not
                          // all of them: re-saving with everything re-ticked
                          // would quietly undo a decision they made last time.
                          defaultSharedRuleIds: [...(consentsByAnswer.get(answer.id) ?? [])],
                        }
                      : { kind: "public" }
                  }
                  defaultValue={answer.value}
                  defaultCapacityVisibility={answer.capacityVisibility}
                />
              </div>
            ))}
          </div>
        </Section>
      )}
    </Page>
  );
}
