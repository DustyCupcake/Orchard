import { and, arrayContains, eq, inArray, isNotNull, isNull, ne, notExists, or, type SQL } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { getTableColumns } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { periodText } from "../retention/periods";

// What a copy of somebody's data holds (docs/plans/data-privacy-plan.md §5.1).
//
// Every foreign key onto `member` is either read by a source here or named in
// NOT_EXPORTED with the reason. tests/data-export.test.ts asks the database for
// the list, so a table added next year fails there until somebody decides.
//
// Two kinds of source:
//
//   yours()  rows about the person, or that they wrote. Every column is either
//            exported or named in `leftOut`, and the same test holds it to that,
//            so a new column is a decision too rather than a leak or a gap.
//   did()    something they did to a shared record: started an event, settled a
//            request. Only enough to say what and when. The record itself is the
//            community's, and what they handled may be about somebody else.
//
// `admin` names the columns that the copy an administrator makes for somebody has
// too: only what the app already shows every member, with that person's name on
// it. Holding the Admins task is not a way to read sensitive answers, and making
// a copy must not become one. The test pins the list, so widening it is a decision.

export type AreaKey =
  | "profile"
  | "privacy"
  | "account"
  | "joining"
  | "tasks"
  | "events"
  | "calls"
  | "kitchen"
  | "money"
  | "decisions"
  | "writing"
  | "concerns"
  | "agents"
  | "records";

export const AREAS: readonly { key: AreaKey; title: string }[] = [
  { key: "profile", title: "Your profile" },
  { key: "privacy", title: "Consent, and who looked at your data" },
  { key: "account", title: "Signing in and notifications" },
  { key: "joining", title: "How you joined, and people you helped join" },
  { key: "tasks", title: "Tasks" },
  { key: "events", title: "Events, shifts and the site plan" },
  { key: "calls", title: "Calls and availability" },
  { key: "kitchen", title: "Kitchen" },
  { key: "money", title: "Money" },
  { key: "decisions", title: "Questions, forms and assemblies" },
  { key: "writing", title: "Messages, pages and files" },
  { key: "concerns", title: "Concerns you raised" },
  { key: "agents", title: "Connected agents" },
  { key: "records", title: "Community settings you changed" },
];

export type Source = {
  area: AreaKey;
  title: string;
  table: PgTable;
  /** The columns that point at the member. */
  by: readonly string[];
  where: (memberId: string) => SQL;
  columns: readonly string[];
  /** Columns holding ids with no foreign key to follow, and the table they name. */
  names?: Readonly<Record<string, string>>;
  /** Only on yours(): the columns not exported. */
  leftOut?: readonly string[];
  /** What an administrator's copy has of it. Nothing, unless named. */
  admin?: { columns: readonly string[]; where?: () => SQL };
};

type Key<T extends PgTable> = Extract<keyof T["$inferSelect"], string>;
type Options<T extends PgTable> = {
  names?: Partial<Record<Key<T>, string>>;
  admin?: { columns: readonly Key<T>[]; where?: () => SQL };
  /** For rows no foreign key leads to. Replaces the match on `by`. */
  where?: (memberId: string) => SQL;
};

function source<T extends PgTable>(
  area: AreaKey,
  title: string,
  table: T,
  by: readonly Key<T>[],
  columns: readonly Key<T>[],
  options: Options<T>,
): Source {
  const all = getTableColumns(table) as Record<string, PgColumn>;
  return {
    area,
    title,
    table,
    by,
    columns,
    names: options.names as Record<string, string> | undefined,
    where: options.where ?? ((memberId) => or(...by.map((k) => eq(all[k], memberId)))!),
    admin: options.admin,
  };
}

function yours<T extends PgTable>(
  area: AreaKey,
  title: string,
  table: T,
  by: readonly Key<T>[],
  columns: readonly Key<T>[],
  options: Options<T> & { leftOut?: readonly Key<T>[] } = {},
): Source {
  return { ...source(area, title, table, by, columns, options), leftOut: options.leftOut ?? [] };
}

const did = <T extends PgTable>(
  area: AreaKey,
  title: string,
  table: T,
  by: readonly Key<T>[],
  columns: readonly Key<T>[],
  options: Options<T> = {},
) => source(area, title, table, by, columns, options);

/** Their time as an applicant is stored under the arrival, not the member they became. */
const arrivals = (memberId: string) =>
  db.select({ id: s.admission.id }).from(s.admission).where(eq(s.admission.admittedMemberId, memberId));

/** The form responses of the application that made somebody a member: those have no submitter. */
const applicationResponses = (memberId: string) =>
  db.select({ id: s.admission.formResponseId }).from(s.admission).where(eq(s.admission.admittedMemberId, memberId));

