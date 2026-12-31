import Link from "next/link";
import { inArray } from "drizzle-orm";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { profileQuestion } from "@/db/schema";
import { loginUrl } from "@/lib/login-destination";
import { getViewingContext } from "@/lib/view-as";
import { getViewerClock } from "@/lib/view-clock";
import { listPendingAudienceConsents } from "@/lib/sensitive-data";
import { listMyConsentStatus } from "@/lib/consent";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import Section from "@/components/ui/Section";
import FlashBanner from "@/components/ui/FlashBanner";
import EmptyState from "@/components/ui/EmptyState";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { BUTTON_SECONDARY, CARD } from "@/components/ui/kit";
import { agreeToEmergencyRevealAction, extendAnswerConsentAction, grantConsentAction, withdrawConsentAction } from "../actions";
import { PROFILE_BACK } from "../labels";

export const dynamic = "force-dynamic";

// Privacy and consent: the consent purposes your community has defined, and
// any widening of who can read an answer you already gave, which waits here
// until you agree to it.
export default async function ProfilePrivacyPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());
  const { error } = await searchParams;

  const [clock, myConsentStatus, pendingAudienceConsents] = await Promise.all([
    getViewerClock(),
    listMyConsentStatus(viewing),
    listPendingAudienceConsents(viewing),
  ]);

  // The label of whatever question each purpose gates, so a grant says what
  // it is actually for rather than naming a purpose in the abstract.
  const gatedQuestionIds = [
    ...new Set(myConsentStatus.map((s) => s.purpose.gatesQuestionId).filter((id): id is string => Boolean(id))),
  ];
  const gatedQuestions = gatedQuestionIds.length
    ? await db
        .select({ id: profileQuestion.id, label: profileQuestion.label })
        .from(profileQuestion)
        .where(inArray(profileQuestion.id, gatedQuestionIds))
    : [];
  const questionLabelById = new Map(gatedQuestions.map((q) => [q.id, q.label]));

  return (
    <Page width="content" header={<PageHeader title="Privacy and consent" back={PROFILE_BACK} />}>
      <FlashBanner error={error} />

      {/* The one place a member is asked about an audience they were NOT
          already asked about: the Community has since added a group to a
          question these answers were already shared with, and nothing reaches
          them until each of them says so. One row per group rather than per
          question, so agreeing to the kitchen team doesn't also hand over to
          whoever was added last week. */}
      {pendingAudienceConsents.length > 0 && (
        <Section
          title="Extend who can see your answers"
          description="Since you answered, your Community has widened what it can read — a new group on a question, or a question marked so it can be pulled out in a crisis. Neither can reach your answer until you say so, and nothing changes if you leave these alone: whoever could read your answer before still can."
        >
          <div className="flex flex-col gap-2">
            {pendingAudienceConsents.map((pending) =>
              pending.kind === "emergency" ? (
                /* Emergency access is a *reach*, not an audience, so it gets
                   its own sentence: "who can read this" and "this can be
                   pulled out in a crisis" are different promises. */
                <form key={`e:${pending.answerId}`} action={agreeToEmergencyRevealAction} className={`${CARD} flex flex-wrap items-center gap-2`}>
                  <input type="hidden" name="answerId" value={pending.answerId} />
                  <span className="flex-1 text-[length:var(--text-body)] text-[var(--text)]">
                    {pending.questionLabel} &mdash; your Community has marked this one so it can be read by whoever activates Emergency
                    access on your page, and you weren&rsquo;t asked about that. It isn&rsquo;t readable that way until you say so.
                    Whoever does read it is recorded, and you&rsquo;re told it happened.
                  </span>
                  <SubmitButton className={BUTTON_SECONDARY}>Yes, allow that</SubmitButton>
                </form>
              ) : (
                <form
                  key={`r:${pending.answerId}:${pending.ruleId}`}
                  action={extendAnswerConsentAction}
                  className={`${CARD} flex flex-wrap items-center gap-2`}
                >
                  <input type="hidden" name="answerId" value={pending.answerId} />
                  <input type="hidden" name="ruleId" value={pending.ruleId} />
                  <span className="flex-1 text-[length:var(--text-body)] text-[var(--text)]">
                    {pending.questionLabel} &mdash; share with {pending.audienceLabel ?? "another group in this Community"}
                  </span>
                  <SubmitButton className={BUTTON_SECONDARY}>Yes, share it</SubmitButton>
                </form>
              ),
            )}
          </div>
        </Section>
      )}

      <p className="mb-6 text-[length:var(--text-body)] text-[var(--text-muted)]">
        What your community keeps about you, why, and what you can ask for is in its{" "}
        <Link href="/privacy" className="text-[var(--accent-1)] underline">
          privacy notice
        </Link>
        .
      </p>

      <Section
        title="Your consent"
        description="Every purpose your Community has defined, and whether you currently have it active. Withdrawing takes effect immediately — anything it gates stops showing right away."
      >
        {myConsentStatus.length === 0 ? (
          <EmptyState>Your Community hasn&rsquo;t defined anything that needs your consent.</EmptyState>
        ) : (
          <div className="flex flex-col gap-2">
            {myConsentStatus.map(({ purpose, active, grantedAt }) => (
              <div key={purpose.id} className={CARD}>
                <p className="text-[length:var(--text-body)] font-medium text-[var(--text)]">
                  {purpose.label}
                  {purpose.gatesQuestionId && (
                    <span className="font-normal text-[var(--text-muted)]">
                      {" "}
                      &mdash; gates &ldquo;{questionLabelById.get(purpose.gatesQuestionId) ?? "a question no longer here"}&rdquo;
                    </span>
                  )}
                </p>
                <p className="mt-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">{purpose.noticeText}</p>
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  {active ? (
                    <>
                      <span className="text-[length:var(--text-body)] text-[var(--success)]">
                        Active{grantedAt ? ` since ${clock.date(grantedAt)}` : ""}
                      </span>
                      <form action={withdrawConsentAction}>
                        <input type="hidden" name="purposeId" value={purpose.id} />
                        <SubmitButton className={BUTTON_SECONDARY}>Withdraw</SubmitButton>
                      </form>
                    </>
                  ) : (
                    <form action={grantConsentAction}>
                      <input type="hidden" name="purposeId" value={purpose.id} />
                      <SubmitButton className={BUTTON_SECONDARY}>Grant consent</SubmitButton>
                    </form>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Section>
    </Page>
  );
}
