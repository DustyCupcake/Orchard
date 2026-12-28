import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { community, dateDisplayModeEnum, membershipModelEnum, objectionOverruleModeEnum, tier } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { checkContent } from "../content";
import { requireFormAudience } from "../forms";
import { AppError, NotFoundError } from "../errors";
import { ANY_NO_MEANS, DISCUSSION_ENDS, IN_WHEN, validateDecisionPolicy } from "../recruitment/decision-policy";
import { policyOf } from "../recruitment/evaluations";
import { isValidTimeZone } from "../dates/timezone";
import { checkInsSchema } from "../accompaniment-check-ins";
import { requireNotOnsiteLocked } from "../onsite-mode";
import { recordSettingChanges } from "./history";

type Member = typeof memberTable.$inferSelect;

const hexColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "Must be a hex color like #3a6cd9");

// Validated as a real zone rather than any string, because an unusable
// one doesn't fail loudly later — effectiveTimeZone would quietly fall
// back to UTC and every time on the programme would read an hour out
// from what the Community typed.
const timeZoneInput = z
  .string()
  .refine(isValidTimeZone, "Not a time zone — try something like Europe/London");

export async function getCommunity(actor: Member) {
  const [row] = await db.select().from(community).where(eq(community.id, actor.communityId));
  if (!row) {
    throw new NotFoundError("Community not found");
  }
  return row;
}

