import type { PersonRef } from "./avatars";
import { getGettingStarted } from "./getting-started";
import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { db } from "@/db";
import { cycle, participation, permissionGrant, task, taskAssignment } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { getCommunity } from "./settings/community";
import { isModuleEnabled } from "./modules";
import {
  isModuleOpenToEveryone,
  listGrantingTaskIds,
  listOpenModuleKeys,
  type PermissionModuleKey,
} from "./permissions";
import { notInClosedEvent } from "./cycles/open-filter";
import { isCoordinationHolder } from "./coordination";
import { getPersonalFeed } from "./dashboard";
import { getCurrentPhase } from "./profile-questions";
import { listOutstandingRequiredQuestions } from "./profile-questions";
import { getMyParticipation } from "./participation";
import { canInitiateCycle, listOpenCycles, resolveDefaultScopeSegment } from "./cycles";
import { listOpenAssemblies } from "./assemblies";
import { holdsGrants } from "./grant-pause";

type Member = typeof memberTable.$inferSelect;

// Maps a visibleModules key to the nav item that represents it
// (src/components/nav/nav-config.ts) — the one place this codebase
// translates between the two naming schemes, used both for auto-pin-
// by-task-holdership below and for a Phase's highlightModuleKey.
const MODULE_NAV_ITEM_KEY = {
  eventScheduling: "schedule",
  shifts: "shifts",
  recruitment: "recruitment",
  spatialPlanning: "spatial-planning",
  budget: "budget",
  conflictReports: "conflict-reports",
  feedback: "feedback",
  kitchen: "kitchen",
} as const;
export type VisibleModuleKey = keyof typeof MODULE_NAV_ITEM_KEY;

// The options a Phase's "highlight this module" picker offers — see
// src/app/(app)/participation/actions.ts's updatePhaseHighlightAction
// and PhaseDatesSection's own form. Every module-shaped nav item is
// offered generically; which ones actually make sense for a given
// Community is a judgment call for whoever's setting it, not something
// worth hardcoding here.
export const HIGHLIGHTABLE_MODULES: { key: VisibleModuleKey; label: string }[] = [
  { key: "recruitment", label: "Recruitment" },
  { key: "shifts", label: "Shifts" },
  { key: "budget", label: "Budget" },
  { key: "eventScheduling", label: "Programme" },
  { key: "spatialPlanning", label: "Spatial planning" },
  { key: "conflictReports", label: "Conflict reports" },
  { key: "feedback", label: "Feedback" },
  { key: "kitchen", label: "Kitchen" },
];

// A nav auto-pin is "you hold this module's work" — so it only counts a
// real, non-shadow hold on a granting task that is not in a closed event
// (a closed event is read-only; holding work there is no longer an action
// item). When the viewer has a specific event selected, only that event's
// pins show; community-wide (cycle-less) grants still show. Selecting a
// closed event therefore leaves only the community-wide pins, since
// notInClosedEvent drops that event's own tasks. The "active" aggregate
// view keeps the usual any-open-event behavior. This is a nav decoration
// signal only — never an authorization gate.
//
// Every module goes through this one grant join. For Shifts that means any
// holder of a shift_management task in scope pins, not only the one member
// resolveShiftManager picks, and whether or not that scope has a series yet.
type PinScope = "active" | { cycleId: string };

async function holdsGrantedTaskForPin(
  actor: Member,
  moduleKeys: PermissionModuleKey[],
  scope: PinScope,
) {
  const [holding] = await db
    .select({ id: task.id })
    .from(task)
    .innerJoin(permissionGrant, eq(permissionGrant.taskId, task.id))
    .innerJoin(taskAssignment, eq(taskAssignment.taskId, task.id))
    .where(
      and(
        eq(permissionGrant.communityId, actor.communityId),
        inArray(permissionGrant.moduleKey, moduleKeys),
        eq(task.communityId, actor.communityId),
        eq(taskAssignment.memberId, actor.id),
        eq(taskAssignment.isShadow, false),
        holdsGrants,
        notInClosedEvent(task.cycleId),
        scope === "active" ? undefined : or(isNull(task.cycleId), eq(task.cycleId, scope.cycleId)),
      ),
    )
    .limit(1);
  return Boolean(holding);
}

