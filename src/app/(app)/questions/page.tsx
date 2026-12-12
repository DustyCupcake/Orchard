import Link from "next/link";
import { redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { getViewingContext } from "@/lib/view-as";
import { listOutstandingQuestions } from "@/lib/profile-questions";
import { listOpenCycles } from "@/lib/cycles";
import { listAudienceConsentsForAnswers, listAudiencesForQuestions } from "@/lib/sensitive-data";
import QuestionGroup from "@/components/QuestionGroup";
import { Banner } from "@/components/ui/kit";
import { submitQuestionAnswerAction } from "./actions";

export const dynamic = "force-dynamic";

// Every question this member still owes an answer to, in one place.
//
// This is the destination the Dashboard's and Community's declare-joining
// controls send someone to when the event they just declared for has
// questions of its own — the "cycle onboarding" half of the two onboardings
// this app has (the other, one-time and community-wide, is the Dashboard's
// welcome panel from Phase 56). It also aggregates the standing once-ever
// questions, which is why it exists as a page rather than a per-event
// form: a community that marks a question `required` wants it chased
// whoever is in the room, not just whoever happens to arrive via one
// particular path.
//
// The `?cycle=` focus is what makes it an *event* form. listOutstanding-
// Questions resolves per_cycle/phase questions against that event instead
// of the member's own declared one (see its options.cycleId), so the
// declare flow and the answers land on the same event.
export default async function QuestionsPage({
  searchParams,
}: {
  searchParams: Promise<{ cycle?: string; error?: string }>;
}) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) {
    redirect(await loginUrl());
  }

  const { cycle: cycleParam, error } = await searchParams;
  const requestedCycleId = cycleParam && cycleParam !== "active" ? cycleParam : null;

  // Resolved through the community's own open cycles rather than by
  // looking the id up directly, so a stale/foreign/closed ?cycle= simply
  // falls back to the member's declared event instead of erroring — this
  // is a link target, and links go stale.
  const openCycles = await listOpenCycles(viewing);
  const focus = requestedCycleId ? openCycles.find((c) => c.id === requestedCycleId) ?? null : null;
  const focusCycleId = focus?.id ?? null;

  const outstanding = await listOutstandingQuestions(viewing, { cycleId: focusCycleId });
  const onceEver = outstanding.filter((o) => o.question.scope === "once_ever");
  const perEvent = outstanding.filter((o) => o.question.scope === "per_cycle");
  const perPhase = outstanding.filter((o) => o.question.scope === "phase");

  // Who may read each of these questions, named. The answer form asks for
  // consent to the audiences that are actually on, one box each, and a form
  // cannot enumerate its own audiences — so the page resolves them and hands
  // them in. One batched read for the whole page, not one per question: this
  // page renders every outstanding question at once.
  const audiencesByQuestion = await listAudiencesForQuestions(
    viewing.communityId,
    outstanding.map((o) => o.question.id),
  );
  // Which of them each already-answered question has agreed to, so a member
  // returning to fix one field isn't shown boxes that don't match the
  // decisions they already made.
  const consentsByAnswer = await listAudienceConsentsForAnswers(
    outstanding.map((o) => o.existingAnswer?.id).filter((id): id is string => Boolean(id)),
  );

  return (
    <main className="mx-auto max-w-[640px] px-6 py-10 md:px-12 md:py-14">
      <h1 className="text-[length:var(--text-display)] font-semibold leading-tight text-[var(--text)]">Your questions</h1>
      <p className="mb-6 mt-2 text-[length:var(--text-body)] text-[var(--text-muted)]">
        Things your community has asked about you. Answer what you can — &ldquo;I don&rsquo;t know
        yet&rdquo; is a real answer and is never held against you. Anything already answered lives on
        your <Link href="/profile" className="text-[var(--accent-1)] hover:underline">profile</Link>.
      </p>

      {error && (
        <div className="mt-4">
          <Banner tone="danger">{error}</Banner>
        </div>
      )}

      {focus && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-sunken)] px-4 py-2.5">
          <p className="text-[length:var(--text-body)] text-[var(--text)]">
            Showing what&rsquo;s needed for <strong className="font-semibold">{focus.name}</strong>
          </p>
          <Link href={`/${focus.id}/participation`} className="text-[length:var(--text-body)] font-medium text-[var(--accent-1)] hover:underline">
            Back to the event →
          </Link>
        </div>
      )}

      {outstanding.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-[var(--radius-md)] border border-dashed border-[var(--border)] px-7 py-8 text-center">
          <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">Nothing outstanding — you&rsquo;re all caught up.</p>
          {focus && (
            <Link href={`/${focus.id}/participation`} className="text-[length:var(--text-body)] font-medium text-[var(--accent-1)] hover:underline">
              Back to {focus.name}
            </Link>
          )}
        </div>
      ) : (
        <>
          <QuestionGroup
            title="About you, once"
            blurb="These don't change between events — answer them once and you're done."
            items={onceEver}
            audiencesByQuestion={audiencesByQuestion}
            consentsByAnswer={consentsByAnswer}
            cycleId={null}
            action={submitQuestionAnswerAction}
          />
          {perEvent.length > 0 && (
            <QuestionGroup
              title={focus ? `For ${focus.name}` : "For your current event"}
              blurb="Asked fresh for each event, since the answer can legitimately differ every time."
              items={perEvent}
              audiencesByQuestion={audiencesByQuestion}
              consentsByAnswer={consentsByAnswer}
              cycleId={focusCycleId}
              action={submitQuestionAnswerAction}
            />
          )}
          {perPhase.length > 0 && (
            <QuestionGroup
              title="For this phase of the event"
              blurb="Asked again as the event moves through its phases."
              items={perPhase}
              audiencesByQuestion={audiencesByQuestion}
              consentsByAnswer={consentsByAnswer}
              cycleId={focusCycleId}
              action={submitQuestionAnswerAction}
            />
          )}
        </>
      )}
    </main>
  );
}