// Deliberately narrow — per docs/plans/development-plan.md's Phase 9 scope
// ("branches, tiers, and cycle/phase structure"), not the full
// Configuration model. membership_model and branch_membership_model
// stay DB-only for now. The call defaults are wired up here in
// Phase 19 — see src/lib/settings/branches.ts for the per-Branch
// overrides that fall back to these. modulesEnabled is wired up in
// Phase 22 — see src/lib/modules.ts.
export const updateCommunityInput = z.object({
  name: z.string().min(1).optional(),
  // How people belong: in cohorts, on a rolling basis or for a fixed term.
  // Set by the founding setup walkthrough (src/lib/founding-setup.ts).
  membershipModel: z.enum(membershipModelEnum.enumValues).optional(),
  cyclesEnabled: z.boolean().optional(),
  phasesEnabled: z.boolean().optional(),
  defaultDateDisplayMode: z.enum(dateDisplayModeEnum.enumValues).optional(),
  timeZone: timeZoneInput.nullable().optional(),
  cycleInitiationTierId: z.string().uuid().nullable().optional(),
  defaultCallHasAgenda: z.boolean().optional(),
  defaultCallNeedsSummary: z.boolean().optional(),
  defaultCallRequireRead: z.boolean().optional(),
  conflictAckWindowHours: z.number().int().positive().optional(),
  // Per-cycle indicator policy — see community.ts's own comment on the
  // two columns. Bounded below at 1 rather than 0 so "no minimum" isn't
  // expressible: a floor of zero is indistinguishable from the
  // population being unknown, and the whole point is that an event
  // small enough to identify someone must not be broken out.
  cycleIndicatorsEnabled: z.boolean().optional(),
  modulesEnabled: z.array(z.string()).optional(),
  // Null turns off the standing post-cycle feedback ask — see
  // src/db/schema/community.ts's schema comment and src/lib/forms.ts.
  // Its own review-task authority is a PermissionGrant now (Phase 63)
  // — see addPermissionGrantAction/
  // removePermissionGrantAction in src/app/(app)/settings/actions.ts,
  // not this input.
  postCycleFeedbackFormId: z.string().uuid().nullable().optional(),
  // Null turns off application intake — /apply says so. Same non-FK
  // pointer reasoning as postCycleFeedbackFormId.
  recruitmentApplicationFormId: z.string().uuid().nullable().optional(),
  // Community-wide recruitment door toggles (docs/cycle-scope-
  // remediation-plan.md §4.3/D13): close the *general* cycle-less doors
  // so a community can run fully closed except for the cycles it opens
  // (per-cycle doors live on the cycle itself).
  recruitmentApplicationsOpen: z.boolean().optional(),
  recruitmentInvitesOpen: z.boolean().optional(),
  // The third door (docs/plans/archive/joining-admission-plan.md §2.3/J3): whether an
  // interview can be scheduled at all. Distinct from a lane's
  // `interviewRequired` — that says "an arrival on this lane is
  // interviewed", this says "no interviews are happening right now".
  recruitmentInterviewsOpen: z.boolean().optional(),
  // The second of the two time-boxed verification windows (§2.2/J2), and
  // the overrule threshold that governs the one exception in §2.6. Both
  // are per-mechanism rather than per-lane on purpose: J2 ruled out
  // stacking nomination and consensus on a lane precisely because two
  // windows means two timers and nobody knows who resolves what.
  recruitmentObjectionOverrule: z.enum(objectionOverruleModeEnum.enumValues).optional(),
  // Only meaningful in `quorum` mode, and bounded so it can't be set to
  // a number that silently disables the overrule: the mediation page
  // reports "the quorum is N and the body is M" as the *reason* the
  // exception is unavailable, which only works if the number stays
  // somewhere a body could plausibly reach.
  recruitmentObjectionQuorum: z.number().int().min(1).max(50).optional(),
  // How reports decide (docs/plans/admission-flow.md §2): one small policy for the
  // whole community. How many reports a lane needs is the lane's own.
  recruitmentInWhen: z.enum(IN_WHEN).optional(),
  recruitmentCustomMinYes: z.number().int().min(0).max(50).optional(),
  recruitmentCustomMaxNo: z.number().int().min(0).max(50).optional(),
  recruitmentAnyNoMeans: z.enum(ANY_NO_MEANS).optional(),
  recruitmentDiscussionEnds: z.enum(DISCUSSION_ENDS).optional(),
  recruitmentDeclineOutrightAt: z.number().int().min(1).max(50).nullable().optional(),
  recruitmentWiderDiscussionHours: z.number().int().positive().optional(),
  // Accompaniment (docs/plans/accompaniment-plan.md §3.3).
  accompanimentEnabled: z.boolean().optional(),
  accompanimentTierId: z.string().uuid().nullable().optional(),
  accompanimentEndsAfterDays: z.number().int().positive().max(730).optional(),
  accompanimentCheckIns: checkInsSchema.optional(),
  // Whether an applicant invited by a member is offered the inviter's company at their interview (accompaniment plan §6).
  interviewOfferInviter: z.boolean().optional(),
  // Null clears it. The starting text of the decline message, offered to
  // whoever tells a declined person; never sent automatically.
  recruitmentRejectionTemplate: z.string().nullable().optional(),
  // "Only offered if phases are on" (docs/spec.md's Configuration
  // table) — /settings only renders the checkbox when phasesEnabled is
  // already true, re-checked here too. See src/lib/onsite-mode.ts for
  // what turning it on actually locks.
  onsiteModeEnabled: z.boolean().optional(),
  // "Reply within [N days]" — see src/db/schema/community.ts's own
  // comment and src/lib/tasks/nominations.ts.
  taskNominationResponseDays: z.number().int().positive().optional(),
  // How many months a holder of a task that needs confirming can go before
  // confirming again; a task can override it. Plan §2.6.
  defaultConfirmationPeriodMonths: z.number().int().min(1).max(120).optional(),
  // How many open work objections against one holder open an endorsement round on
  // their task. Plan §2.8.
  workObjectionThreshold: z.number().int().min(1).max(50).optional(),
  // Endorsements needed in an objection round when the task has no threshold of its
  // own (never below 1), and the most days a grant pause can last before it lifts
  // by itself. Plan §2.8.
  objectionRoundThreshold: z.number().int().min(1).max(50).optional(),
  grantPauseMaxDays: z.number().int().min(1).max(365).optional(),
  // Response tracking thresholds and the call-summary read window —
  // see src/db/schema/community.ts's own comments and
  // src/lib/engagement.ts.
  engagementSoftFlagThreshold: z.number().int().positive().optional(),
  // How much money each backer of a budget proposal stands behind, in cents;
  // null or 0 asks for no backing at all. See src/db/schema/community.ts.
  fundSupportPerBacker: z.number().int().nonnegative().nullable().optional(),
  engagementPatternThreshold: z.number().int().positive().optional(),
  callSummaryReadWindowDays: z.number().int().positive().optional(),
  // Community branding — see design_handoff_conventions/README.md. Null
  // clears back to the design tokens' own default accent (design tokens
  // fall back to the documented cobalt/plum pair when either is null).
  accentPrimary: hexColor.nullable().optional(),
  accentSecondary: hexColor.nullable().optional(),
  // One hosted image per theme. Either may be left null, in which case the
  // other is used for both themes — see CommunityLogo.
  logoUrl: z.string().url().nullable().optional(),
  logoUrlDark: z.string().url().nullable().optional(),
  // OIDC second auth provider — see src/db/schema/community.ts's own
  // comment and src/lib/oidc.ts. Null clears it back to magic-link
  // only; the client secret itself is never accepted here, it's an env
  // var (OIDC_CLIENT_SECRET).
  oidcIssuerUrl: z.string().url().nullable().optional(),
  oidcClientId: z.string().min(1).nullable().optional(),
  oidcRequiredRole: z.string().min(1).nullable().optional(),
  oidcPrimary: z.boolean().optional(),
  // docs/plans/admission-flow.md §6a, all off until a community turns them on.
  ssoCreateOnAdmit: z.boolean().optional(),
  ssoRevokeOnLeave: z.boolean().optional(),
  ssoJoinPolicy: z.enum(["anyone_with_role", "admitted_only"]).optional(),
});
export type UpdateCommunityInput = z.infer<typeof updateCommunityInput>;