// The viewer's participation status on an event, as the switcher's status
// dot reads it: coming, maybe, not coming, or unknown (they haven't said).
export type ParticipationStatus = typeof participation.$inferSelect["status"];

export type NavContext = {
  memberName: string;
  /** The viewer as the sidebar's own circle draws them. */
  person: PersonRef;
  // Community branding for the sidebar wordmark/logo slot — see
  // design_handoff_conventions/README.md's Sidebar component. Either logo
  // null means "no logo set for that theme," not "still loading" — the
  // sidebar falls back to communityName when both are unset.
  communityName: string;
  communityLogoUrl: string | null;
  communityLogoUrlDark: string | null;
  // The two-center attention split (Communication Inbox vs the task
  // feed): the old single badgeCount split into two scoped counts so
  // each sidebar surface's badge reflects exactly its own center's
  // items — taskBadgeCount rides the Dashboard nav item (the home of
  // the task feed), communicationBadgeCount the Communication group
  // header (the Inbox). See nav-config.ts + AppShell.tsx.
  communicationBadgeCount: number;
  taskBadgeCount: number;
  // Open Assemblies this member still owes an answer to — rides the
  // Community group header, alongside the other two centers' badges.
  // Counted by isAwaitingMyAnswer, so it is strictly "voting is open and
  // you haven't finished answering", never "an Assembly exists": see
  // that function's comment for why a badge for every open Assembly
  // would work against spec.md's "no built-in urgent notification, on
  // purpose" rule, and get ignored inside a week.
  communityBadgeCount: number;
  isCoordinator: boolean;
  visibleModules: {
    eventScheduling: boolean;
    shifts: boolean;
    recruitment: boolean;
    spatialPlanning: boolean;
    budget: boolean;
    conflictReports: boolean;
    feedback: boolean;
    kitchen: boolean;
  };
  pinnedKeys: string[];
  // Raw member.pinnedModuleKeys, unfiltered — separate from pinnedKeys
  // (which also carries auto-pins) so the sidebar's pin-toggle button
  // can tell "manually pinned by this member" apart from "auto-pinned,
  // not independently toggleable here."
  manualPinnedKeys: string[];
  // Phase 47 — drives the community-wide banner in AppShell.tsx.
  onsiteModeEnabled: boolean;
  // Phase 54 — set by the (app) layout (not this function; see its own
  // call site), which is the one place that knows both the real member
  // and any active View-as target. Drives AppShell's persistent
  // "Viewing as..." banner. Every other field on this context is
  // already computed against whichever actor the layout passes in, so
  // when View-as is active the rest of the nav (badge count, pinned
  // items, module visibility) already renders exactly as the viewed
  // member would see it — this field is only here for the banner text
  // and the "End View-as" button.
  viewAs: { targetId: string; targetName: string } | null;
  // The getting-started checklist's progress, for the sidebar's progress box
  // (docs/plans/getting-started-plan.md §4). Null once every step is done,
  // which is what makes the box leave the shell: it can't be dismissed, only
  // finished.
  gettingStarted: { doneCount: number; totalCount: number; nextTitle: string; nextGroupTitle: string } | null;
  // The global cycle-switcher's own data (docs/plans/development-plan.md's
  // Phase 65) — CycleSwitcher.tsx renders from this directly rather
  // than fetching anything itself.
  cycleSwitcher: {
    hasAnyOpenCycle: boolean;
    // Each open cycle, with the *viewer's* participation status on it —
    // the nav switcher's status dot on each event's row.
    openCycles: { id: string; name: string; myStatus: ParticipationStatus }[];
    defaultScopeSegment: string;
    // Only set when defaultScopeSegment is a specific cycle id, not
    // "active" — that cycle might be closed (a valid, deliberate
    // default per Phase 65), so its name can't always be found in
    // openCycles above. Lets the switcher show a real name instead of
    // a generic fallback for the common "my last-viewed selection is a
    // now-closed cycle" case.
    defaultScopeName: string | null;
    canInitiateCycle: boolean;
  };
};

