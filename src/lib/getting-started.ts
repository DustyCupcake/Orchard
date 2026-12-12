import { cache } from "react";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { accompanimentOffer, admission, community, profileQuestion, recruitmentSubscription, shiftOccurrence, shiftSeries, shiftSignup, task, taskAssignment } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { listOpenCycles } from "./cycles";
import { getMyParticipation } from "./participation";
import { listOutstandingQuestions, stillOwesAnswer } from "./profile-questions/answers";
import { isModuleEnabled } from "./modules";
import { listGrantingTaskIds } from "./permissions";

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

export type GettingStartedStepKey =
  | "about"
  | "about_questions"
  | "coming"
  | "event_questions"
  | "task"
  | "accompany"
  | "recruitment_mode";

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
  /** When the event was opened — what the login redirect compares against. */
  openedAt: Date | null;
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

async function holdsRecruitmentTask(actor: Member) {
  const grantingTaskIds = await listGrantingTaskIds(actor.communityId, "recruitment");
  if (grantingTaskIds.length === 0) return false;
  const [held] = await db
    .select({ taskId: taskAssignment.taskId })
    .from(taskAssignment)
    .where(and(inArray(taskAssignment.taskId, grantingTaskIds), eq(taskAssignment.memberId, actor.id), eq(taskAssignment.isShadow, false)))
    .limit(1);
  return Boolean(held);
}

export async function computeGettingStarted(actor: Member): Promise<GettingStarted> {
  const now = new Date();
  const [openCycles, communityQuestions, [communityRow], [joinedVia]] = await Promise.all([
    listOpenCycles(actor),
    db
      .select({ scope: profileQuestion.scope, surfaces: profileQuestion.surfaces, required: profileQuestion.required, archivedAt: profileQuestion.archivedAt })
      .from(profileQuestion)
      .where(eq(profileQuestion.communityId, actor.communityId)),
    db
      .select({ modulesEnabled: community.modulesEnabled, accompanimentEnabled: community.accompanimentEnabled })
      .from(community)
      .where(eq(community.id, actor.communityId)),
    actor.joinedViaAdmissionId
      ? db.select({ admittedAt: admission.admittedAt }).from(admission).where(eq(admission.id, actor.joinedViaAdmissionId))
      : Promise.resolve([] as { admittedAt: Date | null }[]),
  ]);

  // "Help welcome new people" (S5, D6-D8) is for existing members. Someone the
  // application process created counts from their second event: any event
  // that opened after they were admitted (Q1b).
  const recruitmentOn = Boolean(communityRow && isModuleEnabled(communityRow, "recruitment"));
  const admittedAt = actor.joinedViaAdmissionId ? (joinedVia?.admittedAt ?? new Date(0)) : null;
  const welcomesAt = (c: { startedAt: Date | null }) =>
    admittedAt === null || Boolean(c.startedAt && c.startedAt > admittedAt);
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
      href: "/getting-started/about",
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
      href: "/getting-started/questions",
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

  // D8: accompanying is asked per event, of members coming or maybe, when the
  // community uses accompaniment (which hangs off the recruitment module).
  const offerAsked = recruitmentOn && Boolean(communityRow?.accompanimentEnabled);
  const offersByCycle = new Map<string, number>();
  if (offerAsked && cycleIds.length > 0) {
    const rows = await db
      .select({ cycleId: accompanimentOffer.cycleId, capacity: accompanimentOffer.capacity })
      .from(accompanimentOffer)
      .where(and(eq(accompanimentOffer.memberId, actor.id), inArray(accompanimentOffer.cycleId, cycleIds)));
    for (const r of rows) offersByCycle.set(r.cycleId, r.capacity);
  }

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
          href: `/getting-started/event/${c.id}`,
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
            href: `/getting-started/questions?cycle=${c.id}`,
            actionLabel: "Answer",
          });
        }
        const doing = doingSomething.has(c.id);
        steps.push({
          key: "task",
          title: "Pick something to do",
          detail: doing ? "You've signed up for something" : "Claim a task or sign up for a shift",
          done: doing,
          href: `/getting-started/task/${c.id}`,
          actionLabel: "Choose a task",
        });
        // Of someone coming or maybe, not someone who hasn't said yet (D8).
        if (offerAsked && declared && welcomesAt(c)) {
          const offer = offersByCycle.get(c.id);
          steps.push({
            key: "accompany",
            title: "Accompanying newcomers",
            detail:
              offer === undefined
                ? "Optional · could you accompany someone new?"
                : offer === 0
                  ? "Not this time"
                  : `Up to ${offer}`,
            done: offer !== undefined,
            href: `/getting-started/help?cycle=${c.id}`,
            actionLabel: "Answer",
          });
        }
      }
      return { key: c.id, title: c.name, cycleId: c.id, startDate: c.startDate, endDate: c.endDate, openedAt: c.startedAt, steps };
    }),
  );

  const groups: GettingStartedGroup[] = [
    { key: "you", title: "About you", cycleId: null, startDate: null, endDate: null, openedAt: null, steps: aboutSteps },
    ...eventGroups,
  ];

  // D6: recruitment mode is the member's own standing subscription, asked
  // once ever. Any answer is a row, so "Not right now" completes it too.
  // Whoever holds a recruitment-granting task is alerted to every application
  // anyway (listApplicationAlertRecipientIds), so it isn't asked of them —
  // but it is where Recruitment is open to everyone, because there only
  // subscribers are alerted.
  const recruitmentModeAsked =
    recruitmentOn && (admittedAt === null || openCycles.some(welcomesAt)) && !(await holdsRecruitmentTask(actor));
  if (recruitmentModeAsked) {
    const [sub] = await db
      .select({ active: recruitmentSubscription.active })
      .from(recruitmentSubscription)
      .where(eq(recruitmentSubscription.memberId, actor.id));
    groups.push({
      key: "welcome",
      title: "Welcoming new people",
      cycleId: null,
      startDate: null,
      endDate: null,
      openedAt: null,
      steps: [
        {
          key: "recruitment_mode",
          title: "Recruitment mode",
          detail: !sub ? "Optional · alerts when someone applies" : sub.active ? "On" : "Not right now",
          done: Boolean(sub),
          href: "/getting-started/help",
          actionLabel: "Answer",
        },
      ],
    });
  }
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

