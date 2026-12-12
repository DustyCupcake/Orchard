import { cache } from "react";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { profileQuestion, shiftOccurrence, shiftSeries, shiftSignup, task, taskAssignment } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { listOpenCycles } from "./cycles";
import { getMyParticipation } from "./participation";
import { listOutstandingQuestions, stillOwesAnswer } from "./profile-questions/answers";

type Member = typeof memberTable.$inferSelect;
type ProfileQuestion = typeof profileQuestion.$inferSelect;

// The getting-started checklist: what a member still has to do before they're
// set up for the community and for each open event (docs/plans/getting-started-plan.md).
//
// Computed, never stored (D1). Every step is done because the thing it asks
// for exists — a confirmed name, a participation row, an answer, a claimed
// task or shift — so the list can't drift from reality, comes back by itself
// when a new event opens (there is no participation row yet), and leaves by
// itself once the last thing is true. It is a signpost, never a gate (D2):
// nothing reads it to decide whether someone may do anything.

export type GettingStartedStepKey = "about" | "about_questions" | "coming" | "event_questions" | "task";

export type GettingStartedStep = {
  key: GettingStartedStepKey;
  title: string;
  /** One line under the title: what was chosen when done, what's asked when not. */
  detail: string | null;
  done: boolean;
  href: string;
  actionLabel: string;
};

export type GettingStartedGroup = {
  /** "you", or the event's id. */
  key: string;
  title: string;
  cycleId: string | null;
  startDate: string | null;
  endDate: string | null;
  steps: GettingStartedStep[];
};

export type GettingStarted = {
  groups: GettingStartedGroup[];
  doneCount: number;
  totalCount: number;
  /** The first step not yet done, in display order — what "Next:" points at. Null when complete. */
  next: (GettingStartedStep & { groupTitle: string }) | null;
};

/**
 * Which profile questions the checklist asks about: those a community tagged
 * for the onboarding surface, and those it marked required (Q4). Everything
 * else stays on /questions, where it always was, and never holds the list open.
 */