export const SOURCES: readonly Source[] = [
  // ── Profile ────────────────────────────────────────────────────────────────
  yours("profile", "You", s.member, [], [
    "name", "avatarColor", "avatarEmoji", "tags", "tierIds", "joinedAt", "referredByMemberId", "contributionVisible",
    "timeZone", "dateDisplayMode", "pinnedModuleKeys", "emailNotificationsEnabled", "hideNotificationDetails",
    "hasCompletedOnboarding", "profileCompletedAt", "profileConfirmedAt", "gettingStartedShownAt", "lastViewedCycleId",
  ], {
    where: (id) => eq(s.member.id, id),
    admin: { columns: ["name", "avatarColor", "avatarEmoji"] },
    names: { tierIds: "tier", lastViewedCycleId: "cycle" },
    // The admission is in "How you joined"; nobody who left can ask for their own copy.
    leftOut: ["joinedViaAdmissionId", "leftAt"],
  }),
  yours("profile", "Contact details", s.contactMethod, ["memberId"], ["type", "value", "visibility", "isPrimary", "verifiedAt", "createdAt"], {
    admin: { columns: ["type", "value"], where: () => eq(s.contactMethod.visibility, "everyone") },
  }),
  yours("profile", "Answers to the community's questions", s.profileAnswer, ["memberId"], [
    "questionId", "status", "value", "cycleId", "answeredAt", "capacityVisibility", "shareWithAudience", "emergencyConsent",
  ], {
    // What /members/data shows every member (src/lib/member-data.ts), and no more.
    admin: {
      columns: ["questionId", "value"],
      where: () =>
        and(
          eq(s.profileAnswer.status, "answered"),
          isNull(s.profileAnswer.cycleId),
          inArray(
            s.profileAnswer.questionId,
            db
              .select({ id: s.profileQuestion.id })
              .from(s.profileQuestion)
              .where(
                and(
                  eq(s.profileQuestion.sensitive, false),
                  eq(s.profileQuestion.emergencyAccess, false),
                  eq(s.profileQuestion.feedsCapacitySignal, false),
                  eq(s.profileQuestion.scope, "once_ever"),
                  isNull(s.profileQuestion.archivedAt),
                ),
              ),
          ),
        )!,
    },
  }),
  yours("profile", "Languages", s.memberLanguage, ["memberId"], ["language", "level"]),
  yours("profile", "Working style", s.memberAxisValue, ["memberId"], ["axisId", "value"]),
  yours("profile", "Tiers you asked for", s.tierRequest, ["memberId"], ["tierId", "requestedAt", "decidedAt", "decidedBy", "decision"]),
  did("profile", "Members who joined through you", s.member, ["referredByMemberId"], ["name", "joinedAt"]),

  // ── Consent, and who looked ────────────────────────────────────────────────
  yours("privacy", "Consent you gave", s.consentRecord, ["memberId"], ["purposeId", "noticeVersion", "grantedAt", "withdrawnAt", "method"]),
  yours("privacy", "Times you agreed that a group may read an answer", s.profileAnswerRuleConsent, [], ["answerId", "grantedAt"], {
    where: (id) =>
      inArray(
        s.profileAnswerRuleConsent.answerId,
        db.select({ id: s.profileAnswer.id }).from(s.profileAnswer).where(eq(s.profileAnswer.memberId, id)),
      ),
    leftOut: ["ruleId"],
  }),
  yours("privacy", "Emergency access to your details", s.emergencyAccessLog, ["targetMemberId"], ["activatedBy", "explanation", "activatedAt"]),
  // Who it was is left out: the app doesn't tell the member, and the README says to ask.
  yours("privacy", "Times support looked at the app as you", s.viewAsLog, ["targetMemberId"], ["startedAt", "endedAt"], { leftOut: ["activatedBy"] }),
  yours("privacy", "Non-responses noted about you", s.engagementEvent, ["memberId"], ["kind", "taskId", "createdAt", "resolvedAt"]),
  did("privacy", "Emergency access you used", s.emergencyAccessLog, ["activatedBy"], ["targetMemberId", "explanation", "activatedAt"]),
  did("privacy", "Times you looked at the app as somebody else", s.viewAsLog, ["activatedBy"], ["targetMemberId", "startedAt", "endedAt"]),

  // ── Signing in and notifications ───────────────────────────────────────────
  yours("account", "How you sign in", s.memberIdentity, ["memberId"], ["provider", "providerSubject", "loginEmail", "createdAt"]),
  // tokenHash and the like are credentials: a copy must not be a way in.
  yours("account", "Where you are signed in", s.session, ["memberId"], ["createdAt", "expiresAt"], {
    leftOut: ["tokenHash", "viewingAsMemberId", "viewingAsStartedAt"],
  }),
  yours("account", "Setting up your account at the sign-in service", s.signInSetup, ["memberId"], [
    "status", "attempts", "lastError", "providerUserId", "createdAt", "updatedAt", "doneAt",
  ]),
  yours("account", "Sign-ins connected to you", s.unmatchedSignIn, ["linkedMemberId"], [
    "providerSubject", "loginEmail", "emailVerified", "nickname", "givenName", "firstSeenAt", "lastSeenAt", "resolution", "resolvedAt", "resolvedById",
  ], { leftOut: ["suggestedMemberId"] }),
  yours("account", "Devices that get notifications", s.pushSubscription, ["memberId"], ["label", "createdAt", "lastUsedAt", "lastError", "failureCount"], {
    leftOut: ["endpoint", "p256dh", "auth"],
  }),
  yours("account", "Notification choices", s.notificationPreference, ["memberId"], ["category", "channel", "enabled", "updatedAt"]),
  yours("account", "Emails sent to you", s.emailDelivery, ["memberId"], ["kind", "status", "attempts", "createdAt", "settledAt"], {
    where: (id) => or(eq(s.emailDelivery.memberId, id), inArray(s.emailDelivery.arrivalId, arrivals(id)))!,
    leftOut: ["arrivalId", "params", "nextAttemptAt", "dealtWithAt"],
  }),

  // ── Joining ────────────────────────────────────────────────────────────────
  // Not when the community check passed or the decision was recorded: a check
  // nobody raised a concern in passes exactly at its deadline, whose length every
  // member can read, so any other date says that somebody did.
  yours("joining", "Your admission", s.admission, ["admittedMemberId"], [
    "name", "email", "cycleId", "laneId", "route", "origin", "consentGivenAt", "applicationSubmittedAt", "interviewScheduledAt",
    "interviewHeldAt", "supportShortcutReachedAt", "waitlistedAt", "admittedAt", "declinedAt", "withdrawnAt", "createdAt",
    "declineToldAt", "declineTold", "declineSubject", "declineBody",
  ], {
    leftOut: [
      "checkPassedAt", "decisionRecordedAt", "token", "supportToken", "inviteId", "formResponseId", "requiredVerification", "requiredApplication", "requiredInterview", "requiredEvaluation",
      "reportsNeeded", "supportShortcutCount", "interviewPollId", "declineToldBy",
    ],
  }),
  yours("joining", "The decision on your application", s.recruitmentDecision, ["convertedMemberId"], ["resolution"], {
    leftOut: ["decidedAt", "formResponseId", "arrivalId", "ruleOutcome", "defaultResolution", "widerDiscussionDeadline", "accompanimentTaskId"],
  }),
  yours("joining", "What you agreed to when applying", s.recruitmentApplicationConsent, [], ["disclosure", "confirmedAt"], {
    where: (id) => inArray(s.recruitmentApplicationConsent.formResponseId, applicationResponses(id)),
    leftOut: ["formResponseId"],
  }),
  yours("joining", "The invite link you used", s.communityInvite, ["redeemedByMemberId"], ["createdBy", "cycleId", "createdAt", "redeemedAt", "consentAt", "consentDisclosure"], {
    // The inviter's label and marks are their own note about you, and aren't shown to you in the app.
    leftOut: ["token", "label", "inviterThinksGoodFit", "inviterKnowsPersonally", "expiresAt", "revokedAt", "awarenessConfirmedAt", "awarenessConfirmedBy"],
  }),
  yours("joining", "The email invitation you used", s.existingMemberInvite, ["redeemedByMemberId"], ["createdBy", "email", "name", "createdAt", "lastSentAt", "redeemedAt"], {
    leftOut: ["tokenHash", "expiresAt", "sendAttempts", "lastSendError", "revokedAt"],
  }),
  yours("joining", "Being accompanied", s.accompaniment, ["memberId"], [
    "startedAt", "endsOn", "endedAt", "askedForSomeoneElseAt", "sharesAxes", "sharesContribution", "sharesAnswers", "sharedWithMemberId", "sharedAt",
    "announcedHolderId",
  ], { leftOut: ["taskId", "arrivalId"] }),
  did("joining", "People you accompanied", s.accompaniment, ["announcedHolderId", "sharedWithMemberId"], ["memberId", "startedAt", "endedAt"]),
  yours("joining", "Offers to accompany people", s.accompanimentOffer, ["memberId"], ["cycleId", "capacity", "createdAt", "updatedAt"]),
  yours("joining", "Invite links you made", s.communityInvite, ["createdBy"], [
    "label", "cycleId", "inviterThinksGoodFit", "inviterKnowsPersonally", "createdAt", "expiresAt", "revokedAt", "redeemedAt", "redeemedByMemberId",
    "awarenessConfirmedAt",
  ], { leftOut: ["token", "awarenessConfirmedBy", "consentAt", "consentDisclosure"] }),
  yours("joining", "People you vouched for", s.admissionSupport, ["supporterId"], ["arrivalId", "knowsPersonally", "thinksGoodFit", "createdAt", "updatedAt"]),
  yours("joining", "Evaluations you wrote", s.evaluation, ["evaluatorId"], ["arrivalId", "recommendation", "notes", "filedAt"], { leftOut: ["formResponseId"] }),
  yours("joining", "Interviews you were asked to come to", s.interviewCompanion, ["memberId"], ["arrivalId", "status", "requestedAt", "answeredAt"]),
  yours("joining", "Your availability for interviews", s.recruitmentStandingAvailability, ["memberId"], ["availableSlots", "windowStart", "windowEnd", "updatedAt"]),
  yours("joining", "Being told about new applications", s.recruitmentSubscription, ["memberId"], ["active"]),
  yours("joining", "Applying together with somebody", s.recruitmentPair, ["requestedById", "secondMemberId"], [
    "cycleId", "requestedById", "secondMemberId", "status", "createdAt", "resolvedAt",
  ], { leftOut: ["token", "firstArrivalId", "secondArrivalId", "linkedByTeam", "sharedCallOfferedAt", "sharedCallAcceptedAt", "sharedCallDeclinedAt"] }),
  did("joining", "Email invitations you sent", s.existingMemberInvite, ["createdBy"], ["name", "createdAt"]),
  did("joining", "Invite links you confirmed the person knew about", s.communityInvite, ["awarenessConfirmedBy"], ["awarenessConfirmedAt"]),
  did("joining", "Messages to the community you answered", s.inquiry, ["claimedBy"], ["submittedAt", "claimedAt", "resolvedAt"]),
  did("joining", "Community checks you ended", s.communityCheck, ["endedById"], ["endedAt"]),
  did("joining", "Applicants you told about a decision", s.admission, ["declineToldBy"], ["declineToldAt"]),
  did("joining", "Sign-ins you dealt with", s.unmatchedSignIn, ["resolvedById"], ["resolvedAt"]),
  did("joining", "Tier requests you decided", s.tierRequest, ["decidedBy"], ["memberId", "tierId", "decision", "decidedAt"]),

  // ── Tasks ──────────────────────────────────────────────────────────────────
  yours("tasks", "Tasks you hold or follow", s.taskAssignment, ["memberId"], [
    "taskId", "isCoordinationSlot", "isShadow", "isOutgoing", "gateWaivedBy", "gateWaivedReason", "claimedAt", "lastConfirmedAt", "confirmationLapsedAt", "displacedAt",
  ], { admin: { columns: ["taskId", "isShadow"] }, leftOut: ["confirmationRemindedAt", "confirmationDueNotifiedAt"] }),
  yours("tasks", "Permissions you held through tasks", s.permissionHolding, ["memberId"], ["taskTitle", "moduleKeys", "claimedAt", "releasedAt"], { leftOut: ["taskId"] }),
  yours("tasks", "Permissions of yours that are paused", s.grantPause, ["memberId"], ["taskId", "pausedAt"], { leftOut: ["objectionId", "expiryRemindedAt"] }),
  yours("tasks", "Tasks you asked to join", s.taskJoinRequest, ["memberId"], ["taskId", "status", "declineReason", "requestedAt", "resolvedBy", "resolvedAt"]),
  yours("tasks", "Tasks you showed interest in", s.browseInterest, ["memberId"], ["taskId", "expressedAt", "reachedOut", "status"], { leftOut: ["objectionRoundId"] }),
  yours("tasks", "Tasks you were asked to take on", s.taskNomination, ["nominatedMemberId"], ["taskId", "nominatedBy", "message", "status", "respondByDeadline", "createdAt", "respondedAt"], {
    leftOut: ["remindedAt"],
  }),
  yours("tasks", "Tasks you asked somebody to take on", s.taskNomination, ["nominatedBy"], ["taskId", "nominatedMemberId", "message", "status", "respondByDeadline", "createdAt", "respondedAt"], {
    leftOut: ["remindedAt"],
  }),
  yours("tasks", "Tasks you were suggested for", s.taskSuggestion, ["memberId"], ["taskId", "reason", "createdAt", "dismissedAt"]),
  yours("tasks", "Tasks you proposed", s.taskProposal, ["submittedBy"], [
    "title", "description", "wantsToClaim", "suggestedMemberId", "suggestedMemberNote", "suggestedBranchId", "suggestedCycleId", "suggestedEffort",
    "suggestedTags", "suggestedCapacity", "suggestedCritical", "suggestedDueDate", "status", "declineReason", "activatedTaskId", "createdAt",
  ], { admin: { columns: ["title", "description", "suggestedMemberId", "suggestedMemberNote", "status", "declineReason"] }, leftOut: ["suggestedEffortMagnitude", "suggestedAxisValues", "createdViaTokenId"] }),
  did("tasks", "Proposed tasks that named you", s.taskProposal, ["suggestedMemberId"], ["title", "suggestedMemberNote", "submittedBy", "createdAt"], { admin: { columns: ["title", "suggestedMemberNote", "submittedBy"] } }),
  yours("tasks", "Comments you wrote on tasks", s.taskComment, ["memberId"], ["taskId", "body", "createdAt"], { admin: { columns: ["taskId", "body", "createdAt"] }, leftOut: ["createdViaTokenId"] }),
  yours("tasks", "People you endorsed", s.endorsement, ["endorsedBy"], ["browseInterestId", "createdAt"]),
  yours("tasks", "Links you added to tasks", s.taskResource, ["addedBy"], ["taskId", "label", "url", "tag", "createdAt"]),
  yours("tasks", "Notes you wrote on tasks", s.taskWikiRevision, ["editedBy"], ["taskId", "content", "editedAt"], { admin: { columns: ["taskId", "content", "editedAt"] } }),
  yours("tasks", "Times you asked a coordinator for help", s.coordinatorPing, ["requestedBy"], ["taskId", "createdAt", "resolvedAt"]),
  did("tasks", "Tasks you made", s.task, ["createdBy"], ["title", "description", "createdAt"]),
  did("tasks", "Milestones you added, proposed or completed", s.taskMilestone, ["createdBy", "proposedBy", "completedBy"], ["taskId", "label", "createdAt", "completedAt"]),
  did("tasks", "Requests to join you answered", s.taskJoinRequest, ["resolvedBy"], ["taskId", "memberId", "status", "resolvedAt"]),
  did("tasks", "Requirements you waived for somebody", s.taskAssignment, ["gateWaivedBy"], ["taskId", "memberId", "gateWaivedReason", "claimedAt"]),
  did("tasks", "Task packs you made", s.taskPack, ["createdBy"], ["name", "description", "createdAt"]),

  // ── Events ─────────────────────────────────────────────────────────────────
  yours("events", "Events you said you're coming to", s.participation, ["memberId"], [
    "cycleId", "status", "arrivalDate", "arrivalTime", "departureDate", "departureTime", "firstMeal", "lastMeal", "note", "updatedAt",
  ]),
  yours("events", "Shifts you signed up for", s.shiftSignup, ["memberId"], ["occurrenceId", "status", "signedUpAt"], { admin: { columns: ["occurrenceId"] }, leftOut: ["remindedAt"] }),
  yours("events", "Sessions you proposed", s.eventProposal, ["submittedBy"], [
    "cycleId", "host", "title", "description", "durationMinutes", "spaceNeeds", "preferredSlots", "status", "confirmedSlot", "publishedAt", "createdAt",
  ]),
  yours("events", "Sessions you're interested in", s.eventProposalInterest, ["memberId"], ["proposalId", "level", "createdAt", "updatedAt"]),
  yours("events", "Your calendar entries", s.calendarEvent, ["memberId"], [
    "title", "description", "cycleId", "shareTarget", "sharedBranchId", "dateType", "date", "relativeBasis", "relativeValue", "createdAt",
  ]),
  yours("events", "Calendar entries you were invited to", s.calendarEventInvite, ["memberId"], ["eventId", "status", "invitedBy", "invitedAt", "respondedAt"]),
  yours("events", "Where you'd like to sleep", s.spacePreference, ["memberId"], ["sleepArrangement", "vehicleDimensions", "groupWith", "sharingWith", "accessibilityNotes"], {
    names: { groupWith: "member", sharingWith: "member" },
  }),
  yours("events", "Places on the site plan you share", s.placementMember, ["memberId"], ["placementId", "status", "invitedBy", "invitedAt", "respondedAt"]),
  yours("events", "Changes of yours on the site plan that were undone", s.placementRevertNotice, ["recipientMemberId"], ["placementId", "revertedBy", "note", "createdAt", "acknowledgedAt"]),
  did("events", "Invitations you sent to a calendar entry", s.calendarEventInvite, ["invitedBy"], ["eventId", "memberId", "invitedAt"]),
  did("events", "People you invited to a place on the site plan", s.placementMember, ["invitedBy"], ["placementId", "memberId", "invitedAt"]),
  did("events", "Changes on the site plan you undid", s.placementRevertNotice, ["revertedBy"], ["placementId", "recipientMemberId", "note", "createdAt"]),
  did("events", "Changes you're making on the site plan", s.placement, ["pendingByMemberId"], ["label", "category", "pendingSince"]),
  did("events", "Clashes you pointed out in the programme", s.eventProposalConflictPing, ["createdBy"], ["proposalId", "createdAt"]),
  did("events", "Events you started or closed", s.cycle, ["startedBy", "closedBy"], ["name", "startedAt", "closedAt"]),
  did("events", "Shift series you made", s.shiftSeries, ["createdBy"], ["title", "description", "createdAt"]),
  did("events", "Site plans you made", s.plot, ["createdBy"], ["name", "createdAt"]),

  // ── Calls ──────────────────────────────────────────────────────────────────
  yours("calls", "When you said you're available", s.schedulingEntry, ["memberId"], ["pollId", "availableSlots", "updatedAt"], {
    where: (id) => or(eq(s.schedulingEntry.memberId, id), inArray(s.schedulingEntry.arrivalId, arrivals(id)))!,
    leftOut: ["arrivalId"],
  }),
  yours("calls", "Calls you were marked present or absent at", s.pollAttendance, ["memberId"], ["pollId", "attended", "recordedBy", "recordedAt"]),
  yours("calls", "Call summaries you read", s.callSummaryRead, ["memberId"], ["summaryId", "readAt"]),
  yours("calls", "Agenda items you added", s.callAgendaItem, ["addedBy"], ["pollId", "text", "createdAt"]),
  did("calls", "Calls you organised", s.schedulingPoll, ["organizedBy"], ["title", "createdAt"], { admin: { columns: ["title"] } }),
  did("calls", "Calls you settled a time for", s.schedulingPoll, ["confirmedBy"], ["title", "confirmedAt"]),
  did("calls", "Calls that had to suit you", s.schedulingPoll, [], ["title", "createdAt"], {
    where: (id) => arrayContains(s.schedulingPoll.requiredParticipantIds, [id]),
  }),
  did("calls", "Attendance you noted", s.pollAttendance, ["recordedBy"], ["pollId", "memberId", "attended", "recordedAt"]),

  // ── Kitchen ────────────────────────────────────────────────────────────────
  yours("kitchen", "Dishes you added", s.dish, ["addedBy"], ["mealId", "name", "description", "serves", "allergenFlags", "dietaryNote", "createdAt"], {
    leftOut: ["source", "sourceIdeaId", "recipeId", "recipeSyncedAt", "multiplier"],
  }),
  yours("kitchen", "Food ideas you suggested", s.foodIdea, ["suggestedBy"], [
    "menuPlanId", "kind", "title", "body", "status", "declinedReason", "serves", "allergenFlags", "dietaryNote", "createdAt",
  ], { leftOut: ["adoptedDishId"] }),
  yours("kitchen", "Recipes you suggested", s.recipe, ["suggestedBy"], [
    "title", "body", "serves", "allergenFlags", "dietaryNote", "status", "reviewedBy", "reviewedAt", "declineReason", "createdAt", "updatedAt",
  ]),
  yours("kitchen", "Ingredients of your dishes", s.dishIngredient, [], ["dishId", "name", "amount", "unit"], {
    where: (id) => inArray(s.dishIngredient.dishId, db.select({ id: s.dish.id }).from(s.dish).where(eq(s.dish.addedBy, id))),
    leftOut: ["sortOrder", "createdAt"],
  }),
  yours("kitchen", "Ingredients of your food ideas", s.foodIdeaIngredient, [], ["ideaId", "name", "amount", "unit"], {
    where: (id) => inArray(s.foodIdeaIngredient.ideaId, db.select({ id: s.foodIdea.id }).from(s.foodIdea).where(eq(s.foodIdea.suggestedBy, id))),
    leftOut: ["sortOrder", "createdAt"],
  }),
  yours("kitchen", "Ingredients of your recipes", s.recipeIngredient, [], ["recipeId", "name", "amount", "unit"], {
    where: (id) => inArray(s.recipeIngredient.recipeId, db.select({ id: s.recipe.id }).from(s.recipe).where(eq(s.recipe.suggestedBy, id))),
    leftOut: ["sortOrder", "createdAt"],
  }),
  yours("kitchen", "Comments you wrote on recipes", s.recipeComment, ["memberId"], ["recipeId", "body", "createdAt"]),
  yours("kitchen", "Recipes you liked", s.recipeYum, ["memberId"], ["recipeId", "createdAt"]),
  yours("kitchen", "Comments you wrote on meals", s.mealComment, ["memberId"], ["mealId", "body", "createdAt"]),
  did("kitchen", "Menus you made", s.menuPlan, ["createdBy"], ["title", "createdAt"]),
  did("kitchen", "Recipes you reviewed", s.recipe, ["reviewedBy"], ["title", "reviewedAt"]),

  // ── Money ──────────────────────────────────────────────────────────────────
  yours("money", "Expenses, contributions and debts", s.budgetEntry, ["memberId", "submittedBy", "lenderMemberId", "counterpartyMemberId"], [
    "kind", "amount", "status", "cycleId", "aboutCycleId", "memberId", "submittedBy", "counterpartyMemberId", "lenderMemberId", "lenderName", "payerParty",
    "payeeParty", "description", "occurredOn", "receipt", "receiptNote", "proposalId", "lineId", "confirmedBy", "confirmedAt", "decisionNote", "reimbursedAt",
    "asContribution", "flaggedAt", "flaggedBy", "flagNote", "createdAt",
  ], { leftOut: ["closesLine", "offsetId", "transferId", "reversesEntryId"] }),
  yours("money", "What you pledged", s.budgetPledge, ["memberId"], ["budgetCycleId", "amount", "createdAt", "updatedAt"]),
  yours("money", "Costs you don't share in", s.budgetOptOut, ["memberId"], ["budgetCycleId", "lineId", "entryId", "setBy", "createdAt"]),
  yours("money", "Budgets you share in", s.budgetSharer, ["memberId"], ["budgetCycleId", "included", "setBy", "setAt"]),
  yours("money", "Your votes on a budget", s.budgetVote, ["memberId"], ["budgetCycleId", "rankedProposalIds", "contributionSignal", "submittedAt"], {
    names: { rankedProposalIds: "budget_proposal" },
  }),
  yours("money", "Projects you asked money for", s.budgetProposal, ["submittedBy"], [
    "title", "description", "cycleId", "budgetCycleId", "eventCycleId", "branchId", "phaseId", "kind", "lineItems", "totalAmount",
    "requestedContributionPerMember", "expectedContributors", "loanBp", "status", "decidedBy", "decidedAt", "decisionNote", "approvedAmount", "submittedAt",
  ], { leftOut: ["planSnapshot"] }),
  yours("money", "Projects you backed", s.budgetProposalSupport, ["memberId"], ["proposalId", "createdAt"]),
  did("money", "Entries you confirmed or questioned", s.budgetEntry, ["confirmedBy", "flaggedBy"], ["kind", "description", "confirmedAt", "flaggedAt"]),
  did("money", "Entries you corrected", s.budgetEntryEdit, ["editedBy"], ["entryId", "editedAt"]),
  did("money", "Choices about sharing costs you made", s.budgetOptOut, ["setBy"], ["budgetCycleId", "memberId", "createdAt"]),
  did("money", "People you added to a budget or took out", s.budgetSharer, ["setBy"], ["budgetCycleId", "memberId", "included", "setAt"]),
  did("money", "Budgets you made or published", s.budgetCycle, ["createdBy", "publishedBy"], ["title", "createdAt", "publishedAt"]),
  did("money", "Budget lines you ticked off", s.budgetLine, ["doneBy"], ["label", "doneAt"]),
  did("money", "Projects you decided on", s.budgetProposal, ["decidedBy"], ["title", "status", "decidedAt"]),

  // ── Questions, forms and assemblies ────────────────────────────────────────
  yours("decisions", "Questions you asked", s.question, ["askedBy"], ["taskId", "text", "responseType", "options", "deadline", "createdAt"], {
    leftOut: ["multiline", "validation", "allowOther", "min", "max", "step", "priority", "roundId"],
  }),
  yours("decisions", "Questions you answered", s.questionResponse, ["memberId"], ["questionId", "value", "answeredAt"]),
  // Answered without a name, a form response has no submitter, so nobody can find it as yours.
  yours("decisions", "Forms you filled in", s.formResponse, ["submittedBy"], ["formId", "cycleId", "values", "submittedAt"], {
    where: (id) => or(eq(s.formResponse.submittedBy, id), inArray(s.formResponse.id, applicationResponses(id)))!,
  }),
  yours("decisions", "Your answers in assemblies", s.assemblyResponse, ["memberId"], ["assemblyQuestionId", "value", "answeredAt"]),
  did("decisions", "Assemblies you proposed", s.assembly, ["proposedBy"], ["title", "description", "createdAt"]),
  did("decisions", "Assembly questions you added", s.assemblyQuestion, ["addedBy"], ["assemblyId", "text", "createdAt"], { admin: { columns: ["assemblyId", "text"] } }),
  did("decisions", "Forms you made", s.form, ["createdBy"], ["title", "createdAt"]),

  // ── Messages, pages and files ──────────────────────────────────────────────
  yours("writing", "Messages you sent to members", s.outboundMessage, ["sentBy"], ["scope", "subject", "body", "sentAt"], { leftOut: ["scopeRef", "format"] }),
  yours("writing", "Pages you wrote or edited", s.wikiPageRevision, ["editedBy"], ["pageId", "content", "editedAt"], { admin: { columns: ["pageId", "content", "editedAt"] } }),
  did("writing", "Pages you started", s.wikiPage, ["createdBy"], ["title", "createdAt"]),
  did("writing", "Community texts whose draft you changed last", s.contentDocument, ["draftUpdatedBy"], ["key", "draftUpdatedAt"]),
  did("writing", "Community texts you published", s.contentVersion, ["publishedBy"], ["documentId", "number", "note", "publishedAt"]),
  did("writing", "Images you uploaded, or confirmed consent for", s.storedFile, ["createdBy", "consentConfirmedBy"], ["originalName", "purpose", "createdAt", "consentConfirmedAt"]),

  // ── Concerns ───────────────────────────────────────────────────────────────
  // The member's own only. What was raised about them is in NOT_EXPORTED.
  yours("concerns", "Conflicts you reported", s.conflictReport, ["reportedBy"], ["description", "createdAt"], {
    leftOut: ["acknowledgedBy", "acknowledgedAt", "resolvedAt", "resolutionNote", "escalated"], // In the next one.
  }),
  // The app hides a report from anyone kept out of it, whoever reported it.
  did("concerns", "How your conflict reports were taken up", s.conflictReport, ["reportedBy"], [
    "createdAt", "acknowledgedBy", "acknowledgedAt", "resolvedAt", "resolutionNote", "escalated",
  ], {
    where: (id) =>
      and(
        eq(s.conflictReport.reportedBy, id),
        isNotNull(s.conflictReport.acknowledgedAt),
        notExists(
          db
            .select({ id: s.conflictReportExclusion.id })
            .from(s.conflictReportExclusion)
            .where(and(eq(s.conflictReportExclusion.reportId, s.conflictReport.id), eq(s.conflictReportExclusion.memberId, id))),
        ),
      )!,
  }),
  yours("concerns", "Concerns you raised about somebody holding a task", s.holderObjection, ["raisedBy"], ["taskId", "holderMemberId", "kind", "reason", "raisedAt", "status", "routedTo", "outcome"], {
    // What the handlers wrote and did isn't shown to whoever raised it (listMyObjections).
    leftOut: ["conflictReportId", "roundId", "resolution", "resolvedBy", "resolvedAt", "pausedAt", "pausedBy", "pausedReason", "resumedAt", "resumedBy", "pauseExpiredAt"],
  }),
  yours("concerns", "Concerns you raised about somebody joining", s.communityCheckConcern, ["raisedById"], ["checkId", "note", "raisedAt"], {
    // How it ended isn't shown to whoever raised it either.
    leftOut: ["resolution", "resolvedAt", "resolvedById", "resolutionNote"],
  }),
  // The concern is somebody else's: only that you handled one, and what you wrote yourself.
  did("concerns", "Conflict reports you took on", s.conflictReport, ["acknowledgedBy"], ["acknowledgedAt"]),
  did("concerns", "People you kept out of a conflict report", s.conflictReportExclusion, ["addedBy"], ["addedAt"]),
  // Withdrawing your own is stored as resolving it, which isn't handling one.
  did("concerns", "Concerns about a task holder you settled", s.holderObjection, ["resolvedBy"], ["resolvedAt"], {
    where: (id) => and(eq(s.holderObjection.resolvedBy, id), ne(s.holderObjection.raisedBy, id))!,
  }),
  did("concerns", "Permissions you paused over a concern", s.holderObjection, ["pausedBy"], ["pausedAt"]),
  did("concerns", "Pauses you ended", s.holderObjection, ["resumedBy"], ["resumedAt"]),
  did("concerns", "Concerns about somebody joining you settled", s.communityCheckConcern, ["resolvedById"], ["resolvedAt"], {
    where: (id) => and(eq(s.communityCheckConcern.resolvedById, id), ne(s.communityCheckConcern.raisedById, id))!,
  }),
  did("concerns", "People you kept out of a concern", s.communityCheckConcernExclusion, ["addedById"], ["addedAt"]),
  did("concerns", "Times you agreed to let a concern go", s.communityCheckOverruleSupport, ["memberId"], ["note", "supportedAt"]),

  // ── Agents ─────────────────────────────────────────────────────────────────
  yours("agents", "Connections", s.agentToken, ["memberId"], ["label", "scopes", "createdAt", "expiresAt", "lastUsedAt", "revokedAt", "revokedBy", "acknowledgedNoticeVersion"], {
    leftOut: ["tokenHash", "prefix"],
  }),
  yours("agents", `What they did in the last ${periodText("agentCalls")}`, s.mcpCallLog, ["memberId"], ["tokenId", "tool", "isWrite", "outcome", "summary", "createdAt"], {
    leftOut: ["idempotencyKey", "result"],
  }),

  // ── Settings ───────────────────────────────────────────────────────────────
  did("records", "Settings you changed", s.settingsChange, ["actorId"], ["entity", "entityLabel", "action", "field", "oldValue", "newValue", "valuesWithheld", "changedAt"], { admin: { columns: ["entity", "entityLabel", "action", "field", "oldValue", "newValue", "valuesWithheld", "changedAt"] } }),
  did("records", "Changes to settings about you", s.settingsChange, [], ["actorId", "entity", "action", "field", "oldValue", "newValue", "changedAt"], {
    admin: { columns: ["actorId", "entity", "action", "field", "oldValue", "newValue", "changedAt"] },
    where: (id) => eq(s.settingsChange.entityId, id),
  }),
  did("records", "Permissions you opened to everyone", s.openPermissionGrant, ["openedBy"], ["moduleKey", "openedAt"]),
  did("records", "Times you turned the public site on or off", s.publicSite, ["liveChangedBy"], ["isLive", "liveChangedAt"]),
];