export type FlatStep = GettingStartedStep & { groupKey: string; groupTitle: string; cycleId: string | null };

/** Every step, in walkthrough order. */
export function flattenSteps(gs: GettingStarted): FlatStep[] {
  return gs.groups.flatMap((g) => g.steps.map((s) => ({ ...s, groupKey: g.key, groupTitle: g.title, cycleId: g.cycleId })));
}

export function findStep(gs: GettingStarted, key: GettingStartedStepKey, cycleId: string | null): FlatStep | null {
  return flattenSteps(gs).find((s) => s.key === key && s.cycleId === cycleId) ?? null;
}

/**
 * Where "Save and continue" or "Do this later" goes from a step: the next
 * unfinished step *after* it, so skipping one moves on instead of looping
 * back to it. With nothing unfinished after it, the finish page, which lists
 * anything that was skipped.
 */
export function nextHrefAfter(gs: GettingStarted, key: GettingStartedStepKey, cycleId: string | null): string {
  const steps = flattenSteps(gs);
  const at = steps.findIndex((s) => s.key === key && s.cycleId === cycleId);
  const next = steps.slice(at + 1).find((s) => !s.done);
  return next?.href ?? "/getting-started/done";
}

/** "3 – 7 August", for an event's date line. */
export function formatEventDates(start: string | null, end: string | null) {
  if (!start) return null;
  const fmt = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
  return end && end !== start ? `${fmt(start)} – ${fmt(end)}` : fmt(start);
}
