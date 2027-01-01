import { and, eq, isNull, lt, ne, notExists, or, sql } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { purgeOldMcpCalls } from "../agents/call-log";
import { purgeOldDeliveries } from "../email/delivery";
import { closedApplicants, deleteClosedArrival, deleteOldDeclinedApplications } from "./applicants";
import { cutoff, periodText, type PeriodKey } from "./periods";

// The nightly clean-up (docs/plans/data-privacy-plan.md §6): one rule for each
// period in ./periods.ts. Files that nothing uses any more have their own job
// (src/lib/storage), because their period depends on what they were for.
//
// Not here on purpose: conflict reports and objections, which the community
// decides about; the settings history; and anything of a member's while they are
// one.

export const DELETED_MESSAGE = {
  subject: "Message deleted",
  body: `What a message says is deleted after ${periodText("messageText")}.`,
  format: "plain",
} as const;

type Rule = (before: Date, now: Date) => Promise<number>;

const RULES: Record<PeriodKey, Rule> = {
  applicant: async (before) => {
    const due = await db.select({ id: s.admission.id }).from(s.admission).where(closedApplicants(before));
    let deleted = 0;
    const failed: unknown[] = [];
    for (const { id } of due) {
      // One that can't be deleted mustn't keep the others here.
      try {
        if (await deleteClosedArrival(id, before)) deleted++;
      } catch (err) {
        failed.push(err);
      }
    }
    deleted += await deleteOldDeclinedApplications(before);
    if (failed.length > 0) throw new AggregateError(failed, `${failed.length} of ${due.length} applicants could not be deleted`);
    return deleted;
  },

  // After the applicants, so that the invitation of one just deleted goes too.
  invitation: async (before) => {
    const lapsed = sql`coalesce(${s.communityInvite.revokedAt}, ${s.communityInvite.redeemedAt}, ${s.communityInvite.expiresAt})`;
    const links = await db
      .delete(s.communityInvite)
      .where(
        and(
          isNull(s.communityInvite.redeemedByMemberId),
          sql`${lapsed} < ${before.toISOString()}::timestamptz`,
          notExists(db.select({ id: s.admission.id }).from(s.admission).where(eq(s.admission.inviteId, s.communityInvite.id))),
          notExists(
            db
              .select({ id: s.recruitmentApplicationInvite.id })
              .from(s.recruitmentApplicationInvite)
              .where(eq(s.recruitmentApplicationInvite.communityInviteId, s.communityInvite.id)),
          ),
        ),
      )
      .returning({ id: s.communityInvite.id });
    const mailed = await db
      .delete(s.existingMemberInvite)
      .where(
        and(
          isNull(s.existingMemberInvite.redeemedAt),
          or(lt(s.existingMemberInvite.revokedAt, before), lt(s.existingMemberInvite.expiresAt, before)),
        ),
      )
      .returning({ id: s.existingMemberInvite.id });
    return links.length + mailed.length;
  },

  inquiry: async (before) => (await db.delete(s.inquiry).where(lt(s.inquiry.submittedAt, before)).returning({ id: s.inquiry.id })).length,

  unmatchedSignIn: async (before) => {
    const gone = await db
      .delete(s.unmatchedSignIn)
      .where(
        or(
          and(isNull(s.unmatchedSignIn.resolution), lt(s.unmatchedSignIn.lastSeenAt, before)),
          and(eq(s.unmatchedSignIn.resolution, "linked"), lt(s.unmatchedSignIn.resolvedAt, before)),
        ),
      )
      .returning({ id: s.unmatchedSignIn.id });
    // Somebody turned away stays turned away (src/lib/sign-in/resolve.ts), which
    // takes the provider's id for them and nothing else.
    const blanked = await db
      .update(s.unmatchedSignIn)
      .set({ loginEmail: "", nickname: null, givenName: null, suggestedMemberId: null })
      .where(and(eq(s.unmatchedSignIn.resolution, "turned_away"), lt(s.unmatchedSignIn.resolvedAt, before), ne(s.unmatchedSignIn.loginEmail, "")))
      .returning({ id: s.unmatchedSignIn.id });
    return gone.length + blanked.length;
  },

  expiredAccess: async (before) => {
    const links = await db.delete(s.magicLinkToken).where(lt(s.magicLinkToken.expiresAt, before)).returning({ id: s.magicLinkToken.tokenHash });
    const actions = await db.delete(s.actionToken).where(lt(s.actionToken.expiresAt, before)).returning({ id: s.actionToken.tokenHash });
    const sessions = await db.delete(s.session).where(lt(s.session.expiresAt, before)).returning({ id: s.session.tokenHash });
    return links.length + actions.length + sessions.length;
  },

  engagement: async (before) =>
    (await db.delete(s.engagementEvent).where(lt(s.engagementEvent.createdAt, before)).returning({ id: s.engagementEvent.id })).length,

  emergencyAccess: async (before) =>
    (await db.delete(s.emergencyAccessLog).where(lt(s.emergencyAccessLog.activatedAt, before)).returning({ id: s.emergencyAccessLog.id })).length,

  viewAs: async (before) =>
    (await db.delete(s.viewAsLog).where(lt(s.viewAsLog.startedAt, before)).returning({ id: s.viewAsLog.id })).length,

  // In words rather than left empty, so every place that shows a message says so.
  messageText: async (before) =>
    (
      await db
        .update(s.outboundMessage)
        .set(DELETED_MESSAGE)
        .where(and(lt(s.outboundMessage.sentAt, before), or(ne(s.outboundMessage.subject, DELETED_MESSAGE.subject), ne(s.outboundMessage.body, DELETED_MESSAGE.body))))
        .returning({ id: s.outboundMessage.id })
    ).length,

  emailDelivery: async (_before, now) => (await purgeOldDeliveries(now)).deleted,
  agentCalls: async (_before, now) => (await purgeOldMcpCalls(now)).purged,
};

/**
 * Delete what has been kept long enough. One rule failing doesn't stop the
 * others; it is thrown at the end, so whoever runs the server hears of it.
 */
export async function sweepRetention(now: Date = new Date()): Promise<Partial<Record<PeriodKey, number>>> {
  const done: Partial<Record<PeriodKey, number>> = {};
  const failed: unknown[] = [];
  for (const [key, rule] of Object.entries(RULES) as [PeriodKey, Rule][]) {
    try {
      const n = await rule(cutoff(key, now), now);
      if (n > 0) done[key] = n;
    } catch (err) {
      failed.push(new Error(`retention rule ${key} failed`, { cause: err }));
    }
  }
  if (failed.length > 0) throw new AggregateError(failed, failed.map((e) => String((e as Error).message)).join("; "));
  return done;
}