export async function updateCommunity(actor: Member, input: UpdateCommunityInput) {
  const [currentRow] = await db.select().from(community).where(eq(community.id, actor.communityId));
  if (!currentRow) {
    throw new NotFoundError("Community not found");
  }

  // The one escape hatch: turning on-site mode off is always allowed
  // even while locked (it's the only way back to normal editing) — any
  // other settings change while it's on, including bundling one into
  // the same submission, is rejected.
  if (input.onsiteModeEnabled !== false) {
    requireNotOnsiteLocked(currentRow);
  }

  if (input.onsiteModeEnabled === true) {
    const effectivePhasesEnabled = input.phasesEnabled ?? currentRow.phasesEnabled;
    if (!effectivePhasesEnabled) {
      throw new AppError("On-site mode requires Phases to be enabled first");
    }
  }

  // The rejection template is the decline message's starting text
  // (community-voice plan §5.2), so it is written in that field's syntax and
  // refused here, at the line, if the message couldn't be sent as it stands.
  if (input.recruitmentRejectionTemplate?.trim()) {
    checkContent("decline.body", input.recruitmentRejectionTemplate);
  }

  if (input.cycleInitiationTierId) {
    const [tierRow] = await db
      .select({ id: tier.id, communityId: tier.communityId })
      .from(tier)
      .where(eq(tier.id, input.cycleInitiationTierId));
    if (!tierRow || tierRow.communityId !== actor.communityId) {
      throw new NotFoundError("Tier not found in your community");
    }
  }

  if (input.accompanimentTierId) {
    const [tierRow] = await db
      .select({ id: tier.id })
      .from(tier)
      .where(and(eq(tier.id, input.accompanimentTierId), eq(tier.communityId, actor.communityId)));
    if (!tierRow) {
      throw new NotFoundError("Tier not found in your community");
    }
  }

  if (input.postCycleFeedbackFormId) {
    await requireFormAudience(actor.communityId, input.postCycleFeedbackFormId, "members");
  }

  if (input.recruitmentApplicationFormId) {
    await requireFormAudience(actor.communityId, input.recruitmentApplicationFormId, "public");
  }

  // A policy a lane can never meet is refused when saved, with the lane named,
  // rather than leaving applications waiting for ever on a number nobody can reach.
  const touchesPolicy = [
    input.recruitmentInWhen,
    input.recruitmentCustomMinYes,
    input.recruitmentCustomMaxNo,
    input.recruitmentAnyNoMeans,
    input.recruitmentDiscussionEnds,
    input.recruitmentDeclineOutrightAt,
  ].some((v) => v !== undefined);
  if (touchesPolicy) {
    const { listLanes } = await import("../recruitment/admission-lanes");
    const evaluated = (await listLanes(actor.communityId))
      .filter((l) => l.reportsNeeded !== null)
      .map((l) => ({ name: l.name, reportsNeeded: l.reportsNeeded! }));
    const merged = policyOf({
      recruitmentInWhen: input.recruitmentInWhen ?? currentRow.recruitmentInWhen,
      recruitmentCustomMinYes: input.recruitmentCustomMinYes ?? currentRow.recruitmentCustomMinYes,
      recruitmentCustomMaxNo: input.recruitmentCustomMaxNo ?? currentRow.recruitmentCustomMaxNo,
      recruitmentAnyNoMeans: input.recruitmentAnyNoMeans ?? currentRow.recruitmentAnyNoMeans,
      recruitmentDiscussionEnds: input.recruitmentDiscussionEnds ?? currentRow.recruitmentDiscussionEnds,
      recruitmentDeclineOutrightAt:
        input.recruitmentDeclineOutrightAt !== undefined ? input.recruitmentDeclineOutrightAt : currentRow.recruitmentDeclineOutrightAt,
    });
    const problems = validateDecisionPolicy(merged, evaluated);
    if (problems.length > 0) throw new AppError(problems[0]);
  }

  // The write and its log share one transaction, so a change can never land
  // without its record — the failure mode that makes an audit log worse than
  // none, because the gap is invisible.
  const result = await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(community)
      .set({
        ...(input.name !== undefined && { name: input.name }),
        ...(input.membershipModel !== undefined && { membershipModel: input.membershipModel }),
        ...(input.cyclesEnabled !== undefined && { cyclesEnabled: input.cyclesEnabled }),
        ...(input.phasesEnabled !== undefined && { phasesEnabled: input.phasesEnabled }),
        ...(input.defaultDateDisplayMode !== undefined && { defaultDateDisplayMode: input.defaultDateDisplayMode }),
        ...(input.timeZone !== undefined && { timeZone: input.timeZone }),
        ...(input.cycleInitiationTierId !== undefined && {
          cycleInitiationTierId: input.cycleInitiationTierId,
        }),
        ...(input.defaultCallHasAgenda !== undefined && { defaultCallHasAgenda: input.defaultCallHasAgenda }),
        ...(input.defaultCallNeedsSummary !== undefined && {
          defaultCallNeedsSummary: input.defaultCallNeedsSummary,
        }),
        ...(input.defaultCallRequireRead !== undefined && {
          defaultCallRequireRead: input.defaultCallRequireRead,
        }),
        ...(input.conflictAckWindowHours !== undefined && {
          conflictAckWindowHours: input.conflictAckWindowHours,
        }),
        ...(input.modulesEnabled !== undefined && { modulesEnabled: input.modulesEnabled }),
        ...(input.postCycleFeedbackFormId !== undefined && {
          postCycleFeedbackFormId: input.postCycleFeedbackFormId,
        }),
        ...(input.recruitmentApplicationFormId !== undefined && {
          recruitmentApplicationFormId: input.recruitmentApplicationFormId,
        }),
        ...(input.recruitmentApplicationsOpen !== undefined && {
          recruitmentApplicationsOpen: input.recruitmentApplicationsOpen,
        }),
        ...(input.recruitmentInvitesOpen !== undefined && {
          recruitmentInvitesOpen: input.recruitmentInvitesOpen,
        }),
        ...(input.recruitmentInterviewsOpen !== undefined && {
          recruitmentInterviewsOpen: input.recruitmentInterviewsOpen,
        }),
        ...(input.recruitmentObjectionOverrule !== undefined && {
          recruitmentObjectionOverrule: input.recruitmentObjectionOverrule,
        }),
        ...(input.recruitmentObjectionQuorum !== undefined && {
          recruitmentObjectionQuorum: input.recruitmentObjectionQuorum,
        }),
        ...(input.recruitmentInWhen !== undefined && { recruitmentInWhen: input.recruitmentInWhen }),
        ...(input.recruitmentCustomMinYes !== undefined && { recruitmentCustomMinYes: input.recruitmentCustomMinYes }),
        ...(input.recruitmentCustomMaxNo !== undefined && { recruitmentCustomMaxNo: input.recruitmentCustomMaxNo }),
        ...(input.recruitmentAnyNoMeans !== undefined && { recruitmentAnyNoMeans: input.recruitmentAnyNoMeans }),
        ...(input.recruitmentDiscussionEnds !== undefined && { recruitmentDiscussionEnds: input.recruitmentDiscussionEnds }),
        ...(input.recruitmentDeclineOutrightAt !== undefined && { recruitmentDeclineOutrightAt: input.recruitmentDeclineOutrightAt }),
        ...(input.accompanimentEnabled !== undefined && { accompanimentEnabled: input.accompanimentEnabled }),
        ...(input.accompanimentTierId !== undefined && { accompanimentTierId: input.accompanimentTierId }),
        ...(input.accompanimentEndsAfterDays !== undefined && { accompanimentEndsAfterDays: input.accompanimentEndsAfterDays }),
        ...(input.accompanimentCheckIns !== undefined && { accompanimentCheckIns: input.accompanimentCheckIns }),
        ...(input.interviewOfferInviter !== undefined && { interviewOfferInviter: input.interviewOfferInviter }),
        ...(input.recruitmentWiderDiscussionHours !== undefined && {
          recruitmentWiderDiscussionHours: input.recruitmentWiderDiscussionHours,
        }),
        ...(input.recruitmentRejectionTemplate !== undefined && {
          recruitmentRejectionTemplate: input.recruitmentRejectionTemplate,
        }),
        ...(input.onsiteModeEnabled !== undefined && { onsiteModeEnabled: input.onsiteModeEnabled }),
        ...(input.taskNominationResponseDays !== undefined && {
          taskNominationResponseDays: input.taskNominationResponseDays,
        }),
        ...(input.defaultConfirmationPeriodMonths !== undefined && {
          defaultConfirmationPeriodMonths: input.defaultConfirmationPeriodMonths,
        }),
        ...(input.workObjectionThreshold !== undefined && {
          workObjectionThreshold: input.workObjectionThreshold,
        }),
        ...(input.objectionRoundThreshold !== undefined && {
          objectionRoundThreshold: input.objectionRoundThreshold,
        }),
        ...(input.grantPauseMaxDays !== undefined && { grantPauseMaxDays: input.grantPauseMaxDays }),
        ...(input.fundSupportPerBacker !== undefined && {
          fundSupportPerBacker: input.fundSupportPerBacker === 0 ? null : input.fundSupportPerBacker,
        }),
        ...(input.engagementSoftFlagThreshold !== undefined && {
          engagementSoftFlagThreshold: input.engagementSoftFlagThreshold,
        }),
        ...(input.engagementPatternThreshold !== undefined && {
          engagementPatternThreshold: input.engagementPatternThreshold,
        }),
        ...(input.callSummaryReadWindowDays !== undefined && {
          callSummaryReadWindowDays: input.callSummaryReadWindowDays,
        }),
        ...(input.accentPrimary !== undefined && { accentPrimary: input.accentPrimary }),
        ...(input.accentSecondary !== undefined && { accentSecondary: input.accentSecondary }),
        ...(input.logoUrl !== undefined && { logoUrl: input.logoUrl }),
        ...(input.logoUrlDark !== undefined && { logoUrlDark: input.logoUrlDark }),
        ...(input.oidcIssuerUrl !== undefined && { oidcIssuerUrl: input.oidcIssuerUrl }),
        ...(input.oidcClientId !== undefined && { oidcClientId: input.oidcClientId }),
        ...(input.oidcRequiredRole !== undefined && { oidcRequiredRole: input.oidcRequiredRole }),
        ...(input.oidcPrimary !== undefined && { oidcPrimary: input.oidcPrimary }),
        ...(input.ssoCreateOnAdmit !== undefined && { ssoCreateOnAdmit: input.ssoCreateOnAdmit }),
        ...(input.ssoRevokeOnLeave !== undefined && { ssoRevokeOnLeave: input.ssoRevokeOnLeave }),
        ...(input.ssoJoinPolicy !== undefined && { ssoJoinPolicy: input.ssoJoinPolicy }),
      })
      .where(eq(community.id, actor.communityId))
      .returning();

    // Labelled with the name from AFTER the update, so a row that renamed the
    // community still reads as the community it renamed it to — which is the
    // name someone looking for it later will recognise. Nothing is withheld
    // here: every community column is already member-readable on /settings
    // (see docs/spec.md:430 on assemblies deciding foundational settings), so
    // a diff of them withholds nothing a reader could not already go and read.
    await recordSettingChanges(tx, {
      actor,
      entity: "community",
      action: "updated",
      entityId: actor.communityId,
      entityLabel: updated.name,
      current: currentRow,
      changes: input,
    });

    return updated;
  });

  // The interviews door reopened: anyone held at the interview step gets their
  // poll now (docs/plans/admission-flow.md §6 — a closed door holds, it never skips).
  if (input.recruitmentInterviewsOpen === true && !currentRow.recruitmentInterviewsOpen) {
    const { ensureInterviewPollsFor } = await import("../recruitment/interviews");
    await ensureInterviewPollsFor(actor.communityId);
  }
  return result;
}
