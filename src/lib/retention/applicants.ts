import { and, arrayContains, eq, exists, inArray, isNotNull, isNull, lt, notExists, or } from "drizzle-orm";
import { db, type Tx } from "@/db";
import * as s from "@/db/schema";
import type { FormField } from "../forms";
import { personFromApplication } from "../recruitment/admission";

/** What a call or its tasks are called once the person they were about is gone. */
const INTERVIEW = "Interview with somebody who applied";
const TASK_TITLES: Record<string, string> = {
  facilitate: `Facilitate "${INTERVIEW}"`,
  summary: `Take notes & publish the summary for "${INTERVIEW}"`,
};

/**
 * The interview was a call like any other, so who organised and attended it
 * stays. What goes is what it says about the person: their name, the times they
 * gave, the agenda, the summary, and what was noted on its two tasks. In a call shared by two applicants the notes
 * are about both, so they go with the first of them.
 */
async function forgetInterview(tx: Tx, pollId: string, arrivalId: string) {
  const [poll] = await tx.select().from(s.schedulingPoll).where(eq(s.schedulingPoll.id, pollId)).for("update");
  if (!poll) return;
  await tx.delete(s.schedulingEntry).where(and(eq(s.schedulingEntry.pollId, pollId), eq(s.schedulingEntry.arrivalId, arrivalId)));
  await tx.delete(s.callAgendaItem).where(eq(s.callAgendaItem.pollId, pollId));
  const summaries = tx.select({ id: s.callSummary.id }).from(s.callSummary).where(eq(s.callSummary.pollId, pollId));
  await tx.delete(s.callSummaryRead).where(inArray(s.callSummaryRead.summaryId, summaries));
  await tx.delete(s.callSummary).where(eq(s.callSummary.pollId, pollId));

  const others = await tx.select({ id: s.admission.id, name: s.admission.name }).from(s.admission).where(eq(s.admission.interviewPollId, pollId));
  const title = others.length > 0 ? `Interview: ${others.map((o) => o.name).join(" and ")}` : INTERVIEW;
  await tx
    .update(s.schedulingPoll)
    .set({ title, requiredParticipantIds: poll.requiredParticipantIds.filter((id) => id !== arrivalId) })
    .where(eq(s.schedulingPoll.id, pollId));
  for (const t of await tx.select({ id: s.task.id, role: s.task.sourcePollRole }).from(s.task).where(eq(s.task.sourcePollId, pollId))) {
    // "Take notes" is one of them, so its notes are about the person.
    await forgetTask(tx, t.id, (t.role && TASK_TITLES[t.role]) ?? INTERVIEW);
  }
}

/** A task made about one person: it stays as something somebody did, without what it says about them. */
export async function forgetTask(tx: Tx, taskId: string, title: string) {
  await tx.delete(s.taskComment).where(eq(s.taskComment.taskId, taskId));
  await tx.delete(s.taskWikiRevision).where(eq(s.taskWikiRevision.taskId, taskId));
  await tx.delete(s.taskResource).where(eq(s.taskResource.taskId, taskId));
  await tx.update(s.task).set({ title, description: "" }).where(eq(s.task.id, taskId));
}

/** What hangs off an application, and the application. */
export async function deleteApplication(tx: Tx, response: string) {
  await tx.delete(s.evaluation).where(eq(s.evaluation.formResponseId, response));
  await tx.delete(s.recruitmentDecision).where(eq(s.recruitmentDecision.formResponseId, response));
  await tx.delete(s.recruitmentApplicationConsent).where(eq(s.recruitmentApplicationConsent.formResponseId, response));
  await tx.delete(s.recruitmentApplicationInvite).where(eq(s.recruitmentApplicationInvite.formResponseId, response));
  await tx.delete(s.formResponse).where(eq(s.formResponse.id, response));
}

/** Forms people apply with, now or before. Nothing else anybody sent us. */
export function isApplicationForm(tx: Tx) {
  return or(
    inArray(s.form.id, tx.select({ id: s.community.recruitmentApplicationFormId }).from(s.community).where(isNotNull(s.community.recruitmentApplicationFormId))),
    inArray(s.form.id, tx.select({ id: s.cycle.recruitmentApplicationFormId }).from(s.cycle).where(isNotNull(s.cycle.recruitmentApplicationFormId))),
  );
}

/**
 * Applications by the same address that no arrival carries: a second one sent at
 * the same moment, or an older one. Left behind, the next look at the
 * applications would make a new, undecided arrival out of it
 * (ensureArrivalForApplication), and the person would be back.
 */
async function otherApplicationsBy(tx: Tx, communityId: string, email: string): Promise<string[]> {
  const rows = await tx
    .select({ id: s.formResponse.id, values: s.formResponse.values, fields: s.form.fields })
    .from(s.formResponse)
    .innerJoin(s.form, eq(s.form.id, s.formResponse.formId))
    .where(
      and(
        eq(s.form.communityId, communityId),
        isNull(s.formResponse.submittedBy),
        isApplicationForm(tx),
        notExists(tx.select({ id: s.admission.id }).from(s.admission).where(eq(s.admission.formResponseId, s.formResponse.id))),
      ),
    );
  return rows
    .filter((r) => personFromApplication(r.fields as FormField[], r.values as Record<string, unknown>)?.email === email)
    .map((r) => r.id);
}

/**
 * Delete somebody who applied and didn't become a member, with everything
 * written about them. Says false when they turn out to have been admitted or
 * reopened meanwhile.
 */
