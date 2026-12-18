import Link from "next/link";
import { notFound } from "next/navigation";
import { listOpenCycles } from "@/lib/cycles";
import { listOutstandingQuestions } from "@/lib/profile-questions";
import { stillOwesAnswer } from "@/lib/profile-questions/answers";
import { asksOnChecklist, nextHrefAfter } from "@/lib/getting-started";
import { listAudienceConsentsForAnswers, listAudiencesForQuestions } from "@/lib/sensitive-data";
import QuestionGroup from "@/components/QuestionGroup";
import { BUTTON_SECONDARY } from "@/components/ui/kit";
import WalkthroughFrame from "../WalkthroughFrame";
import { loadWalkthrough, SAVED_MESSAGES } from "../context";
import { answerWalkthroughQuestionAction } from "../actions";

export const dynamic = "force-dynamic";

// S3: the questions the community asks at the start (docs/plans/getting-
// started-plan.md S3). Without `?cycle=` the standing "about you" questions;
// with it, that event's. The same questions, forms and answer path as
// /questions, narrowed to the ones the checklist counts, and only the ones
// still owed — a deferral that hasn't come due yet counts as an answer.
export default async function QuestionsStepPage({
  searchParams,
}: {
  searchParams: Promise<{ cycle?: string; error?: string; saved?: string }>;
}) {
  const { cycle: cycleParam, error, saved } = await searchParams;
  const { current, community, gs } = await loadWalkthrough();
  const event = cycleParam ? (await listOpenCycles(current)).find((c) => c.id === cycleParam) : null;
  if (cycleParam && !event) notFound();
  const cycleId = event?.id ?? null;
  const key = cycleId ? "event_questions" : "about_questions";

  const now = new Date();
  const outstanding = (
    await listOutstandingQuestions(current, {
      cycleId,
      include: (q) => asksOnChecklist(q) && (cycleId ? q.scope !== "once_ever" : q.scope === "once_ever"),
    })
  ).filter((item) => stillOwesAnswer(item, now));

  const [audiencesByQuestion, consentsByAnswer] = await Promise.all([
    listAudiencesForQuestions(
      current.communityId,
      outstanding.map((o) => o.question.id),
    ),
    listAudienceConsentsForAnswers(outstanding.map((o) => o.existingAnswer?.id).filter((id): id is string => Boolean(id))),
  ]);
  const next = nextHrefAfter(gs, key, cycleId);

  return (
    <WalkthroughFrame
      gs={gs}
      current={{ key, cycleId }}
      communityName={community.name}
      title={event ? `Questions for ${event.name}` : "A few questions about you"}
      intro={
        <p>
          Answer what you can. &ldquo;I don&rsquo;t know yet&rdquo; is a real answer and is never held against you. Everything
          you answer lives on your{" "}
          <Link href="/profile/traits" className="text-[var(--accent-1)] hover:underline">
            profile
          </Link>
          .
        </p>
      }
      saved={saved ? SAVED_MESSAGES[saved] ?? null : null}
      error={error ?? null}
    >
      {outstanding.length === 0 ? (
        <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">Nothing left to answer here.</p>
      ) : (
        <QuestionGroup
          title={outstanding.length === 1 ? "1 question" : `${outstanding.length} questions`}
          blurb={event ? "Asked fresh for each event." : "These don't change between events — answer them once."}
          items={outstanding}
          audiencesByQuestion={audiencesByQuestion}
          consentsByAnswer={consentsByAnswer}
          cycleId={cycleId}
          action={answerWalkthroughQuestionAction}
        />
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Link href={next} className={BUTTON_SECONDARY}>
          {outstanding.length === 0 ? "Continue" : "Do this later"}
        </Link>
      </div>
    </WalkthroughFrame>
  );
}