/**
 * References to a member that no copy reads. The person is told what kind of
 * thing is missing in words that are the same for everybody (LEFT_OUT_NOTES):
 * "1 record is held back" would tell somebody that a report names them, which
 * the app takes care never to do.
 */
export const NOT_EXPORTED: readonly { table: string; column: string; why: string }[] = [
  { table: "conflict_report_exclusion", column: "member_id", why: "A row means a conflict report exists that this person is kept out of" },
  { table: "holder_objection", column: "holder_member_id", why: "The holder is never told that somebody objected, or who" },
  { table: "community_check_concern_exclusion", column: "member_id", why: "A row means a concern exists that this person is kept out of" },
  { table: "community_check_concern_consent", column: "member_id", why: "Names the person behind somebody else's concern, and can be withdrawn" },
  { table: "unmatched_sign_in", column: "suggested_member_id", why: "Somebody else's sign-in, which only might be this member's" },
  { table: "session", column: "viewing_as_member_id", why: "The same visit is in view_as_log" },
];

/**
 * Ids of members, or of who they were while joining, that the database doesn't
 * know as references. The test lists every such column, so a new one is noticed.
 */
export const UNLINKED: Readonly<Record<string, string>> = {
  "admission.admitted_member_id": "Exported: Your admission",
  "admission.decline_told_by": "Exported: Applicants you told about a decision",
  "plot.created_by": "Exported: Site plans you made",
  "settings_change.entity_id": "Exported: Changes to settings about you",
  "scheduling_poll.required_participant_ids": "Exported: Calls that had to suit you",
  "scheduling_entry.arrival_id": "Exported: When you said you're available",
  "space_preference.group_with": "Their own is exported; others' naming them is in LEFT_OUT_NOTES",
  "space_preference.sharing_with": "Their own is exported; others' naming them is in LEFT_OUT_NOTES",
  "member.joined_via_admission_id": "The admission itself is exported",
};

/** Said in every copy, whether or not there is anything behind it. */
export const LEFT_OUT_NOTES: readonly string[] = [
  "Concerns, objections and conflict reports that somebody else raised. If any of them is about you, this copy can't tell you: it says the same to everybody, so that nobody is put at risk for speaking up. You can ask the community about it.",
  "What came of a concern you raised about somebody joining or holding a task, beyond what the app shows you.",
  "How the community reached its decision when you were joining: what other members wrote about you, such as evaluations, and the dates of each step. Ask the community if you want them.",
  "Who it was when somebody from support looked at the app as you. The community can look up the name.",
  "Where somebody else said they'd like to sleep near you or share with you.",
  "Messages you sent the community before you had an account, and form responses you sent without your name. Orchard doesn't connect them to you. If you wrote to the community, ask for the message.",
  "Login links and device keys, which would let whoever has this file act as you, and the address each login link was sent to. Orchard keeps no passwords.",
  "The images you uploaded.",
  "Server logs and backup copies.",
];
