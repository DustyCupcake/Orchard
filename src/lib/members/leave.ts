import { and, arrayContains, eq, gt, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { db, type Tx } from "@/db";
import * as s from "@/db/schema";
import type { FormField } from "../forms";
import { personFromApplication } from "../recruitment/admission";
import { deleteApplication, deleteArrival, forgetTask, isApplicationForm } from "../retention/applicants";

type Member = typeof s.member.$inferSelect;

/**
 * Leaving the community, and being erased when somebody asks for it: delete
 * what is about the person, keep what they did for the community, and take
 * their name off it.
 *
 * **Why the row survives.** Over a hundred columns point at a member, most of
 * them NOT NULL, and the settings history's `actor_id` exists precisely so
 * that "who changed this" has an answer. So the member's row stays as a
 * placeholder: `member.name` is what every screen renders, and overwriting it
 * takes the name off everything at once.
 *
 * **What is deleted** is about the person: how they sign in, contact details,
 * answers (also those behind a published figure: a person asking for their data
 * to go outranks an aggregate), how they joined, forms they filled in, consent,
 * notifications, where they'd like to sleep. So is whatever still lies ahead:
 * tasks go back to unclaimed, shifts and events that haven't started are
 * dropped, open requests to them end. Nobody else could undo those.
 *
 * **What is kept** is the community's own record: comments, notes, pages,
 * proposals, votes, money, and concerns about safety. Deleting those would put
 * holes in other people's history. Text that names somebody isn't searched.
 *
 * REFERENCES says which is which for every column, and tests/leave.test.ts
 * compares it with the database, so a new table can't be forgotten.
 */
export type Leaving = { releasedTasks: number; deletedAnswers: number; signInRevoked: boolean | null };

/** What becomes of each column that points at a member. */
export const REFERENCES: Readonly<Record<string, "deleted" | "cleared" | "ended" | "kept">> = {
  // About the person: the rows go.
  ...of("deleted", [
    "member_identity.member_id", "session.member_id", "sign_in_setup.member_id", "unmatched_sign_in.linked_member_id", "contact_method.member_id",
    "profile_answer.member_id", "member_axis_value.member_id", "member_language.member_id", "consent_record.member_id", "engagement_event.member_id",
    "push_subscription.member_id", "notification_preference.member_id", "email_delivery.member_id", "mcp_call_log.member_id",
    "browse_interest.member_id", "task_suggestion.member_id", "task_join_request.member_id", "space_preference.member_id", "placement_member.member_id",
    "placement_revert_notice.recipient_member_id", "calendar_event.member_id", "calendar_event_invite.member_id", "call_summary_read.member_id",
    "form_response.submitted_by", "existing_member_invite.redeemed_by_member_id", "recruitment_decision.converted_member_id",
    "recruitment_pair.second_member_id", "recruitment_standing_availability.member_id", "recruitment_subscription.member_id",
    "interview_companion.member_id", "accompaniment_offer.member_id",
  ]),
  // Somebody else's row that only mentions them.
  ...of("cleared", ["unmatched_sign_in.suggested_member_id", "session.viewing_as_member_id", "member.referred_by_member_id", "recruitment_pair.requested_by_id"]),
  // What lies ahead goes, what is over stays (see whatLiesAhead and the lines around it).
  ...of("ended", [
    "task_assignment.member_id", "task_nomination.nominated_member_id", "tier_request.member_id", "shift_signup.member_id", "participation.member_id",
    "scheduling_entry.member_id", "accompaniment.member_id", "community_invite.created_by", "community_invite.redeemed_by_member_id",
    "coordinator_ping.requested_by", "agent_token.member_id", "emergency_access_log.target_member_id",
    "budget_pledge.member_id", "permission_holding.member_id",
  ]),
  // What they did, under the placeholder.
  ...of("kept", [
    "accompaniment.announced_holder_id", "accompaniment.shared_with_member_id", "admission_support.supporter_id", "assembly.proposed_by",
    "assembly_question.added_by", "assembly_response.member_id", "budget_cycle.created_by", "budget_cycle.published_by", "calendar_event_invite.invited_by",
    "call_agenda_item.added_by", "community_check.ended_by_id", "community_invite.awareness_confirmed_by", "content_document.draft_updated_by",
    "content_version.published_by", "cycle.closed_by", "cycle.started_by", "dish.added_by", "endorsement.endorsed_by", "evaluation.evaluator_id",
    "event_proposal.submitted_by", "event_proposal_conflict_ping.created_by", "event_proposal_interest.member_id", "existing_member_invite.created_by",
    "food_idea.suggested_by", "form.created_by", "inquiry.claimed_by", "meal_comment.member_id", "menu_plan.created_by", "open_permission_grant.opened_by",
    "outbound_message.sent_by", "placement.pending_by_member_id", "placement_member.invited_by",
    "placement_revert_notice.reverted_by", "poll_attendance.member_id", "poll_attendance.recorded_by", "public_site.live_changed_by", "question.asked_by",
    "question_response.member_id", "recipe.reviewed_by", "recipe.suggested_by", "recipe_comment.member_id", "recipe_yum.member_id",
    "scheduling_poll.confirmed_by", "scheduling_poll.organized_by", "settings_change.actor_id", "shift_series.created_by", "stored_file.consent_confirmed_by",
    "stored_file.created_by", "task.created_by", "task_assignment.gate_waived_by", "task_comment.member_id", "task_join_request.resolved_by",
    "task_milestone.completed_by", "task_milestone.created_by", "task_milestone.proposed_by", "task_nomination.nominated_by", "task_pack.created_by",
    "task_proposal.submitted_by", "task_proposal.suggested_member_id", "task_resource.added_by", "task_wiki_revision.edited_by", "tier_request.decided_by",
    "unmatched_sign_in.resolved_by_id", "wiki_page.created_by", "wiki_page_revision.edited_by",
    // Money has to add up, and may have to be kept by law.
    "budget_entry.confirmed_by", "budget_entry.counterparty_member_id", "budget_entry.flagged_by", "budget_entry.lender_member_id", "budget_entry.member_id",
    "budget_entry.submitted_by", "budget_entry_edit.edited_by", "budget_line.done_by", "budget_opt_out.member_id", "budget_opt_out.set_by",
    "budget_proposal.decided_by", "budget_proposal.submitted_by", "budget_proposal_support.member_id", "budget_sharer.member_id",
    "budget_sharer.set_by", "budget_vote.member_id",
    // Concerns, and who used a power over somebody: other people's safety.
    "community_check_concern.raised_by_id", "community_check_concern.resolved_by_id", "community_check_concern_consent.member_id",
    "community_check_concern_exclusion.added_by_id", "community_check_concern_exclusion.member_id", "community_check_overrule_support.member_id",
    "conflict_report.acknowledged_by", "conflict_report.reported_by", "conflict_report_exclusion.added_by", "conflict_report_exclusion.member_id",
    "grant_pause.member_id", "holder_objection.holder_member_id", "holder_objection.paused_by", "holder_objection.raised_by", "holder_objection.resolved_by",
    "holder_objection.resumed_by", "emergency_access_log.activated_by", "view_as_log.activated_by", "view_as_log.target_member_id",
  ]),
};

function of<T extends string>(what: T, columns: string[]): Record<string, T> {
  return Object.fromEntries(columns.map((c) => [c, what]));
}

/**
 * A member leaving by themselves. The actor is the member: there is no target
 * parameter, because a leave function that takes a second id is one missing
 * check away from letting anybody remove anybody. An administrator acting on a
 * request goes through src/lib/members/erase.ts, which has its own check.
 */
export async function leaveCommunity(actor: Member, opts: { keepName: boolean }): Promise<Leaving> {
  return removePerson(actor.id, opts);
}

/** Not for calling directly: it checks nothing. Use leaveCommunity or erasePerson. */
export async function removePerson(memberId: string, opts: { keepName: boolean }): Promise<Leaving> {
  const { revokeSignIn, ...done } = await db.transaction((tx) => removePersonIn(tx, memberId, opts));
  return { ...done, signInRevoked: await revokeSignIn() };
}

export type Removed = Omit<Leaving, "signInRevoked"> & { revokeSignIn: () => Promise<boolean | null> };

/**
 * The same inside a transaction of the caller's, who calls `revokeSignIn` once it has committed: taking
 * the role back at the provider (docs/plans/admission-flow.md §6a) can't be undone, so doing it first
 * would lock out somebody whose leaving then failed. Best-effort and reported, since a provider that is
 * down must not stop anybody leaving.
 */
export async function removePersonIn(tx: Tx, memberId: string, opts: { keepName: boolean }): Promise<Removed> {
  const [target] = await tx.select().from(s.member).where(eq(s.member.id, memberId)).for("update");
  const [identity] = await tx
    .select({ sub: s.memberIdentity.providerSubject })
    .from(s.memberIdentity)
    .where(and(eq(s.memberIdentity.memberId, memberId), eq(s.memberIdentity.provider, "oidc")));
  const now = new Date();
  const pseudonym = placeholderName(target.id);
  const addresses = await addressesOf(tx, target.id);

  const releasedTasks = await releaseAllTaskHoldings(tx, target);
  await whatLiesAhead(tx, target.id, now);
  await howTheyJoined(tx, target.id);
  const deletedAnswers = await aboutThePerson(tx, target, addresses);
  await tokensFor(tx, target.id, addresses);
  if (!opts.keepName) await nameElsewhere(tx, target, pseudonym);
  await scrubAddresses(tx, target.communityId, addresses);

  await tx
    .update(s.member)
    .set({
      leftAt: target.leftAt ?? now,
      name: opts.keepName ? target.name : pseudonym,
      avatarColor: null,
      avatarEmoji: null,
      // Tiers open doors and tags are how people are found: both end here.
      tierIds: [],
      tags: [],
      referredByMemberId: null,
      contributionVisible: false,
      pinnedModuleKeys: [],
      emailNotificationsEnabled: false,
      dateDisplayMode: null,
      timeZone: null,
      joinedViaAdmissionId: null,
      lastViewedCycleId: null,
    })
    .where(eq(s.member.id, target.id));
  const revokeSignIn = async () => {
    const { revokeSignInOnLeave } = await import("../sign-in/provision");
    return revokeSignInOnLeave(target, identity?.sub ?? null);
  };
  return { releasedTasks, deletedAnswers, revokeSignIn };
}

/** SQL: this text has the address in it, and not as part of a longer one. */
export function mentionsAddress(text: SQL | SQL.Aliased | Parameters<typeof sql>[1], address: string): SQL {
  const pattern = `(^|[^a-z0-9._%+-])${address.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9-]|\\.[a-z0-9])`;
  return sql`lower(${text}::text) ~ ${pattern}`;
}

/** Every address we know them by, in lower case. */
export async function addressesOf(tx: Tx | typeof db, memberId: string): Promise<string[]> {
  const found = [
    ...(await tx.select({ a: s.memberIdentity.loginEmail }).from(s.memberIdentity).where(eq(s.memberIdentity.memberId, memberId))),
    ...(await tx.select({ a: s.contactMethod.value }).from(s.contactMethod).where(and(eq(s.contactMethod.memberId, memberId), eq(s.contactMethod.type, "email")))),
    ...(await tx.select({ a: s.admission.email }).from(s.admission).where(eq(s.admission.admittedMemberId, memberId))),
  ];
  return [...new Set(found.map((r) => r.a.trim().toLowerCase()).filter(Boolean))];
}

/** Open requests, plans and places: nobody else could take these back for them. */
async function whatLiesAhead(tx: Tx, id: string, now: Date) {
  const today = now.toISOString().slice(0, 10);
  const later = tx.select({ id: s.shiftOccurrence.id }).from(s.shiftOccurrence).where(gt(s.shiftOccurrence.startsAt, now));
  await tx.delete(s.shiftSignup).where(and(eq(s.shiftSignup.memberId, id), inArray(s.shiftSignup.occurrenceId, later)));
  // An event that has begun keeps them: meals, places and shared costs were counted with them in it.
  const notBegun = tx
    .select({ id: s.cycle.id })
    .from(s.cycle)
    .where(and(ne(s.cycle.status, "archived"), or(isNull(s.cycle.startDate), gt(s.cycle.startDate, today))));
  await tx
    .update(s.participation)
    .set({ status: "not_coming", arrivalDate: null, departureDate: null, arrivalTime: null, departureTime: null, firstMeal: null, lastMeal: null, updatedAt: now })
    .where(and(eq(s.participation.memberId, id), inArray(s.participation.cycleId, notBegun)));
  // Money offered for something they won't be at. An event under way was planned with it.
  const budgets = tx.select({ id: s.budgetCycle.id }).from(s.budgetCycle).where(inArray(s.budgetCycle.cycleId, notBegun));
  await tx.delete(s.budgetPledge).where(and(eq(s.budgetPledge.memberId, id), inArray(s.budgetPledge.budgetCycleId, budgets)));
  await tx.update(s.participation).set({ note: null }).where(eq(s.participation.memberId, id));

  await tx
    .update(s.taskNomination)
    .set({ status: "expired", respondedAt: now })
    .where(and(eq(s.taskNomination.nominatedMemberId, id), eq(s.taskNomination.status, "pending")));
  // A decided request stays as the record of who confirmed whom.
  await tx.delete(s.tierRequest).where(and(eq(s.tierRequest.memberId, id), isNull(s.tierRequest.decidedAt)));
  await tx.update(s.coordinatorPing).set({ resolvedAt: now }).where(and(eq(s.coordinatorPing.requestedBy, id), isNull(s.coordinatorPing.resolvedAt)));
  // An invite link is a personal one: nobody is left to answer for it.
  await tx
    .update(s.communityInvite)
    .set({ revokedAt: now })
    .where(and(eq(s.communityInvite.createdBy, id), isNull(s.communityInvite.redeemedAt), isNull(s.communityInvite.revokedAt)));
  // Revoked, not deleted, so the community still sees that an agent was connected. Its label is the member's own words.
  await tx.update(s.agentToken).set({ revokedAt: now, revokedBy: "left" }).where(and(eq(s.agentToken.memberId, id), isNull(s.agentToken.revokedAt)));
  await tx.update(s.agentToken).set({ label: "Connection" }).where(eq(s.agentToken.memberId, id));

  const undecided = tx.select({ id: s.schedulingPoll.id }).from(s.schedulingPoll).where(isNull(s.schedulingPoll.confirmedAt));
  await tx.delete(s.schedulingEntry).where(and(eq(s.schedulingEntry.memberId, id), inArray(s.schedulingEntry.pollId, undecided)));
  // A call that had to suit them could otherwise never be settled.
  await tx
    .update(s.schedulingPoll)
    .set({ requiredParticipantIds: sql`array_remove(${s.schedulingPoll.requiredParticipantIds}, ${id}::uuid)` })
    .where(and(arrayContains(s.schedulingPoll.requiredParticipantIds, [id]), isNull(s.schedulingPoll.confirmedAt)));
}

async function howTheyJoined(tx: Tx, id: string) {
  // The task is named after them, and describes them.
  for (const a of await tx.select().from(s.accompaniment).where(eq(s.accompaniment.memberId, id))) {
    await forgetTask(tx, a.taskId, "Accompany somebody who has left");
    if (a.endedAt) continue;
    await tx.update(s.accompaniment).set({ endedAt: new Date() }).where(eq(s.accompaniment.id, a.id));
    await tx
      .update(s.task)
      .set({ status: "done", statusChangedAt: new Date(), attentionLevel: "ok", nextCheckinAt: null })
      .where(and(eq(s.task.id, a.taskId), ne(s.task.status, "done")));
  }
  for (const arrival of await tx.select().from(s.admission).where(eq(s.admission.admittedMemberId, id)).for("update")) await deleteArrival(tx, arrival);
  await tx.delete(s.recruitmentDecision).where(eq(s.recruitmentDecision.convertedMemberId, id));
  // Two people who come together, one of them this member. Where they only linked two others, the pair stays.
  await tx
    .delete(s.recruitmentPair)
    .where(or(eq(s.recruitmentPair.secondMemberId, id), and(eq(s.recruitmentPair.requestedById, id), isNull(s.recruitmentPair.firstArrivalId))));
  await tx.update(s.recruitmentPair).set({ requestedById: null }).where(eq(s.recruitmentPair.requestedById, id));
  // The link stays as used; the inviter's note about who it was for goes.
  await tx.update(s.communityInvite).set({ label: null }).where(eq(s.communityInvite.redeemedByMemberId, id));
  await tx.delete(s.existingMemberInvite).where(eq(s.existingMemberInvite.redeemedByMemberId, id));
  for (const t of [s.recruitmentStandingAvailability, s.recruitmentSubscription, s.interviewCompanion, s.accompanimentOffer]) {
    await tx.delete(t).where(eq(t.memberId, id));
  }
  await tx.delete(s.unmatchedSignIn).where(eq(s.unmatchedSignIn.linkedMemberId, id));
  await tx.update(s.unmatchedSignIn).set({ suggestedMemberId: null }).where(eq(s.unmatchedSignIn.suggestedMemberId, id));
}

async function aboutThePerson(tx: Tx, { id, name }: Member, addresses: string[]): Promise<number> {
  // Each answer's consents go with it (they cascade).
  const answers = await tx.delete(s.profileAnswer).where(eq(s.profileAnswer.memberId, id)).returning({ id: s.profileAnswer.id });

  const interests = tx.select({ id: s.browseInterest.id }).from(s.browseInterest).where(eq(s.browseInterest.memberId, id));
  await tx.delete(s.endorsement).where(inArray(s.endorsement.browseInterestId, interests));
  const events = tx.select({ id: s.calendarEvent.id }).from(s.calendarEvent).where(eq(s.calendarEvent.memberId, id));
  await tx.delete(s.calendarEventInvite).where(inArray(s.calendarEventInvite.eventId, events));
  await tx.update(s.session).set({ viewingAsMemberId: null, viewingAsStartedAt: null }).where(eq(s.session.viewingAsMemberId, id));

  for (const t of [
    s.memberIdentity, s.session, s.signInSetup, s.contactMethod, s.memberAxisValue, s.memberLanguage, s.consentRecord, s.engagementEvent,
    s.pushSubscription, s.notificationPreference, s.emailDelivery, s.mcpCallLog, s.browseInterest, s.taskSuggestion, s.taskJoinRequest,
    s.spacePreference, s.placementMember, s.calendarEventInvite, s.calendarEvent, s.callSummaryRead,
  ]) {
    await tx.delete(t).where(eq(t.memberId, id));
  }
  await tx.delete(s.placementRevertNotice).where(eq(s.placementRevertNotice.recipientMemberId, id));
  await filledIn(tx, id, name, addresses);

  // Others who wanted to be near them, or share with them.
  await tx
    .update(s.spacePreference)
    .set({
      groupWith: sql`array_remove(${s.spacePreference.groupWith}, ${id}::uuid)`,
      sharingWith: sql`array_remove(${s.spacePreference.sharingWith}, ${id}::uuid)`,
    })
    .where(or(arrayContains(s.spacePreference.groupWith, [id]), arrayContains(s.spacePreference.sharingWith, [id])));
  // Who opened their emergency details stays until its own period ends; the reason can say how they were.
  await tx.update(s.emergencyAccessLog).set({ explanation: "" }).where(eq(s.emergencyAccessLog.targetMemberId, id));
  return answers.length;
}

/**
 * Forms sent while signed in. A member can type in somebody else's application: that one is the other
 * person's, and stays without saying who sent it.
 */
async function filledIn(tx: Tx, id: string, name: string, addresses: string[]) {
  const theirs = (person: { name: string; email: string }) =>
    addresses.includes(person.email.trim().toLowerCase()) || person.name.trim().toLowerCase() === name.trim().toLowerCase();
  const sent = await tx
    .select({ id: s.formResponse.id, values: s.formResponse.values, fields: s.form.fields, applies: sql<boolean>`${isApplicationForm(tx)}` })
    .from(s.formResponse)
    .innerJoin(s.form, eq(s.form.id, s.formResponse.formId))
    .where(eq(s.formResponse.submittedBy, id));
  for (const r of sent) {
    const [arrival] = await tx.select().from(s.admission).where(eq(s.admission.formResponseId, r.id)).for("update");
    const person = arrival ?? (r.applies ? personFromApplication(r.fields as FormField[], r.values as Record<string, unknown>) : null);
    if (person && (arrival?.admittedMemberId || !theirs(person))) {
      await tx.update(s.formResponse).set({ submittedBy: null }).where(eq(s.formResponse.id, r.id));
      continue;
    }
    if (arrival) await deleteArrival(tx, arrival);
    await deleteApplication(tx, r.id);
  }
}

/** Links that would still let somebody in, or act for them. */
async function tokensFor(tx: Tx, id: string, addresses: string[]) {
  if (addresses.length > 0) await tx.delete(s.magicLinkToken).where(inArray(sql`lower(${s.magicLinkToken.email})`, addresses));
  await tx.delete(s.actionToken).where(sql`${s.actionToken.payload}::text like ${`%${id}%`}`);
}

/** Where their name was copied to, instead of looked up. */
async function nameElsewhere(tx: Tx, target: Member, pseudonym: string) {
  const { name, id, communityId } = target;
  const log = s.settingsChange;
  await tx
    .update(log)
    .set({ entityLabel: pseudonym })
    .where(and(eq(log.communityId, communityId), inArray(log.entity, ["member_data", "member_sign_in"]), // By name only where no id says who it was: two members can have the same name.
        or(eq(log.entityId, id), and(isNull(log.entityId), eq(log.entityLabel, name)))));
  // "Laptop (Ada)": src/lib/agents/tokens.ts.
  const tokens = tx.select({ id: s.agentToken.id }).from(s.agentToken).where(eq(s.agentToken.memberId, id));
  await tx
    .update(log)
    .set({ entityLabel: `Connection (${pseudonym})` })
    .where(and(eq(log.communityId, communityId), eq(log.entity, "agent_access"), inArray(log.entityId, tokens)));
  await tx.update(s.eventProposal).set({ host: pseudonym }).where(and(eq(s.eventProposal.submittedBy, id), eq(s.eventProposal.host, name)));
}

/** The settings history notes the address of a sign-in that was linked or a member who was invited. */
export async function scrubAddresses(tx: Tx, communityId: string, addresses: string[]) {
  const log = s.settingsChange;
  const gone = JSON.stringify("An address that was deleted");
  for (const address of addresses) {
    const has = (column: typeof log.oldValue | typeof log.newValue) => mentionsAddress(column, address);
    const people = and(eq(log.communityId, communityId), inArray(log.entity, ["member_data", "member_sign_in", "existing_member_invite", "bulk_member_import"]));
    await tx.update(log).set({ oldValue: sql`${gone}::jsonb` }).where(and(people, has(log.oldValue)));
    await tx.update(log).set({ newValue: sql`${gone}::jsonb` }).where(and(people, has(log.newValue)));
  }
}

/**
 * Release every task this member holds the way the screens do, so that a task
 * is left unclaimed and not claimed by nobody.
 */
async function releaseAllTaskHoldings(tx: Tx, target: Member): Promise<number> {
  const { releaseAssignmentInTx } = await import("../tasks/lifecycle");
  const holdings = await tx
    .select({ taskId: s.taskAssignment.taskId, status: s.task.status })
    .from(s.taskAssignment)
    .innerJoin(s.task, eq(s.task.id, s.taskAssignment.taskId))
    // A finished task keeps who did it.
    .where(and(eq(s.taskAssignment.memberId, target.id), ne(s.task.status, "done")));
  for (const h of holdings) {
    // Somebody shadowing a task nobody holds: there is nothing to release, only a place to give up.
    if (h.status === "unclaimed") await tx.delete(s.taskAssignment).where(and(eq(s.taskAssignment.taskId, h.taskId), eq(s.taskAssignment.memberId, target.id)));
    else await releaseAssignmentInTx(tx, h.taskId, target.communityId, target.id);
  }
  // What a finished task granted ends too (grant-pause.ts); this is the log of it.
  await tx.update(s.permissionHolding).set({ releasedAt: new Date() }).where(and(eq(s.permissionHolding.memberId, target.id), isNull(s.permissionHolding.releasedAt)));
  return holdings.length;
}

/**
 * From the id and not a counter: "Former member 3" could be matched to the
 * third person who left.
 */
function placeholderName(memberId: string): string {
  return `Former member ${memberId.slice(0, 4)}`;
}

export function hasLeft(member: Pick<Member, "leftAt">): boolean {
  return member.leftAt !== null;
}