export function asksOnChecklist(question: Pick<ProfileQuestion, "surfaces" | "required">): boolean {
  return question.surfaces.includes("onboarding") || question.required;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const STATUS_LABEL = { coming: "You're coming", maybe: "Maybe", not_coming: "Not this time" } as const;

async function computeGettingStarted(actor: Member): Promise<GettingStarted> {
  const now = new Date();
  const [openCycles, communityQuestions] = await Promise.all([
    listOpenCycles(actor),
    db
      .select({ scope: profileQuestion.scope, surfaces: profileQuestion.surfaces, required: profileQuestion.required, archivedAt: profileQuestion.archivedAt })
      .from(profileQuestion)
      .where(eq(profileQuestion.communityId, actor.communityId)),
  ]);
  const asked = communityQuestions.filter((q) => !q.archivedAt && asksOnChecklist(q));
  const hasAboutQuestions = asked.some((q) => q.scope === "once_ever");
  const hasEventQuestions = asked.some((q) => q.scope !== "once_ever");

  // "About you": the confirmed name (D3), then the standing questions.
  const aboutSteps: GettingStartedStep[] = [
    {
      key: "about",
      title: "Your name and contact details",
      detail: actor.profileConfirmedAt ? actor.name : "What to call you, and who can see how to reach you",
      done: Boolean(actor.profileConfirmedAt),
      href: "/welcome",
      actionLabel: "Fill in",
    },
  ];
  if (hasAboutQuestions) {
    const owed = (
      await listOutstandingQuestions(actor, { include: (q) => q.scope === "once_ever" && asksOnChecklist(q) })
    ).filter((item) => stillOwesAnswer(item, now));
    aboutSteps.push({
      key: "about_questions",
      title: "A few questions about you",
      detail: owed.length > 0 ? plural(owed.length, "question", "questions") + " to answer" : "Answered",
      done: owed.length === 0,
      href: "/questions",
      actionLabel: "Answer",
    });
  }

  // One group per open event. Which events have something of this member's
  // in them is two indexed lookups for all events at once, not one per event.
  const cycleIds = openCycles.map((c) => c.id);
  const [taskCycleRows, shiftCycleRows] =
    cycleIds.length === 0
      ? [[], []]
      : await Promise.all([
          db
            .selectDistinct({ cycleId: task.cycleId })
            .from(taskAssignment)
            .innerJoin(task, eq(task.id, taskAssignment.taskId))
            .where(and(eq(taskAssignment.memberId, actor.id), eq(taskAssignment.isShadow, false), inArray(task.cycleId, cycleIds))),
          db
            .selectDistinct({ cycleId: shiftSeries.cycleId })
            .from(shiftSignup)
            .innerJoin(shiftOccurrence, eq(shiftOccurrence.id, shiftSignup.occurrenceId))
            .innerJoin(shiftSeries, eq(shiftSeries.id, shiftOccurrence.seriesId))
            .where(and(eq(shiftSignup.memberId, actor.id), inArray(shiftSeries.cycleId, cycleIds))),
        ]);
  // Q5: a task or a shift both count as "something to do".
  const doingSomething = new Set([...taskCycleRows, ...shiftCycleRows].map((r) => r.cycleId));

  // Soonest first, undated last — the same order as the dashboard's event cards.
  const sorted = [...openCycles].sort((a, b) => {
    if (a.startDate && b.startDate && a.startDate !== b.startDate) return a.startDate < b.startDate ? -1 : 1;
    if (a.startDate && !b.startDate) return -1;
    if (!a.startDate && b.startDate) return 1;
    return a.name.localeCompare(b.name);
  });

  const eventGroups = await Promise.all(
    sorted.map(async (c): Promise<GettingStartedGroup> => {
      const { status } = await getMyParticipation(actor, c.id);
      const declared = status !== "unknown";
      const steps: GettingStartedStep[] = [
        {
          key: "coming",
          title: "Are you coming?",
          detail: declared ? STATUS_LABEL[status] : "Tell us whether you'll be there",
          done: declared,
          href: `/${c.id}/participation`,
          actionLabel: "Answer",
        },
      ];
      // Not coming finishes the event's part of the list: nobody is asked
      // event questions or to pick a task for something they won't be at.
      if (status !== "not_coming") {
        if (hasEventQuestions) {
          const owed = (
            await listOutstandingQuestions(actor, {
              cycleId: c.id,
              include: (q) => q.scope !== "once_ever" && asksOnChecklist(q),
            })
          ).filter((item) => stillOwesAnswer(item, now));
          steps.push({
            key: "event_questions",
            title: "Questions for this event",
            detail: owed.length > 0 ? plural(owed.length, "question", "questions") + " to answer" : "Answered",
            done: owed.length === 0,
            href: `/questions?cycle=${c.id}`,
            actionLabel: "Answer",
          });
        }
        const doing = doingSomething.has(c.id);
        steps.push({
          key: "task",
          title: "Pick something to do",
          detail: doing ? "You've signed up for something" : "Claim a task or sign up for a shift",
          done: doing,
          href: "/board",
          actionLabel: "Choose a task",
        });
      }
      return { key: c.id, title: c.name, cycleId: c.id, startDate: c.startDate, endDate: c.endDate, steps };
    }),
  );

  const groups: GettingStartedGroup[] = [
    { key: "you", title: "About you", cycleId: null, startDate: null, endDate: null, steps: aboutSteps },
    ...eventGroups,
  ];
  const all = groups.flatMap((g) => g.steps.map((s) => ({ ...s, groupTitle: g.title })));
  return {
    groups,
    doneCount: all.filter((s) => s.done).length,
    totalCount: all.length,
    next: all.find((s) => !s.done) ?? null,
  };
}

/** Once per request: the shell and the Dashboard both read it. */
export const getGettingStarted = cache(computeGettingStarted);

/** True once every step is done — the moment the checklist leaves the app. */
export function isGettingStartedComplete(gs: GettingStarted): boolean {
  return gs.doneCount === gs.totalCount;
}