export async function deleteClosedArrival(arrivalId: string, closedBefore: Date): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [arrival] = await tx
      .select()
      .from(s.admission)
      .where(and(eq(s.admission.id, arrivalId), closedApplicants(closedBefore)))
      .for("update");
    if (!arrival) return false;
    await deleteArrival(tx, arrival);
    return true;
  });
}

/**
 * How somebody joined, or didn't: the application, evaluations, concerns,
 * vouches, pairings, emails and the decision. tests/retention.test.ts asks the
 * database what refers to an arrival, so a table added later fails there until
 * it is handled here.
 */
export async function deleteArrival(tx: Tx, arrival: typeof s.admission.$inferSelect): Promise<void> {
  const arrivalId = arrival.id;
  // What was decided and written can name an application the arrival doesn't.
  const named = [
    ...(await tx.select({ id: s.recruitmentDecision.formResponseId }).from(s.recruitmentDecision).where(eq(s.recruitmentDecision.arrivalId, arrivalId))),
    ...(await tx.select({ id: s.evaluation.formResponseId }).from(s.evaluation).where(eq(s.evaluation.arrivalId, arrivalId))),
    { id: arrival.formResponseId },
  ].flatMap((r) => r.id ?? []);

  const checks = tx.select({ id: s.communityCheck.id }).from(s.communityCheck).where(eq(s.communityCheck.arrivalId, arrivalId));
  const concerns = tx.select({ id: s.communityCheckConcern.id }).from(s.communityCheckConcern).where(inArray(s.communityCheckConcern.checkId, checks));
  await tx.delete(s.communityCheckConcernConsent).where(inArray(s.communityCheckConcernConsent.concernId, concerns));
  await tx.delete(s.communityCheckConcernExclusion).where(inArray(s.communityCheckConcernExclusion.concernId, concerns));
  await tx.delete(s.communityCheckOverruleSupport).where(inArray(s.communityCheckOverruleSupport.concernId, concerns));
  await tx.delete(s.communityCheckConcern).where(inArray(s.communityCheckConcern.checkId, checks));
  await tx.delete(s.communityCheck).where(eq(s.communityCheck.arrivalId, arrivalId));
  await tx.delete(s.admissionSupport).where(eq(s.admissionSupport.arrivalId, arrivalId));
  await tx.delete(s.interviewCompanion).where(eq(s.interviewCompanion.arrivalId, arrivalId));
  await tx.delete(s.evaluation).where(eq(s.evaluation.arrivalId, arrivalId));
  await tx.delete(s.recruitmentDecision).where(eq(s.recruitmentDecision.arrivalId, arrivalId));
  await tx.delete(s.recruitmentPair).where(or(eq(s.recruitmentPair.firstArrivalId, arrivalId), eq(s.recruitmentPair.secondArrivalId, arrivalId)));
  await tx.update(s.accompaniment).set({ arrivalId: null }).where(eq(s.accompaniment.arrivalId, arrivalId));
  await tx.delete(s.emailDelivery).where(eq(s.emailDelivery.arrivalId, arrivalId));
  await tx.delete(s.admission).where(eq(s.admission.id, arrivalId));

  // By who had to be there as well: a poll can be left behind that no arrival
  // points at any more, still named after the person.
  const polls = await tx
    .select({ id: s.schedulingPoll.id })
    .from(s.schedulingPoll)
    .where(
      or(
        arrayContains(s.schedulingPoll.requiredParticipantIds, [arrivalId]),
        arrival.interviewPollId ? eq(s.schedulingPoll.id, arrival.interviewPollId) : undefined,
      ),
    );
  for (const poll of polls) await forgetInterview(tx, poll.id, arrivalId);

  for (const id of new Set([...named, ...(await otherApplicationsBy(tx, arrival.communityId, arrival.email))])) await deleteApplication(tx, id);
}

/**
 * Applications declined before arrivals existed: the decision is all that says
 * so. One made for them since carries no date of its own, and every decision
 * taken since then does, so a person reopened or decided on later never matches.
 */
function declinedBeforeArrivals(before: Date) {
  return and(
    eq(s.recruitmentDecision.resolution, "declined"),
    isNull(s.recruitmentDecision.convertedMemberId),
    lt(s.recruitmentDecision.decidedAt, before),
    or(isNull(s.recruitmentDecision.widerDiscussionDeadline), lt(s.recruitmentDecision.widerDiscussionDeadline, before)),
  );
}

export function closedApplicants(before: Date) {
  return and(
    isNull(s.admission.admittedMemberId),
    isNull(s.admission.admittedAt),
    or(
      lt(s.admission.declinedAt, before),
      lt(s.admission.withdrawnAt, before),
      and(
        isNull(s.admission.declinedAt),
        isNull(s.admission.withdrawnAt),
        isNull(s.admission.decisionRecordedAt),
        exists(
          db
            .select({ id: s.recruitmentDecision.id })
            .from(s.recruitmentDecision)
            .where(and(eq(s.recruitmentDecision.arrivalId, s.admission.id), declinedBeforeArrivals(before))),
        ),
      ),
    ),
  );
}

/** The same old applications when nothing has made an arrival for them yet. */
export async function deleteOldDeclinedApplications(before: Date): Promise<number> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({ response: s.recruitmentDecision.formResponseId })
      .from(s.recruitmentDecision)
      .where(
        and(
          isNull(s.recruitmentDecision.arrivalId),
          isNotNull(s.recruitmentDecision.formResponseId),
          declinedBeforeArrivals(before),
          notExists(tx.select({ id: s.admission.id }).from(s.admission).where(eq(s.admission.formResponseId, s.recruitmentDecision.formResponseId))),
        ),
      )
      .for("update");
    for (const { response } of rows) await deleteApplication(tx, response!);
    return rows.length;
  });
}
