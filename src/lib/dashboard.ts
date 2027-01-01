import { isPrivateToHolders } from "./attention/compute";
import { cache } from "react";
import { and, desc, eq, inArray, isNull, ne, or, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { branch, member, participation, schedulingEntry, task, taskAssignment, taskJoinRequest } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { listOpenCycles } from "./cycles";
import { notInClosedEvent } from "./cycles/open-filter";
import { isCoordinationHolder, listCoordinationScopeIds } from "./coordination";
import { canResolveJoinRequest } from "./tasks/join-requests";
import { getCompositionBreakdown } from "./composition";
import { listMyCalendarEventInvites } from "./calendar-events";
import { isModuleEnabled } from "./modules";
import { getCommunityRow, isRecruitmentTaskHolder, listRecruitmentActionItems } from "./recruitment";
import { listMediationActionItems } from "./recruitment/mediation";
import { listDeclinesToTell } from "./recruitment/decline-message";
import { listCurrentRoundQuestions } from "./input-rounds/rounds";
import { listMessagesForReading } from "./messages";
import { listPostCycleFeedbackResponses } from "./forms";
import { listPolls } from "./scheduling-polls";
import { ForbiddenError } from "./errors";
import {
  isSpatialPlanningHolder,
  listMyLinkedPendingPlacements,
  listMyPlacementInvites,
  listMyRevertNotices,
  listPendingPlacementReviews,
} from "./spatial-planning";
import { listEmergencyAccessActivity } from "./emergency-access";
import { listBudgetNeedsAction } from "./budget";
import { listEventSchedulingNeedsAction } from "./event-scheduling";
import { getEventClocks } from "./cycles/time-zone";
import { listMySignupsWithOccurrence, listShiftCoordinatorNeedsAction } from "./shifts";
import { listConflictNeedsAction } from "./conflict";
import { listKitchenNeedsAction } from "./kitchen";
import { listContentDocumentNeedsAction } from "./content-documents";
import { listPrivacyNeedsAction } from "./privacy";
import { listFailedArrivalEmails, listMyFailedEmails } from "./email/failures";
import { listPrefixNeedsAction } from "./public-site/prefix";
import { listTierRequestsToConfirm } from "./tier-requests";
import { listMyExpiredNominations, listMyPendingNominations } from "./tasks";

type Member = typeof memberTable.$inferSelect;

// The personalized feed — "what's next on them," reading off state
// Phases 3/10/12 already produce, plus Recruitment's own needs-action
// signal for whoever holds that task (Phase 35) and, as of Phase 38,
// Spatial planning's own approvals/invites — closing this comment's
// own previously-deferred line. Onboarding progress is still out of
// scope; that subsystem doesn't exist yet. See docs/spec.md's
// Dashboard section ("Anyone invited to share a Placement sees that
// invite... anyone linked to a Placement that moves sees that too").
// Wrapped in React's cache() since the (app) shell layout now also
// reads this (for the sidebar's Dashboard badge count) on every
// authenticated page — dedupes to one query set per request instead
// of running twice on /dashboard itself.
//
// `readOnly` is for a caller that must not write (a connected agent's read tool,
// docs/plans/mcp-interface-plan.md D6): the Programme owner's conflict flags are
// shown as the last review left them instead of being recomputed on the way.
// Every web caller passes only the member, so their cache() key is unchanged.
export const getPersonalFeed = cache(async function getPersonalFeed(actor: Member, options?: { readOnly?: boolean }) {
  const heldTaskRows = await db
    .select({
      taskId: task.id,
      title: task.title,
      status: task.status,
      attentionLevel: task.attentionLevel,
      attentionReason: task.attentionReason,
      nextCheckinAt: task.nextCheckinAt,
      cycleId: task.cycleId,
      phaseId: task.phaseId,
      branchName: branch.name,
    })
    .from(taskAssignment)
    .innerJoin(task, eq(taskAssignment.taskId, task.id))
    .innerJoin(branch, eq(task.branchId, branch.id))
    .where(
      and(
        eq(taskAssignment.memberId, actor.id),
        eq(taskAssignment.isShadow, false),
        eq(task.communityId, actor.communityId),
        ne(task.status, "done"),
        // A closed event's unfinished tasks stay on its own (read-only)
        // board; they are nobody's to act on any more.
        notInClosedEvent(task.cycleId),
      ),
    );

  // The plain "what am I actually holding" list — every not-Done
  // assignment, flagged or not. Not a needs-action signal like the
  // sections around it: a member shouldn't have to reconstruct their own
  // workload out of the flagged/check-in slices, which by construction
  // only ever surface a fraction of it. Derived from the query those two
  // already read, so the list costs no extra round trip.
  //
  // Deliberately community-wide, not view-scoped: this feed is cache()'d
  // on the actor alone (the nav reads it on every page for its badges),
  // so folding in the view scope would mean a second argument and
  // therefore a second full run of the whole feed on /dashboard. Carries
  // cycleId so the page can narrow it to the viewer's own current scope —
  // the same split Board's own cycleScope filter and getCommunitySnapshot
  // already use, where the page resolves the nav scope and the data is
  // read against the ids given.
  const heldTasks = heldTaskRows
    .map((t) => ({
      id: t.taskId,
      title: t.title,
      status: t.status,
      cycleId: t.cycleId,
      branchName: t.branchName,
      attentionLevel: t.attentionLevel,
    }))
    .sort((a, b) => a.title.localeCompare(b.title));

  const flaggedHeldTasks = heldTaskRows
    .filter((t) => t.attentionLevel !== "ok")
    .map((t) => ({
      id: t.taskId,
      title: t.title,
      branchName: t.branchName,
      status: t.status,
      cycleId: t.cycleId,
      phaseId: t.phaseId,
      attentionLevel: t.attentionLevel,
      attentionReason: t.attentionReason,
    }));

  // "Waiting nudges due, upcoming check-ins" — one ordered list of
  // currently-Waiting held tasks with a check-in date set, soonest
  // first; the UI marks a past date as overdue rather than this
  // splitting into two separate lists.
  const upcomingCheckins = heldTaskRows
    .filter((t): t is typeof t & { nextCheckinAt: Date } => t.status === "waiting" && t.nextCheckinAt !== null)
    .map((t) => ({
      id: t.taskId,
      title: t.title,
      branchName: t.branchName,
      nextCheckinAt: t.nextCheckinAt,
      // The task's own event and phase, so its check-in date can be read in terms of them.
      cycleId: t.cycleId,
      phaseId: t.phaseId,
    }))
    .sort((a, b) => a.nextCheckinAt.getTime() - b.nextCheckinAt.getTime());

  const heldTaskIds = heldTaskRows.map((t) => t.taskId);

  // Join requests the actor can act on. Two sources, because there are
  // two kinds of approver: a holder of the task (a `request` task's
  // owner, and the fallback on a `coordination_approved` one), and the
  // task's coordination — who need not hold it, and so would never have
  // seen it here when this only looked at held tasks. A request on a
  // coordination_approved task is then run through the same rule the
  // accept/decline endpoints enforce, so the dashboard never offers a
  // request the server would refuse (a holder who is not the
  // coordination slot, or a requester looking at their own).
  const coverage = await listCoordinationScopeIds(actor);
  const coordinationCovers: (SQL | undefined)[] = [];
  if (coverage.communityWide) {
    coordinationCovers.push(eq(task.openness, "coordination_approved"));
  } else {
    if (coverage.branchIds.size > 0) {
      coordinationCovers.push(and(isNull(task.cycleId), inArray(task.branchId, [...coverage.branchIds])));
    }
    if (coverage.cycleIds.size > 0) coordinationCovers.push(inArray(task.cycleId, [...coverage.cycleIds]));
  }
  const requestSources: (SQL | undefined)[] = [];
  if (heldTaskIds.length > 0) requestSources.push(inArray(taskJoinRequest.taskId, heldTaskIds));
  if (coordinationCovers.length > 0) {
    requestSources.push(and(eq(task.openness, "coordination_approved"), or(...coordinationCovers)));
  }

  const candidateRequests =
    requestSources.length === 0
      ? []
      : await db
          .select({
            id: taskJoinRequest.id,
            taskId: taskJoinRequest.taskId,
            taskTitle: task.title,
            openness: task.openness,
            branchId: task.branchId,
            cycleId: task.cycleId,
            requestedById: taskJoinRequest.memberId,
            requestedByName: member.name,
            requestedAt: taskJoinRequest.requestedAt,
          })
          .from(taskJoinRequest)
          .innerJoin(task, eq(taskJoinRequest.taskId, task.id))
          .innerJoin(member, eq(taskJoinRequest.memberId, member.id))
          .where(
            and(
              eq(task.communityId, actor.communityId),
              eq(taskJoinRequest.status, "pending"),
              ne(taskJoinRequest.memberId, actor.id),
              notInClosedEvent(task.cycleId),
              or(...requestSources),
            ),
          )
          .orderBy(desc(taskJoinRequest.requestedAt));

  const pendingJoinRequests = (
    await Promise.all(
      candidateRequests.map(async (r) => {
        const resolvable =
          r.openness === "coordination_approved"
            ? await canResolveJoinRequest(
                db,
                { id: r.taskId, openness: r.openness, branchId: r.branchId, cycleId: r.cycleId },
                actor,
                r.requestedById,
              )
            : true;
        return resolvable
          ? { id: r.id, taskId: r.taskId, taskTitle: r.taskTitle, requestedByName: r.requestedByName, requestedAt: r.requestedAt }
          : null;
      }),
    )
  ).filter((r): r is NonNullable<typeof r> => r !== null);

  // "The needs-action signal... surfaced on the dashboard for anyone
  // holding a recruitment task" — closes Phase 24's own explicitly-
  // deferred "recruitment-facing feed items" line. Gated on both the
  // module being on and the actor currently holding the recruitment
  // task, checked here (not just left to listRecruitmentActionItems'
  // own throwing guard) so a non-holder's feed just omits the section
  // rather than needing a try/catch around it.
  const communityRow = await getCommunityRow(actor.communityId);
  const holdsRecruitment = isModuleEnabled(communityRow, "recruitment") && (await isRecruitmentTaskHolder(actor));
  const recruitmentNeedsAction = holdsRecruitment
    ? await listRecruitmentActionItems(actor)
    : { personal: [], shared: [] };
  // Declined people nobody has told yet (community-voice plan §5.2, step C1):
  // the same holders owe them a word, so it sits beside the candidates.
  const declinesToTell = holdsRecruitment ? await listDeclinesToTell(actor) : { personal: [], shared: [] };

  // §2.6's duty item, and the reason the redesign is not just a settings
  // change: a standing objection is the community's *obligation* to talk
  // to somebody, and the old behaviour made that obligation invisible —
  // the outcome just sat pending on whoever happened to be evaluating.
  // Its own section, because it is owed by a different group of people
  // (the mediation body) than the one the section above addresses, and
  // merging them would tell a recruitment holder that a concern is
  // theirs to resolve — which §2.6/J7 specifically forbids.
  const mediationNeedsAction = await listMediationActionItems(actor);

  // Same "check the gate here, not inside a try/catch" posture as
  // recruitmentNeedsAction just above — a non-holder's feed simply
  // omits placementPendingReviews rather than needing to catch
  // listPendingPlacementReviews' own throwing guard.
  const spatialPlanningOn = isModuleEnabled(communityRow, "spatial_planning");
  const isSpatialHolder = spatialPlanningOn && (await isSpatialPlanningHolder(actor, communityRow));
  const [placementInvites, myLinkedPendingPlacements, placementRevertNotices, placementPendingReviews] =
    spatialPlanningOn
      ? await Promise.all([
          listMyPlacementInvites(actor),
          listMyLinkedPendingPlacements(actor),
          listMyRevertNotices(actor),
          isSpatialHolder ? listPendingPlacementReviews(actor) : Promise.resolve([]),
        ])
      : [[], [], [], []];

  // Core, not module-gated — see docs/plans/development-plan.md's Phase 42.
  const calendarEventInvites = await listMyCalendarEventInvites(actor);

  // Core, not module-gated — see docs/plans/development-plan.md's Phase 46.
  // "Both parties notified" — recent activations where the actor was
  // either side, most recent first.
  const emergencyAccessActivity = await listEmergencyAccessActivity(actor, 5);

  // Budget/Event scheduling/Shifts/Conflict management never got the
  // same treatment Recruitment/Spatial planning/Calendar events/
  // Emergency access already got above as each landed — see
  // docs/plans/development-plan.md's Phase 49. Each of the four functions
  // below already degrades gracefully to [] for a member with nothing
  // relevant to see, the same "check the gate here, not inside a
  // try/catch" posture recruitmentNeedsAction/placementPendingReviews
  // already use above — Conflict management needs no module-enabled
  // check at all, since it's gated purely by whether a real
  // `conflict_team` PermissionGrant exists (see src/lib/conflict.ts),
  // not a modulesEnabled entry.
  const budgetNeedsAction = isModuleEnabled(communityRow, "budget")
    ? await listBudgetNeedsAction(actor)
    : { personal: [], shared: [] };
  const eventSchedulingNeedsAction = isModuleEnabled(communityRow, "event_scheduling")
    ? await listEventSchedulingNeedsAction(actor, { recompute: !options?.readOnly })
    : { personal: [], shared: [] };
  const shiftsOn = isModuleEnabled(communityRow, "shifts");
  const [shiftCoordinatorNeedsAction, myPastShiftsWithOccurrence] = shiftsOn
    ? await Promise.all([listShiftCoordinatorNeedsAction(actor), listMySignupsWithOccurrence(actor, { openEventsOnly: true })])
    : [
        { personal: [], shared: [] },
        [],
      ];
  const shiftClockFor = await getEventClocks(actor.communityId);
  const myShiftsNeedingCompletion = myPastShiftsWithOccurrence
    .filter((s) => s.signup.status === "signed_up" && new Date(s.occurrence.endsAt) < new Date())
    .map((s) => ({
      signupId: s.signup.id,
      seriesTitle: s.series.title,
      endsAt: s.occurrence.endsAt,
      // The venue's clock, so the date a shift "ended" reads the same for everyone.
      timeZone: shiftClockFor(s.series.cycleId),
      cycleId: s.series.cycleId,
    }));
  const conflictNeedsAction = await listConflictNeedsAction(actor);
  // Manual-tier requests this member may confirm: every one for an Admin,
  // otherwise only the tiers they are in. See src/lib/tier-requests.ts.
  const tierRequestsToConfirm = await listTierRequestsToConfirm(actor);
  // Kitchen's own needs-action surface (docs/plans/archive/food-drinks-module-plan.md's
  // Step 4) — module-gated, and listKitchenNeedsAction itself degrades
  // to [] for a non-holder, so a member who's neither enabled-for nor
  // holding just gets no section.
  const kitchenNeedsAction = isModuleEnabled(communityRow, "kitchen")
    ? await listKitchenNeedsAction(actor)
    : { personal: [], shared: [] };
  // "The public site has changes waiting": a draft that differs from what goes
  // out, for whoever may publish it (docs/plans/community-voice-plan.md §3.10).
  const contentDocumentNeedsAction = await listContentDocumentNeedsAction(actor);
  // And the public site's extra pages, when a release made their prefix one
  // of the app's own segments (public-site plan §3.2): they don't resolve
  // until someone who can publish the site picks another.
  contentDocumentNeedsAction.personal.push(...(await listPrefixNeedsAction(actor)));
  // And a privacy notice that is missing or may be out of date
  // (docs/plans/data-privacy-plan.md §4.5). It stands in for the same
  // document's "changes waiting", which it leads to anyway.
  const privacyNeedsAction = await listPrivacyNeedsAction(actor);
  if (privacyNeedsAction.length > 0) {
    contentDocumentNeedsAction.personal = [
      ...contentDocumentNeedsAction.personal.filter((d) => !privacyNeedsAction.some((p) => p.key === d.key)),
      ...privacyNeedsAction,
    ];
  }

  // Emails that didn't arrive (community-voice plan §4.4): the member's own, and
  // those of people joining, for whoever looks after them.
  const [myFailedEmails, arrivalEmailsFailed] = await Promise.all([listMyFailedEmails(actor), listFailedArrivalEmails(actor)]);

  // Core, not module-gated — task nomination is part of ordinary task
  // coordination, same footing as claim/release itself. See
  // docs/plans/development-plan.md's Phase 51 and src/lib/tasks/nominations.ts.
  const [pendingNominations, expiredNominations] = await Promise.all([
    listMyPendingNominations(actor),
    listMyExpiredNominations(actor),
  ]);

  // The Communication Inbox's own needs-you surfaces — added here to
  // the one cache()'d feed so the sidebar's Communication badge
  // ("include everything that is included in communication") and the
  // /communication page both read from the same source and can never
  // drift apart. The page used to query these itself; it now consumes
  // these fields (see src/app/(app)/communication/page.tsx).
  //
  // Input rounds — the current round's questions the actor hasn't
  // answered yet (answered ones drop off; no open round → empty).
  const inboxUnansweredQuestions = (await listCurrentRoundQuestions(actor, { openEventsOnly: true })).questions
    .filter((q) => !q.myResponse)
    .map(({ question, taskTitle, branchName }) => ({
      id: question.id,
      text: question.text,
      taskTitle,
      branchName,
      deadline: question.deadline,
    }));

  // Messages — everything outbound logged this actor can see: their
  // own sends, community-wide announcements, and targeted sends whose
  // live-resolved audience includes them (see src/lib/messages.ts).
  // The subject as this member reads it: a written message's placeholders filled in.
  const inboxVisibleMessages = (await listMessagesForReading(actor)).map(({ row, text }) => ({
    id: row.id,
    subject: text.subject,
    scope: row.scope,
    sentAt: row.sentAt,
  }));

  // Feedback — the section appears whenever a post-cycle form is
  // configured at all (the Inbox's "give your feedback" row is the
  // same for every member); the reviewer's pending count rides on top.
  // listPostCycleFeedbackResponses throws ForbiddenError for everyone
  // else, caught here the same way the page used to catch it.
  const inboxFeedbackOpen = communityRow.postCycleFeedbackFormId !== null;
  let inboxFeedbackReviewCount = 0;
  if (inboxFeedbackOpen) {
    try {
      inboxFeedbackReviewCount = (await listPostCycleFeedbackResponses(actor)).length;
    } catch (err) {
      if (!(err instanceof ForbiddenError)) throw err;
    }
  }

  // Scheduling polls — polls still open for availability (no confirmed
  // slot yet) where the actor has submitted no availability at all.
  const polls = await listPolls(actor);
  const openPollIds = polls.filter((p) => !p.confirmedSlotStart).map((p) => p.id);
  const myPollEntries =
    openPollIds.length === 0
      ? []
      : await db
          .select({ pollId: schedulingEntry.pollId })
          .from(schedulingEntry)
          .where(and(eq(schedulingEntry.memberId, actor.id), inArray(schedulingEntry.pollId, openPollIds)));
  const answeredPollIds = new Set(myPollEntries.map((e) => e.pollId));
  const inboxPollsNeedingMe = polls
    .filter((p) => !p.confirmedSlotStart && !answeredPollIds.has(p.id))
    .map((p) => ({ id: p.id, title: p.title, branchId: p.branchId }));

  return {
    heldTasks,
    pendingJoinRequests,
    upcomingCheckins,
    flaggedHeldTasks,
    recruitmentNeedsAction,
    declinesToTell,
    mediationNeedsAction,
    placementInvites,
    myLinkedPendingPlacements,
    placementRevertNotices,
    placementPendingReviews,
    calendarEventInvites,
    emergencyAccessActivity,
    budgetNeedsAction,
    eventSchedulingNeedsAction,
    shiftCoordinatorNeedsAction,
    myShiftsNeedingCompletion,
    conflictNeedsAction,
    tierRequestsToConfirm,
    kitchenNeedsAction,
    contentDocumentNeedsAction,
    myFailedEmails,
    arrivalEmailsFailed,
    pendingNominations,
    expiredNominations,
    inboxUnansweredQuestions,
    inboxVisibleMessages,
    inboxFeedbackOpen,
    inboxFeedbackReviewCount,
    inboxPollsNeedingMe,
  };
});

export type BranchHealthStatus = "on_track" | "attention_needed" | "struggling";

// A resolved interpretation, not numerically specified in spec (same
// kind of call src/lib/profile-questions/capacity.ts already makes for
// its own has_room/about_right/over thresholds): any hard-flagged or
// escalated task makes a branch "struggling" — those are already the
// two most serious attention levels Phase 10 produces; a soft flag
// with nothing worse is "attention needed"; no flags at all (or no
// active tasks) is "on track."
export function deriveBranchHealthStatus(counts: { soft: number; hard: number; escalated: number }): BranchHealthStatus {
  if (counts.hard > 0 || counts.escalated > 0) return "struggling";
  if (counts.soft > 0) return "attention_needed";
  return "on_track";
}

// The nav switcher's own resolved state (docs/plans/development-plan.md's
// Phase 65/67), as the page already computes it for Board — passed in
// rather than re-resolved here, same "page resolves nav scope, lib
// computes data against the given ids" split Board's own
// listTasksWithAssignments call already establishes. cycleIds is every
// cycle the active view scope covers (one for a narrowed single cycle,
// several for the switcher's aggregate state, none for a Community with
// cycles off); singleCycleId is only set once the switcher is genuinely
// narrowed to one specific cycle — that's what makes "this cycle"
// meaningful below. Defaults to "no cycle scope at all" for callers that
// don't have a nav switcher to read (this file's own tests exercising
// tier/branch composition, none of which are cycle-scoped anyway).
export type DashboardViewScope = { cycleIds: string[]; singleCycleId: string | null };
const NO_VIEW_SCOPE: DashboardViewScope = { cycleIds: [], singleCycleId: null };

// The always-visible Community snapshot panel — aggregate, anonymized,
// never broken out by individual. The community-average-contribution
// line is Phase 23/`/contribution`'s own TODO to close, not this
// panel's — see src/lib/contribution.ts's getContributionCommunityAverage.
export async function getCommunitySnapshot(actor: Member, viewScope: DashboardViewScope = NO_VIEW_SCOPE) {
  const communityRow = await getCommunityRow(actor.communityId);

  // Branch health (docs/plans/development-plan.md's Phase 69) reads the same
  // cycle-scoped-plus-cycle-less shape Board's own cycleScope filter
  // established in Phase 67 — every task in the active view scope's own
  // cycle(s), plus cycle-less tasks (which aren't scoped to any
  // particular cycle, so always count). No general/this-cycle toggle
  // here, unlike activeMemberCount below — Branch health is this-cycle
  // (or this-aggregate-scope) only.
  // Closed events drop out of the aggregate view, but narrowing to one
  // specific event (closed or not) shows that event's own history.
  const includeClosed = viewScope.singleCycleId !== null;
  const [composition, activeTasks, isCoordHolder, openCycles] = await Promise.all([
    getCompositionBreakdown(actor, { cycleIds: viewScope.cycleIds, includeClosed }),
    db
      .select({ branchId: task.branchId, status: task.status, attentionLevel: task.attentionLevel })
      .from(task)
      .where(
        and(
          eq(task.communityId, actor.communityId),
          ne(task.status, "done"),
          includeClosed ? undefined : notInClosedEvent(task.cycleId),
          viewScope.cycleIds.length > 0
            ? or(inArray(task.cycleId, viewScope.cycleIds), isNull(task.cycleId))
            : isNull(task.cycleId),
        ),
      ),
    isCoordinationHolder(actor, null),
    communityRow.cyclesEnabled ? listOpenCycles(actor) : Promise.resolve([]),
  ]);

  // "General" — the union of distinct members declared Participation
  // `coming` across every currently-open cycle, available regardless of
  // the nav switcher's own state. Null (not zero) only when this
  // Community has no Participation concept at all (cycles off); once
  // cycles are on, zero currently-open cycles is a real, honest zero.
  const generalActiveMemberCount = !communityRow.cyclesEnabled
    ? null
    : openCycles.length === 0
      ? 0
      : (
          await db
            .selectDistinct({ memberId: participation.memberId })
            .from(participation)
            .where(
              and(
                inArray(
                  participation.cycleId,
                  openCycles.map((c) => c.id),
                ),
                eq(participation.status, "coming"),
              ),
            )
        ).length;

  // "This cycle" — only meaningful once the switcher is narrowed to one
  // specific cycle; simply unavailable (null, not guessed) while it's in
  // its "all active cycles" aggregate state.
  const thisCycleActiveMemberCount = viewScope.singleCycleId
    ? (
        await db
          .select({ memberId: participation.memberId })
          .from(participation)
          .where(and(eq(participation.cycleId, viewScope.singleCycleId), eq(participation.status, "coming")))
      ).length
    : null;

  // Tier/Branch composition itself now lives in getCompositionBreakdown
  // (src/lib/composition.ts) — extracted so Recruitment's pipeline view
  // (Phase 35) can reuse it without importing this module back.
  // branchSpread's own {id, name} rows double as the branch list for
  // Branch health below, rather than a second branch query.
  const branchHealth = composition.branchSpread.map((b) => {
    const inBranch = activeTasks.filter((t) => t.branchId === b.id);
    const counts = {
      // Not the ones only their holders know about yet.
      soft: inBranch.filter((t) => t.attentionLevel === "soft" && !isPrivateToHolders(t)).length,
      hard: inBranch.filter((t) => t.attentionLevel === "hard").length,
      escalated: inBranch.filter((t) => t.attentionLevel === "escalated").length,
    };
    return {
      id: b.id,
      name: b.name,
      status: deriveBranchHealthStatus(counts),
      // Real flag counts only for coordination-view holders — see
      // docs/spec.md's Branch health: "the same signal without
      // exposing a number nobody agreed to publish" split already
      // used for capacity visibility.
      counts: isCoordHolder ? counts : null,
    };
  });

  return {
    tierCounts: composition.tierCounts,
    branchSpread: composition.branchSpread,
    branchHealth,
    activeMemberCount: { general: generalActiveMemberCount, thisCycle: thisCycleActiveMemberCount },
  };
}