// Computed once per request (in the (app) shell layout) and handed to
// the Sidebar as plain props — everything here reuses each module's
// own existing holder/enablement checks rather than inventing new
// ones, so "who sees what pinned" always tracks the real authorization
// state instead of drifting into a second, nav-only notion of access.
export async function getNavContext(actor: Member): Promise<NavContext> {
  const community = await getCommunity(actor);
  const conflictTeamGrantingTaskIds = await listGrantingTaskIds(community.id, "conflict_team");
  // An open `conflict_team` makes the module configured even with no granting
  // task (D7). Keying this off grant existence alone — as this did — hid the
  // Conflict-reports nav item for exactly the Community that had opened the
  // team, leaving it able to file and handle reports with nowhere to go.
  const conflictTeamOpen = await isModuleOpenToEveryone(community.id, "conflict_team");

  const visibleModules = {
    eventScheduling: isModuleEnabled(community, "event_scheduling"),
    shifts: isModuleEnabled(community, "shifts"),
    recruitment: isModuleEnabled(community, "recruitment"),
    spatialPlanning: isModuleEnabled(community, "spatial_planning"),
    budget: isModuleEnabled(community, "budget"),
    conflictReports: conflictTeamGrantingTaskIds.length > 0 || conflictTeamOpen,
    feedback: community.postCycleFeedbackFormId !== null,
    kitchen: isModuleEnabled(community, "kitchen"),
  };

  // The Community's open modules, fetched once (docs/plans/archive/open-permissions-plan.md
  // D5). Two jobs, and both are about *not* doing work:
  //
  //  1. A pin means "you have outstanding work here". An open module has no
  //     such person — everyone can act, no one is on the hook — so an open
  //     module must not pin. Without this, Step 4's open-aware resolvers
  //     would have made every member's sidebar change identically, losing
  //     the signal for whoever is actually doing the work.
  //  2. The holder probes below are then skipped outright for an open
  //     module, so an open Community doesn't pay nine resolver queries per
  //     page load to compute pins nobody receives.
  const openModuleKeys = await listOpenModuleKeys(actor.communityId);
  const isOpen = (moduleKey: PermissionModuleKey) => openModuleKeys.has(moduleKey);

  const [
    isCoordinator,
    feed,
    openCycles,
    defaultScopeSegment,
    canInitiate,
    openAssemblies,
    myOpenStatusRows,
  ] = await Promise.all([
    // Coordination capability (drives coordinator-only nav visibility), kept
    // independent from pin scoping.
    isCoordinationHolder(actor, null),
    getPersonalFeed(actor),
    listOpenCycles(actor),
    resolveDefaultScopeSegment(actor),
    canInitiateCycle(actor),
    // The Community group's badge. One extra query pair (assemblies +
    // their per-member participation), and it's the same call the
    // /community hub page makes for its own listing — so the badge is
    // always exactly a count of what that page shows.
    listOpenAssemblies(actor),
    // The viewer's own status on every open event, for the switcher's status
    // dots — one query for all of them, and joined to `cycle` (rather than
    // keyed on listOpenCycles' result) so it runs in this batch instead of
    // after it, on every authenticated request.
    db
      .select({ cycleId: participation.cycleId, status: participation.status })
      .from(participation)
      .innerJoin(cycle, eq(cycle.id, participation.cycleId))
      .where(
        and(
          eq(participation.memberId, actor.id),
          eq(cycle.communityId, actor.communityId),
          isNull(cycle.closedAt),
        ),
      ),
  ]);

  const defaultScopeName =
    defaultScopeSegment === "active"
      ? null
      : ((await db.select({ name: cycle.name }).from(cycle).where(eq(cycle.id, defaultScopeSegment)))[0]?.name ?? null);

  // Auto-pins follow the selected event scope (the switcher's persisted
  // selection, already checked to be one of this community's events). A
  // specific event shows only held-task pins for that event, plus
  // community-wide (cycle-less) grants; "All active events" keeps the usual
  // any-open-event behavior. Closed-event holds never pin.
  const pinScope: PinScope = defaultScopeSegment === "active" ? "active" : { cycleId: defaultScopeSegment };
  // An open coordination module still satisfies isCoordinator (above) — it
  // just doesn't earn a pin, like every other open module.
  const coordinationIsOpen =
    isOpen("branch_coordination") || isOpen("community_coordination");
  const pinIf = (show: boolean, moduleKeys: PermissionModuleKey[]) =>
    show ? holdsGrantedTaskForPin(actor, moduleKeys, pinScope) : Promise.resolve(false);

  const [
    pinCoordination,
    pinConflict,
    pinFeedback,
    pinEvent,
    pinRecruitment,
    pinSpatial,
    pinBudget,
    pinShifts,
    pinKitchen,
  ] = await Promise.all([
    pinIf(!coordinationIsOpen, ["branch_coordination", "community_coordination"]),
    pinIf(visibleModules.conflictReports && !isOpen("conflict_team"), ["conflict_team"]),
    pinIf(visibleModules.feedback && !isOpen("feedback_review"), ["feedback_review"]),
    pinIf(visibleModules.eventScheduling && !isOpen("event_scheduling_owner"), ["event_scheduling_owner"]),
    pinIf(visibleModules.recruitment && !isOpen("recruitment"), ["recruitment"]),
    pinIf(visibleModules.spatialPlanning && !isOpen("spatial_planning"), ["spatial_planning"]),
    pinIf(visibleModules.budget && !isOpen("budget"), ["budget"]),
    pinIf(visibleModules.shifts && !isOpen("shift_management"), ["shift_management"]),
    pinIf(visibleModules.kitchen && !isOpen("kitchen"), ["kitchen"]),
  ]);

  const pinnedKeys: string[] = [];
  if (pinCoordination) pinnedKeys.push("coordination");
  if (visibleModules.conflictReports && pinConflict) pinnedKeys.push("conflict-reports");
  if (visibleModules.feedback && pinFeedback) pinnedKeys.push("feedback");
  if (visibleModules.eventScheduling && pinEvent) pinnedKeys.push("schedule");
  if (visibleModules.recruitment && pinRecruitment) pinnedKeys.push("recruitment");
  if (visibleModules.spatialPlanning && pinSpatial) pinnedKeys.push("spatial-planning");
  if (visibleModules.budget && pinBudget) pinnedKeys.push("budget");
  if (visibleModules.shifts && pinShifts) pinnedKeys.push("shifts");
  if (visibleModules.kitchen && pinKitchen) pinnedKeys.push("kitchen");

  // "While this Phase is current, pin its highlighted module for
  // everyone actually coming" — e.g. Recruitment during a Recruitment
  // phase so non-holders can still track progress and invite people;
  // Shifts once sign-ups matter, ahead of the event. Reuses
  // getCurrentPhase (src/lib/profile-questions/capacity.ts, already
  // established for Availability's phase-scoped question) rather than
  // a second "what's the current phase" resolution. Never bypasses
  // Community.modulesEnabled — only promotes an already-visible module.
  // Scoped like held-task pins: only for the selected event (or any open
  // event in the aggregate view), never for a closed event.
  const outstandingRequiredQuestions = await listOutstandingRequiredQuestions(actor);
  const gettingStarted = await getGettingStarted(actor);

  const currentPhase = await getCurrentPhase(actor.communityId);
  if (currentPhase?.highlightModuleKey) {
    const highlightKey = currentPhase.highlightModuleKey as VisibleModuleKey;
    const phaseCycleIsOpen = openCycles.some((c) => c.id === currentPhase.cycleId);
    const phaseMatchesScope =
      phaseCycleIsOpen && (pinScope === "active" || currentPhase.cycleId === pinScope.cycleId);
    if (phaseMatchesScope && highlightKey in MODULE_NAV_ITEM_KEY && visibleModules[highlightKey]) {
      const myParticipation = await getMyParticipation(actor, currentPhase.cycleId);
      if (myParticipation.status === "coming") {
        pinnedKeys.push(MODULE_NAV_ITEM_KEY[highlightKey]);
      }
    }
  }
  // Manual "pin this for me" overrides — validated for visibility by
  // the caller (src/components/nav/AppShell.tsx), since a stale key
  // (a disabled module, a coordinator-only item after losing that
  // status) should just silently drop rather than needing cleanup here.
  for (const key of actor.pinnedModuleKeys) {
    if (!pinnedKeys.includes(key)) pinnedKeys.push(key);
  }

  // "The count on communication should include everything that is
  // included in communication" — the six Inbox types (input rounds,
  // messages, feedback, nominations, date invites, scheduling polls).
  // Every one of them is carried on the feed itself (see
  // src/lib/dashboard.ts), so this sum can never drift from what
  // /communication actually shows.
  const communicationBadgeCount =
    feed.pendingNominations.length +
    feed.calendarEventInvites.length +
    feed.inboxUnansweredQuestions.length +
    feed.inboxVisibleMessages.length +
    (feed.inboxFeedbackOpen ? 1 : 0) +
    feed.inboxFeedbackReviewCount +
    feed.inboxPollsNeedingMe.length;

  // Required profile questions this member still owes a real answer to.
  // Folded into taskBadgeCount below (so it rides the Dashboard badge
  // rather than earning a nav item of its own) but computed separately,
  // because the Dashboard's own element needs the real number to say "N
  // questions" rather than a task-feed total. This is also what makes the
  // one-click "I'm coming" on the Dashboard/Community event cards safe to
  // offer as a single click: recording participation without walking
  // someone through that event's questions would otherwise drop required
  // information on the floor with nothing chasing it. See
  // listOutstandingRequiredQuestions for exactly what counts.
  // Everything else on the feed is task-side — "your held-task
  // obligations": check-ins, attention flags, join requests into tasks
  // you hold (person-initiated but answered on the task page, so it
  // lives here), module-holder upkeep, and the coordinator-facing
  // expired-nomination notices. Rides the Dashboard nav item.
  //
  // The six module needs-action lists contribute their **personal** items
  // only (docs/plans/archive/open-permissions-plan.md D12). A `shared` item — outstanding
  // for the Community because its module is open, which nobody in particular
  // opted into — is not one of *your* held-task obligations, and summing both
  // would multiply the badge for every member of an open Community while
  // meaning something different for each of them.
  const taskBadgeCount =
    outstandingRequiredQuestions.length +
    feed.pendingJoinRequests.length +
    feed.upcomingCheckins.length +
    feed.flaggedHeldTasks.length +
    feed.recruitmentNeedsAction.personal.length +
    feed.declinesToTell.personal.length +
    feed.placementInvites.length +
    feed.myLinkedPendingPlacements.length +
    feed.placementRevertNotices.length +
    feed.placementPendingReviews.length +
    feed.emergencyAccessActivity.length +
    feed.budgetNeedsAction.personal.length +
    feed.eventSchedulingNeedsAction.personal.length +
    feed.shiftCoordinatorNeedsAction.personal.length +
    feed.myShiftsNeedingCompletion.length +
    feed.conflictNeedsAction.personal.length +
    feed.tierRequestsToConfirm.length +
    feed.kitchenNeedsAction.personal.length +
    feed.contentDocumentNeedsAction.personal.length +
    // One line on the dashboard, however many didn't arrive.
    (feed.myFailedEmails.length > 0 ? 1 : 0) +
    feed.arrivalEmailsFailed.personal.length +
    feed.expiredNominations.length;

  // A member with no row on an event reads as "unknown", the same default
  // getMyParticipation gave.
  const statusByCycleId = new Map(myOpenStatusRows.map((r) => [r.cycleId, r.status]));

  return {
    gettingStarted: gettingStarted.next
      ? {
          doneCount: gettingStarted.doneCount,
          totalCount: gettingStarted.totalCount,
          nextTitle: gettingStarted.next.title,
          nextGroupTitle: gettingStarted.next.groupTitle,
        }
      : null,
    memberName: actor.name,
    person: { id: actor.id, name: actor.name, avatarColor: actor.avatarColor, avatarEmoji: actor.avatarEmoji },
    communityName: community.name,
    communityLogoUrl: community.logoUrl,
    communityLogoUrlDark: community.logoUrlDark,
    communicationBadgeCount,
    taskBadgeCount,
    communityBadgeCount: openAssemblies.filter((a) => a.needsMyAnswer).length,
    isCoordinator,
    visibleModules,
    pinnedKeys,
    manualPinnedKeys: actor.pinnedModuleKeys,
    onsiteModeEnabled: community.onsiteModeEnabled,
    viewAs: null,
    cycleSwitcher: {
      hasAnyOpenCycle: openCycles.length > 0,
      openCycles: openCycles.map((c) => ({
        id: c.id,
        name: c.name,
        myStatus: statusByCycleId.get(c.id) ?? "unknown",
      })),
      defaultScopeSegment,
      defaultScopeName,
      canInitiateCycle: canInitiate,
    },
  };
}
