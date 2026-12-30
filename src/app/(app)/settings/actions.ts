"use server";

import { z, ZodError } from "zod";
import { and, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { task } from "@/db/schema";
import { requireMember as requireRealMember } from "@/lib/api";
import { assertNotViewingAs } from "@/lib/view-as";
import {
  addPermissionGrant,
  PERMISSION_MODULE_KEYS,
  PERMISSION_MODULE_LABELS,
  type PermissionModuleKey,
  removePermissionGrant,
  setModuleOpen,
} from "@/lib/permissions";
import { setBranchPermissionLinks } from "@/lib/branch-permission-modules";
import { NotFoundError } from "@/lib/errors";
import {
  confirmPendingBranch,
  createBranch,
  createBranchInput,
  createCycleType,
  createCycleTypeInput,
  createTier,
  createTierInput,
  deleteBranch,
  deleteCycleType,
  deleteTier,
  rejectPendingBranch,
  removeCommunityIcon,
  requireAdmins,
  setCommunityIcon,
  updateBranch,
  updateBranchInput,
  updateCommunity,
  updateCommunityInput,
  updateCycleType,
  updateCycleTypeInput,
  updateTier,
  updateTierInput,
} from "@/lib/settings";
import { saveCommunityLanes } from "@/lib/recruitment/admission-lanes";
import { markSignInSetUp, retrySignInSetup } from "@/lib/sign-in/provision";
import { removeEmptyMember } from "@/lib/sign-in/remove-member";
import { linkSignInToMember, turnAwaySignIn } from "@/lib/sign-in/unmatched";
import type { AdmissionLaneRule } from "@/lib/recruitment/lane-rules";
import type { SettingsFormState } from "./SettingsForm";
import { checkboxGroup, checkboxOf, defined, number, optionalText, text } from "./form-values";
import { KITCHEN_SIGNALS } from "@/db/schema";
import {
  addKitchenStarterQuestion,
  archiveProfileQuestion,
  createProfileQuestion,
  createProfileQuestionInput,
  hasProfileQuestions,
  seedDefaultProfileQuestions,
  setKitchenSignalQuestion,
  unarchiveProfileQuestion,
  updateProfileQuestion,
  parseStarterSetChoices,
  updateProfileQuestionInput,
} from "@/lib/profile-questions";
import {
  createSensitiveFieldAccessRule,
  createSensitiveFieldAccessRuleInput,
  type CreateSensitiveFieldAccessRuleInput,
  deleteSensitiveFieldAccessRule,
} from "@/lib/sensitive-data";
import { archiveForm, createForm, createFormInput, unarchiveForm, updateForm, updateFormInput } from "@/lib/forms";
import { createConsentPurpose, createConsentPurposeInput, deleteConsentPurpose } from "@/lib/consent";
import {
  archiveTraitAxis,
  createTraitAxis,
  createTraitAxisInput,
  unarchiveTraitAxis,
  updateTraitAxis,
  updateTraitAxisInput,
} from "@/lib/trait-axes";
import { AppError } from "@/lib/errors";
import { updateAgentSettings, updateAgentSettingsInput } from "@/lib/agents/settings";
import { revokeAgentTokenAsAdmin } from "@/lib/agents/tokens";

// Fields arrive as a JSON blob from the real field-builder client
// component (docs/plans/development-plan.md's Phase 58 —
// src/app/(app)/settings/FormBuilder.tsx) rather than a hand-typed
// pipe-delimited textarea — the no-code builder that phase names is
// this JSON payload's only producer, never something an admin types
// directly.
function parseFieldsJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    throw new AppError("Invalid fields payload");
  }
}

function triState(value: FormDataEntryValue | null): boolean | null | undefined {
  if (value === "on") return true;
  if (value === "off") return false;
  if (value === "inherit") return null;
  return undefined;
}

// `tab` re-selects the same tab the erroring form was submitted from —
// without it, an error would silently bounce back to the default tab,
// losing whatever the admin was looking at. Each call site below hard-
// codes its own tab name rather than reading a hidden form field, since
// every action already belongs to exactly one tab statically. Event
// types moved to /manage-events/types, so those three call sites pass that as
// the destination and no tab (the page has none).
// What the settings edit screens get back on a refusal, so that what was typed stays put (./SettingsForm).
function formState(err: unknown): SettingsFormState {
  if (err instanceof ZodError) return { error: err.issues[0]?.message ?? "Invalid input" };
  if (err instanceof AppError) return { error: err.message };
  throw err;
}

function redirectWithError(err: unknown, tab?: string, path = "/settings"): never {
  const suffix = tab ? `&tab=${tab}` : "";
  if (err instanceof ZodError) {
    redirect(`${path}?error=${encodeURIComponent(err.issues[0]?.message ?? "Invalid input")}${suffix}`);
  }
  if (err instanceof AppError) {
    redirect(`${path}?error=${encodeURIComponent(err.message)}${suffix}`);
  }
  throw err;
}

// Phase 54 (View-as): every write in this file goes through
// requireMember() below rather than the raw @/lib/api import
// directly, so a session actively rendering as someone else can
// never perform one -- "disabled at the UI layer [...] and
// re-checked/rejected server-side regardless." See src/lib/view-as.ts.
async function requireMember() {
  const actor = await requireRealMember();
  await assertNotViewingAs();
  return actor;
}

// Community settings are grouped into one action per *card* rather than
// one per tab. The earlier split (one action per tab) fixed a real bug —
// submitting one tab could never blank out another tab's checkbox, since
// every field in updateCommunityInput is optional — but it left the other
// half of the problem: within a tab, a single Save meant one rejected
// value discarded every unrelated change on that tab, and the person
// fixing the one bad number had to re-do the other four.
//
// So the unit is the card, and each action below submits exactly the keys
// its own card owns. `checkboxOf` (./form-values) is what makes that
// possible: a toggle paired with a hidden `off` always submits its key,
// so "off" and "not mine" stay distinguishable. Everything funnels
// through the same updateCommunity()/updateCommunityInput, unchanged, so
// the on-site-mode lock and the change log still run for every card.

// General → Name & shape
export async function updateGeneralBasicsAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await requireAdmins(actor);
    const input = updateCommunityInput.parse(
      defined({
        name: text(formData, "name") || undefined,
        cyclesEnabled: checkboxOf(formData, "cyclesEnabled"),
        phasesEnabled: checkboxOf(formData, "phasesEnabled"),
        defaultDateDisplayMode: text(formData, "defaultDateDisplayMode") as "exact" | "period" | "",
        timeZone: text(formData, "timeZone").trim() || null,
        cycleInitiationTierId: optionalText(formData, "cycleInitiationTierId"),
        onsiteModeEnabled: checkboxOf(formData, "onsiteModeEnabled"),
      }),
    );
    await updateCommunity(actor, input);
  } catch (err) {
    redirectWithError(err, "general");
  }
  revalidatePath("/settings");
}

// General → App icon. The upload is validated and turned into the whole
// icon set in src/lib/settings/community-icon.ts; this action only gets the
// file out of the form and puts the failure back on the card that caused it.
export async function updateAppIconAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await requireAdmins(actor);
    const file = formData.get("icon");
    if (!(file instanceof File) || file.size === 0) {
      throw new AppError("Choose a PNG file first");
    }
    await setCommunityIcon(actor, {
      fileName: file.name,
      bytes: new Uint8Array(await file.arrayBuffer()),
    });
  } catch (err) {
    redirectWithError(err, "general");
  }
  revalidatePath("/settings");
  // The icon lives in every page's <head>, not just this screen.
  revalidatePath("/", "layout");
}

export async function removeAppIconAction() {
  const actor = await requireMember();
  try {
    await requireAdmins(actor);
    await removeCommunityIcon(actor);
  } catch (err) {
    redirectWithError(err, "general");
  }
  revalidatePath("/settings");
  revalidatePath("/", "layout");
}

// General → Single sign-on
export async function updateSsoAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await requireAdmins(actor);
    await updateCommunity(
      actor,
      updateCommunityInput.parse(
        defined({
          oidcIssuerUrl: optionalText(formData, "oidcIssuerUrl"),
          oidcClientId: optionalText(formData, "oidcClientId"),
          oidcRequiredRole: optionalText(formData, "oidcRequiredRole"),
          oidcPrimary: checkboxOf(formData, "oidcPrimary"),
        }),
      ),
    );
  } catch (err) {
    redirectWithError(err, "general");
  }
  revalidatePath("/settings");
}

// General → what "admitted" means at the provider (docs/plans/admission-flow.md §6a). All three are
// off (or today's behaviour) until a community turns them on.
export async function updateSsoProvisioningAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await requireAdmins(actor);
    await updateCommunity(
      actor,
      updateCommunityInput.parse(
        defined({
          ssoCreateOnAdmit: checkboxOf(formData, "ssoCreateOnAdmit"),
          ssoRevokeOnLeave: checkboxOf(formData, "ssoRevokeOnLeave"),
          ssoJoinPolicy: (text(formData, "ssoJoinPolicy") || undefined) as "anyone_with_role" | "admitted_only" | undefined,
        }),
      ),
    );
  } catch (err) {
    redirectWithError(err, "general");
  }
  revalidatePath("/settings");
}

export async function retrySignInSetupAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await retrySignInSetup(actor, text(formData, "memberId"));
  } catch (err) {
    redirectWithError(err, "general");
  }
  revalidatePath("/settings");
}

export async function markSignInSetUpAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await markSignInSetUp(actor, text(formData, "memberId"));
  } catch (err) {
    redirectWithError(err, "general");
  }
  revalidatePath("/settings");
}

export async function linkSignInAction(formData: FormData) {
  const actor = await requireMember();
  try {
    const memberId = text(formData, "memberId");
    if (!memberId) throw new AppError("Choose which member they are");
    await linkSignInToMember(actor, text(formData, "unmatchedId"), memberId);
  } catch (err) {
    redirectWithError(err, "general");
  }
  revalidatePath("/settings");
}

export async function turnAwaySignInAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await turnAwaySignIn(actor, text(formData, "unmatchedId"));
  } catch (err) {
    redirectWithError(err, "general");
  }
  revalidatePath("/settings");
}

// An administrator removing a member who has nothing to their name (a duplicate left by a
// sign-in, a test account). Refuses, naming what is attached, otherwise.
export async function removeEmptyMemberAction(formData: FormData) {
  const actor = await requireMember();
  try {
    const memberId = text(formData, "memberId");
    if (!memberId) throw new AppError("Choose which member to remove");
    await removeEmptyMember(actor, memberId);
  } catch (err) {
    redirectWithError(err, "general");
  }
  revalidatePath("/settings");
}

// General → Call defaults
export async function updateCallDefaultsAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await requireAdmins(actor);
    await updateCommunity(
      actor,
      updateCommunityInput.parse(
        defined({
          defaultCallHasAgenda: checkboxOf(formData, "defaultCallHasAgenda"),
          defaultCallNeedsSummary: checkboxOf(formData, "defaultCallNeedsSummary"),
          defaultCallRequireRead: checkboxOf(formData, "defaultCallRequireRead"),
        }),
      ),
    );
  } catch (err) {
    redirectWithError(err, "general");
  }
  revalidatePath("/settings");
}

// Coordination → how long people get
export async function updateCoordinationTimingsAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await requireAdmins(actor);
    const input = updateCommunityInput.parse(
      defined({
        conflictAckWindowHours: number(formData, "conflictAckWindowHours"),
        taskNominationResponseDays: number(formData, "taskNominationResponseDays"),
        callSummaryReadWindowDays: number(formData, "callSummaryReadWindowDays"),
        defaultConfirmationPeriodMonths: number(formData, "defaultConfirmationPeriodMonths"),
        workObjectionThreshold: number(formData, "workObjectionThreshold"),
        objectionRoundThreshold: number(formData, "objectionRoundThreshold"),
        grantPauseMaxDays: number(formData, "grantPauseMaxDays"),
      }),
    );
    await updateCommunity(actor, input);
  } catch (err) {
    redirectWithError(err, "operations");
  }

  // The two readers are the Dashboard (scoped) and /community (not).
  revalidatePath("/community");
  revalidatePath("/dashboard");
  revalidatePath("/settings");
}

// Coordination → indicators
export async function updateIndicatorSettingsAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await requireAdmins(actor);
    const input = updateCommunityInput.parse(
      defined({
        cycleIndicatorsEnabled: checkboxOf(formData, "cycleIndicatorsEnabled"),
        cycleIndicatorsMinMembers: number(formData, "cycleIndicatorsMinMembers"),
      }),
    );
    await updateCommunity(actor, input);
  } catch (err) {
    redirectWithError(err, "operations");
  }
  revalidatePath("/community");
  revalidatePath("/dashboard");
  revalidatePath("/settings");
}

// Coordination → response tracking thresholds
export async function updateResponseTrackingAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await requireAdmins(actor);
    const input = updateCommunityInput.parse(
      defined({
        engagementSoftFlagThreshold: number(formData, "engagementSoftFlagThreshold"),
        engagementPatternThreshold: number(formData, "engagementPatternThreshold"),
      }),
    );
    await updateCommunity(actor, input);
  } catch (err) {
    redirectWithError(err, "operations");
  }
  revalidatePath("/community");
  revalidatePath("/dashboard");
  revalidatePath("/settings");
}

export async function updateModulesSettingsAction(formData: FormData) {
  const actor = await requireMember();

  try {
    await requireAdmins(actor);
    const input = updateCommunityInput.parse({
      modulesEnabled: checkboxGroup(formData, "modulesEnabled"),
    });
    await updateCommunity(actor, input);
  } catch (err) {
    redirectWithError(err, "operations");
  }

  revalidatePath("/settings");
}

export async function updatePostCycleFeedbackAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await requireAdmins(actor);
    await updateCommunity(
      actor,
      updateCommunityInput.parse({ postCycleFeedbackFormId: optionalText(formData, "postCycleFeedbackFormId") }),
    );
  } catch (err) {
    redirectWithError(err, "operations");
  }
  revalidatePath("/settings");
}

// Recruitment → the application funnel itself: which form, when a
// subscription lapses, and the words a decline starts from. How many reports an
// arrival needs is on its lane, and how reports decide is its own card below, so
// a rejected policy can't silently revert the form and the words.
export async function updateRecruitmentApplicationAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await requireAdmins(actor);
    const input = updateCommunityInput.parse(
      defined({
        // Fields the screen doesn't show (no lane asks for a form, or for an interview) are
        // absent from the post, and absent means untouched — never cleared.
        recruitmentApplicationFormId: formData.has("recruitmentApplicationFormId")
          ? optionalText(formData, "recruitmentApplicationFormId")
          : undefined,
        recruitmentRejectionTemplate: optionalText(formData, "recruitmentRejectionTemplate"),
      }),
    );
    await updateCommunity(actor, input);
  } catch (err) {
    redirectWithError(err, "recruitment");
  }
  revalidatePath("/settings");
}

// How reports decide (docs/plans/admission-flow.md §2): four choices, one policy for
// the whole community. A policy a lane could never meet is refused by
// updateCommunity with the lane named.
export async function updateRecruitmentDecisionPolicyAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await requireAdmins(actor);
    const input = updateCommunityInput.parse(
      defined({
        recruitmentInWhen: text(formData, "recruitmentInWhen") || undefined,
        recruitmentCustomMinYes: number(formData, "recruitmentCustomMinYes"),
        recruitmentCustomMaxNo: number(formData, "recruitmentCustomMaxNo"),
        recruitmentAnyNoMeans: text(formData, "recruitmentAnyNoMeans") || undefined,
        recruitmentDiscussionEnds: text(formData, "recruitmentDiscussionEnds") || undefined,
        recruitmentDeclineOutrightAt: formData.has("recruitmentDeclineOutrightAt")
          ? (number(formData, "recruitmentDeclineOutrightAt") ?? null)
          : undefined,
      }),
    );
    await updateCommunity(actor, input);
  } catch (err) {
    redirectWithError(err, "recruitment");
  }
  revalidatePath("/settings");
  revalidatePath("/recruitment");
}

// Recruitment → the three doors (§2.3). One card, one save, because the
// three are a single decision: "is this community accepting newcomers at
// all right now, and by which routes".
export async function updateRecruitmentDoorsAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await requireAdmins(actor);
    const input = updateCommunityInput.parse(
      defined({
        recruitmentApplicationsOpen: checkboxOf(formData, "recruitmentApplicationsOpen"),
        recruitmentInvitesOpen: checkboxOf(formData, "recruitmentInvitesOpen"),
        recruitmentInterviewsOpen: checkboxOf(formData, "recruitmentInterviewsOpen"),
      }),
    );
    await updateCommunity(actor, input);
  } catch (err) {
    redirectWithError(err, "recruitment");
  }
  revalidatePath("/settings");
  revalidatePath("/invites");
  revalidatePath("/apply");
}

// The two waiting periods, split into two actions to match the tab's
// pipeline order (see RecruitmentTab's header). They used to be one
// "windows" card sitting between the application and the doors, which put
// the support window — a step inside admission — two sections from the lane
// rule that invokes it, and the check window a screen from the decision rule
// that triggers it.
//
// Still per-mechanism rather than per-lane: nomination and consensus are
// never stacked on one lane precisely because two windows on one lane means
// two timers and nobody knows who resolves what. Splitting the card along
// the pipeline does not split it per lane.
//
// The support window's action deliberately does NOT revalidate
// /recruitment/mediation: nothing on the mediation page depends on how long
// a nomination waits, and the check window's does because that page renders
// the overrule threshold.
export async function updateRecruitmentCheckWindowAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await requireAdmins(actor);
    const input = updateCommunityInput.parse(
      defined({
        recruitmentWiderDiscussionHours: number(formData, "recruitmentWiderDiscussionHours"),
        recruitmentObjectionOverrule: text(formData, "recruitmentObjectionOverrule") as
          | "majority"
          | "quorum"
          | "",
        recruitmentObjectionQuorum: number(formData, "recruitmentObjectionQuorum"),
      }),
    );
    await updateCommunity(actor, input);
  } catch (err) {
    redirectWithError(err, "recruitment");
  }
  revalidatePath("/settings");
  revalidatePath("/recruitment/mediation");
}

// Recruitment → Accompaniment (docs/plans/accompaniment-plan.md §3.3): whether a new member
// gets someone to accompany them, who may, and how long it lasts. Changing it never touches an
// accompaniment already running — each one's end was fixed when it began.
export async function updateAccompanimentSettingsAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await requireAdmins(actor);
    await updateCommunity(
      actor,
      updateCommunityInput.parse(
        defined({
          accompanimentEnabled: checkboxOf(formData, "accompanimentEnabled"),
          accompanimentTierId: optionalText(formData, "accompanimentTierId"),
          accompanimentEndsAfterDays: number(formData, "accompanimentEndsAfterDays"),
        }),
      ),
    );
  } catch (err) {
    redirectWithError(err, "recruitment");
  }
  revalidatePath("/settings");
}

// Recruitment → the interview (docs/plans/accompaniment-plan.md §6): whether an applicant who was invited
// is offered their inviter's company at the interview. The applicant is the one who chooses; this only says
// whether the offer exists.
export async function updateInterviewSettingsAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await requireAdmins(actor);
    await updateCommunity(actor, updateCommunityInput.parse(defined({ interviewOfferInviter: checkboxOf(formData, "interviewOfferInviter") })));
  } catch (err) {
    redirectWithError(err, "recruitment");
  }
  revalidatePath("/settings");
}

// Recruitment → Accompaniment → check-ins (docs/plans/accompaniment-plan.md §5): the short list of
// moments an accompaniment starts with. Its own card and its own Save, so a mistyped row can't
// revert the settings beside it. Zero-JS like the rest of this tab: the rows are plain fields, a row
// whose name is cleared is removed, and there are always two blank ones to add to. Changing the list
// never touches an accompaniment already running — each one's check-ins were made when it began.
export async function updateAccompanimentCheckInsAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await requireAdmins(actor);
    const labels = formData.getAll("checkInLabel").map((v) => String(v).trim());
    const days = formData.getAll("checkInDays").map((v) => String(v).trim());
    const anchors = formData.getAll("checkInAnchor").map((v) => String(v));
    const rows = labels
      .map((label, i) => ({ label, anchor: anchors[i], days: days[i] === "" || days[i] === undefined ? Number.NaN : Number(days[i]) }))
      .filter((r) => r.label !== "");
    await updateCommunity(actor, updateCommunityInput.parse({ accompanimentCheckIns: rows }));
  } catch (err) {
    redirectWithError(err, "recruitment");
  }
  revalidatePath("/settings");
}

// Recruitment → the admission lanes (docs/plans/admission-flow.md §2a, §3). The one
// card on this tab that is genuinely a form about a *design*, and the one that
// most needed to stop sharing a Save button with everything else. The whole
// lane list arrives as one JSON field, because it is validated as a whole
// (every kind of invite must belong to exactly one lane) and a lane removed
// from it is archived, not deleted.
const laneInput = z.object({
  id: z.string().uuid().optional(),
  name: z.string().max(120),
  kind: z.enum(["invite", "public"]),
  handlesKnowsPersonally: z.boolean(),
  handlesGoodFitOnly: z.boolean(),
  handlesNeither: z.boolean(),
  publicSlug: z.string().max(60).nullable(),
  applicationRequired: z.boolean(),
  interviewRequired: z.boolean(),
  verification: z.enum(["none", "community_check"]),
  reportsNeeded: z.number().int().min(1).max(50).nullable(),
  supportShortcutCount: z.number().int().min(1).max(50).nullable(),
  openInCommunity: z.boolean(),
});

export async function saveAdmissionLanesAction(_prev: SettingsFormState, formData: FormData): Promise<SettingsFormState> {
  const actor = await requireMember();
  try {
    await requireAdmins(actor);
    let raw: unknown;
    try {
      raw = JSON.parse(String(formData.get("lanes") ?? "[]"));
    } catch {
      throw new AppError("The lanes couldn't be read — reload the page and try again");
    }
    const lanes: AdmissionLaneRule[] = z.array(laneInput).max(40).parse(raw);
    await saveCommunityLanes(actor, lanes);
  } catch (err) {
    return formState(err);
  }
  revalidatePath("/settings");
  revalidatePath("/invites");
  revalidatePath("/apply");
  revalidatePath("/recruitment");
  redirect("/settings?tab=recruitment&notice=updated");
}

const permissionGrantFields = z.object({
  moduleKey: z.enum(PERMISSION_MODULE_KEYS),
  taskId: z.string().uuid(),
});

// "Everyone has this permission" (docs/plans/archive/open-permissions-plan.md). A checkbox
// plus Save, not a toggle-on-change: this whole tab is deliberately zero-JS
// (the grant picker is a datalist, Remove is a plain form), and a control that
// flipped on click would be the one thing here that silently changed a
// Community's access the instant it was pressed.
//
// The open/closed state is a single fact — the row's existence — so this is
// one upsert or one delete rather than a set/clear pair. No task id is
// involved, so unlike the three grant actions above there is nothing for
// requireTaskInActorCommunity to check: the only inputs are a module key the
// caller may only name from the enum, and the acting member.
const moduleOpenFields = z.object({
  moduleKey: z.enum(PERMISSION_MODULE_KEYS),
  open: z.boolean(),
});

export async function setModuleOpenAction(formData: FormData) {
  const actor = await requireMember();

  try {
    await requireAdmins(actor);
    const { moduleKey, open } = moduleOpenFields.parse({
      moduleKey: String(formData.get("moduleKey") ?? ""),
      // An unchecked box submits nothing at all, so absence is the negative
      // case rather than an error.
      open: formData.get("open") === "on",
    });

    // setModuleOpen refuses the one non-openable module (D11) and reports it,
    // so a forged POST gets the same answer the UI would have given.
    if (!(await setModuleOpen(actor, moduleKey, open, {
      confirmedReportExposure: formData.get("confirmedReportExposure") === "on",
      confirmedBlastRadius: formData.get("confirmedBlastRadius") === "on",
    }))) {
      throw new AppError(
        `${PERMISSION_MODULE_LABELS[moduleKey]} can't be open to everyone — it needs someone named to notify.`,
      );
    }
  } catch (err) {
    redirectWithError(err, "permissions");
  }

  revalidatePath("/settings");
}

async function requireTaskInActorCommunity(taskId: string, communityId: string) {
  const [row] = await db
    .select({ id: task.id })
    .from(task)
    .where(and(eq(task.id, taskId), eq(task.communityId, communityId)));
  if (!row) {
    throw new NotFoundError("Task not found in your community");
  }
}

// Adds one more granting task for a module without touching any others
// already granting it (every grant is additive). This is the admin's attach
// from Settings, which is how the sensitive tier is attached; ordinary
// modules are attached on the task page (updateTaskPermissionGrantsAction).
export async function addPermissionGrantAction(formData: FormData) {
  const actor = await requireMember();
  const tab = String(formData.get("tab") ?? "") || undefined;

  try {
    await requireAdmins(actor);
    const { moduleKey, taskId } = permissionGrantFields.parse({
      moduleKey: String(formData.get("moduleKey") ?? ""),
      taskId: String(formData.get("taskId") ?? "").trim(),
    });
    await requireTaskInActorCommunity(taskId, actor.communityId);
    await addPermissionGrant(actor, moduleKey, taskId);
  } catch (err) {
    redirectWithError(err, tab);
  }

  revalidatePath("/settings");
}

export async function removePermissionGrantAction(formData: FormData) {
  const actor = await requireMember();
  const tab = String(formData.get("tab") ?? "") || undefined;

  try {
    await requireAdmins(actor);
    const { moduleKey, taskId } = permissionGrantFields.parse({
      moduleKey: String(formData.get("moduleKey") ?? ""),
      taskId: String(formData.get("taskId") ?? ""),
    });
    await removePermissionGrant(actor, moduleKey, taskId, {
      confirmedLastAdmin: formData.get("confirmedLastAdmin") === "on",
    });
  } catch (err) {
    redirectWithError(err, tab);
  }

  revalidatePath("/settings");
}

// The admin's branch ↔ module links (plan §2.2): which non-sensitive modules a
// branch's curators may hand out on tasks in that branch. The editor posts the
// branch's whole set; setBranchPermissionLinks diffs it and refuses sensitive
// modules.
export async function setBranchPermissionLinksAction(formData: FormData) {
  const actor = await requireMember();

  try {
    await requireAdmins(actor);
    const branchId = String(formData.get("branchId") ?? "");
    const moduleKeys = formData
      .getAll("moduleKeys")
      .map(String)
      .filter((k): k is PermissionModuleKey => (PERMISSION_MODULE_KEYS as readonly string[]).includes(k));
    await setBranchPermissionLinks(actor, branchId, moduleKeys);
  } catch (err) {
    redirectWithError(err, "permissions");
  }

  revalidatePath("/settings");
}

export async function createBranchAction(formData: FormData) {
  const actor = await requireMember();

  try {
    await requireAdmins(actor);
    const input = createBranchInput.parse({
      name: String(formData.get("name") ?? ""),
      description: String(formData.get("description") ?? "") || undefined,
    });
    await createBranch(actor, input);
  } catch (err) {
    redirectWithError(err, "general");
  }

  revalidatePath("/settings");
}

export async function updateBranchAction(_prev: SettingsFormState, formData: FormData): Promise<SettingsFormState> {
  const actor = await requireMember();
  const branchId = String(formData.get("branchId"));

  try {
    await requireAdmins(actor);
    const input = updateBranchInput.parse({
      name: String(formData.get("name") ?? ""),
      description: String(formData.get("description") ?? "") || undefined,
      defaultCallHasAgenda: triState(formData.get("defaultCallHasAgenda")),
      defaultCallNeedsSummary: triState(formData.get("defaultCallNeedsSummary")),
      defaultCallRequireRead: triState(formData.get("defaultCallRequireRead")),
    });
    await updateBranch(actor, branchId, input);
  } catch (err) {
    return formState(err);
  }

  revalidatePath("/settings");
  redirect("/settings?tab=general&notice=updated");
}

export async function deleteBranchAction(formData: FormData) {
  const actor = await requireMember();
  const branchId = String(formData.get("branchId"));

  try {
    await requireAdmins(actor);
    await deleteBranch(actor, branchId);
  } catch (err) {
    redirectWithError(err, "general");
  }

  revalidatePath("/settings");
}

// Phase 55 — see docs/spec.md's "Create new branch" needs its own
// check." confirmPendingBranch/rejectPendingBranch are already Admins-
// gated internally; the explicit requireAdmins call here just matches
// this file's own existing defense-in-depth posture for every other
// Branch write above.
export async function confirmPendingBranchAction(formData: FormData) {
  const actor = await requireMember();
  const branchId = String(formData.get("branchId"));

  try {
    await requireAdmins(actor);
    await confirmPendingBranch(actor, branchId);
  } catch (err) {
    redirectWithError(err, "general");
  }

  revalidatePath("/settings");
}

export async function rejectPendingBranchAction(formData: FormData) {
  const actor = await requireMember();
  const branchId = String(formData.get("branchId"));
  const reassignToBranchId = String(formData.get("reassignToBranchId"));

  try {
    await requireAdmins(actor);
    await rejectPendingBranch(actor, branchId, reassignToBranchId);
  } catch (err) {
    redirectWithError(err, "general");
  }

  revalidatePath("/settings");
}

// Only meaningful when criterionType is (or already is) cycle_type_count
// — see src/lib/settings/tiers.ts's requireValidCriterionConfig, which
// re-validates this shape regardless of what's built here.
function criterionConfigFromForm(formData: FormData): Record<string, unknown> | undefined {
  const cycleTypeId = String(formData.get("cycleTypeId") ?? "").trim();
  const minCountRaw = String(formData.get("minCount") ?? "").trim();
  if (!cycleTypeId && !minCountRaw) return undefined;
  return { cycleTypeId, minCount: minCountRaw ? Number(minCountRaw) : undefined };
}

export async function createTierAction(_prev: SettingsFormState, formData: FormData): Promise<SettingsFormState> {
  const actor = await requireMember();

  try {
    await requireAdmins(actor);
    const input = createTierInput.parse({
      name: String(formData.get("name") ?? ""),
      criterionType: String(formData.get("criterionType") ?? "manual"),
      criterionConfig: criterionConfigFromForm(formData),
    });
    await createTier(actor, input);
  } catch (err) {
    return formState(err);
  }

  revalidatePath("/settings");
  redirect("/settings?tab=permissions&notice=created");
}

export async function updateTierAction(formData: FormData) {
  const actor = await requireMember();
  const tierId = String(formData.get("tierId"));

  try {
    await requireAdmins(actor);
    const input = updateTierInput.parse({
      name: String(formData.get("name") ?? ""),
      criterionConfig: criterionConfigFromForm(formData),
    });
    await updateTier(actor, tierId, input);
  } catch (err) {
    redirectWithError(err, "permissions");
  }

  revalidatePath("/settings");
}

export async function deleteTierAction(formData: FormData) {
  const actor = await requireMember();
  const tierId = String(formData.get("tierId"));

  try {
    await requireAdmins(actor);
    await deleteTier(actor, tierId);
  } catch (err) {
    redirectWithError(err, "permissions");
  }

  revalidatePath("/settings");
}

export async function createCycleTypeAction(formData: FormData) {
  const actor = await requireMember();

  try {
    await requireAdmins(actor);
    const defaultSourceCycleId = String(formData.get("defaultSourceCycleId") ?? "").trim();
    const defaultPackId = String(formData.get("defaultPackId") ?? "").trim();
    const input = createCycleTypeInput.parse({
      name: String(formData.get("name") ?? ""),
      defaultSourceCycleId: defaultSourceCycleId || null,
      defaultPackId: defaultPackId || null,
    });
    await createCycleType(actor, input);
  } catch (err) {
    redirectWithError(err, undefined, "/manage-events/types");
  }

  revalidatePath("/manage-events", "layout");
  revalidatePath("/settings");
  redirect("/manage-events/types?notice=created");
}

export async function updateCycleTypeAction(formData: FormData) {
  const actor = await requireMember();
  const cycleTypeId = String(formData.get("cycleTypeId"));

  try {
    await requireAdmins(actor);
    const defaultSourceCycleId = String(formData.get("defaultSourceCycleId") ?? "").trim();
    const defaultPackId = String(formData.get("defaultPackId") ?? "").trim();
    const input = updateCycleTypeInput.parse({
      name: String(formData.get("name") ?? ""),
      defaultSourceCycleId: defaultSourceCycleId || null,
      defaultPackId: defaultPackId || null,
    });
    await updateCycleType(actor, cycleTypeId, input);
  } catch (err) {
    redirectWithError(err, undefined, "/manage-events/types");
  }

  revalidatePath("/manage-events", "layout");
  revalidatePath("/settings");
  redirect("/manage-events/types?notice=updated");
}

export async function deleteCycleTypeAction(formData: FormData) {
  const actor = await requireMember();
  const cycleTypeId = String(formData.get("cycleTypeId"));

  try {
    await requireAdmins(actor);
    await deleteCycleType(actor, cycleTypeId);
  } catch (err) {
    redirectWithError(err, undefined, "/manage-events/types");
  }

  revalidatePath("/manage-events", "layout");
  revalidatePath("/settings");
  redirect("/manage-events/types?notice=deleted");
}

// "|"-delimited rather than comma-split, unlike tags — an axis's
// optionLabels are full sentences (see the autonomy axis) that could
// themselves contain a comma.
function parseOptionLabels(raw: string): string[] {
  return raw
    .split("|")
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function createTraitAxisAction(_prev: SettingsFormState, formData: FormData): Promise<SettingsFormState> {
  const actor = await requireMember();

  try {
    await requireAdmins(actor);
    const optionLabels = parseOptionLabels(String(formData.get("optionLabels") ?? ""));
    const input = createTraitAxisInput.parse({
      key: String(formData.get("key") ?? "").trim(),
      lowLabel: String(formData.get("lowLabel") ?? ""),
      highLabel: String(formData.get("highLabel") ?? ""),
      optionLabels: optionLabels.length > 0 ? optionLabels : undefined,
      askAtOnboarding: checkboxOf(formData, "askAtOnboarding") ?? false,
      sortOrder: Number(formData.get("sortOrder") ?? 0) || 0,
    });
    await createTraitAxis(actor, input);
  } catch (err) {
    return formState(err);
  }

  revalidatePath("/settings");
  redirect("/settings?tab=profile-privacy&notice=created");
}

export async function updateTraitAxisAction(_prev: SettingsFormState, formData: FormData): Promise<SettingsFormState> {
  const actor = await requireMember();
  const axisId = String(formData.get("axisId"));

  try {
    await requireAdmins(actor);
    const optionLabels = parseOptionLabels(String(formData.get("optionLabels") ?? ""));
    const input = updateTraitAxisInput.parse({
      lowLabel: String(formData.get("lowLabel") ?? "") || undefined,
      highLabel: String(formData.get("highLabel") ?? "") || undefined,
      optionLabels,
      askAtOnboarding: checkboxOf(formData, "askAtOnboarding") ?? false,
      sortOrder: Number(formData.get("sortOrder") ?? 0) || 0,
    });
    await updateTraitAxis(actor, axisId, input);
  } catch (err) {
    return formState(err);
  }

  revalidatePath("/settings");
  redirect("/settings?tab=profile-privacy&notice=updated");
}

export async function archiveTraitAxisAction(formData: FormData) {
  const actor = await requireMember();
  const axisId = String(formData.get("axisId"));

  try {
    await requireAdmins(actor);
    await archiveTraitAxis(actor, axisId);
  } catch (err) {
    redirectWithError(err, "profile-privacy");
  }

  revalidatePath("/settings");
  redirect("/settings?tab=profile-privacy&notice=archived");
}

export async function unarchiveTraitAxisAction(formData: FormData) {
  const actor = await requireMember();
  const axisId = String(formData.get("axisId"));

  try {
    await requireAdmins(actor);
    await unarchiveTraitAxis(actor, axisId);
  } catch (err) {
    redirectWithError(err, "profile-privacy");
  }

  revalidatePath("/settings");
  redirect("/settings?tab=profile-privacy&notice=unarchived");
}

// A number field's min/max/step, or null when the builder left it blank.
// Shared by both profile-question actions; the same "blank means unset"
// rule the requiredBy date uses.
function numberOrNull(raw: FormDataEntryValue | null): number | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// The three audience routes, read from whichever fields the form left
// filled. One reader for the create form and the Access rules form so the
// two can't disagree about what "one route" means — and a route the form
// left blank comes back undefined rather than an empty string, because
// "no tier" and "the id of a tier that doesn't exist" are different
// mistakes and only the first is recoverable.
function readAudienceFields(formData: FormData) {
  const tierId = String(formData.get("unlockedByTierId") ?? "").trim();
  const taskId = String(formData.get("unlockedByTaskId") ?? "").trim();
  const moduleKey = String(formData.get("unlockedByGrantModuleKey") ?? "").trim();
  return {
    unlockedByAccompaniment: formData.get("unlockedByAccompaniment") === "on" ? true : undefined,
    unlockedByTierId: tierId || undefined,
    unlockedByTaskId: taskId || undefined,
    unlockedByGrantModuleKey: (moduleKey || undefined) as CreateSensitiveFieldAccessRuleInput["unlockedByGrantModuleKey"],
  };
}

export async function createProfileQuestionAction(_prev: SettingsFormState, formData: FormData): Promise<SettingsFormState> {
  const actor = await requireMember();
  try {
    await requireAdmins(actor);
    const scope = String(formData.get("scope") ?? "once_ever");
    // ProfileQuestionEditor.tsx (Phase 58's field-builder) emits one
    // hidden "options" input per option rather than a comma-joined
    // string — getAll reads the same repeated-name shape this codebase
    // already uses elsewhere (e.g. board's own bulk "taskIds").
    const options = formData.getAll("options").map(String).map((o) => o.trim()).filter(Boolean);
    const input = createProfileQuestionInput.parse({
      label: String(formData.get("label") ?? ""),
      helpText: String(formData.get("helpText") ?? "").trim() || null,
      responseType: String(formData.get("responseType") ?? "text"),
      options: options.length > 0 ? options : undefined,
      // Field-shape flags, serialized as hidden inputs by
      // ProfileQuestionEditor. Blank means "off" for the booleans
      // (it emits "on"/"" rather than omitting), and null for the
      // number bounds.
      multiline: formData.get("multiline") === "on",
      validation: String(formData.get("validation") || "none"),
      allowOther: formData.get("allowOther") === "on",
      min: numberOrNull(formData.get("min")),
      max: numberOrNull(formData.get("max")),
      step: numberOrNull(formData.get("step")),
      scope,
      phaseNameHint:
        scope === "phase" ? String(formData.get("phaseNameHint") ?? "").trim() || undefined : undefined,
      required: formData.get("required") === "on",
      requiredBy: String(formData.get("requiredBy") ?? "").trim() || null,
      allowDeferral: formData.get("allowDeferral") === "on",
      allowPreferNotToSay: formData.get("allowPreferNotToSay") === "on",
      feedsCapacitySignal: formData.get("feedsCapacitySignal") === "on",
      surfaces: formData.get("onboardingSurface") === "on" ? ["onboarding"] : [],
      // Restricted, with the audience named here rather than in a second
      // trip to the Access rules section. A rule can only name a question
      // that already exists, so the two are one decision and the create
      // path does both — see createProfileQuestion's insert/rule/flag
      // sequence. The rule fields are read with the same "exactly one"
      // discipline as the standalone form, and an empty set on a
      // restricted question is a refusal from the schema rather than a
      // question nobody can read.
      sensitive: formData.get("sensitive") === "on",
      audience: readAudienceFields(formData),
      emergencyAccess: formData.get("emergencyAccess") === "on",
    });
    await createProfileQuestion(actor, input);
  } catch (err) {
    return formState(err);
  }

  revalidatePath("/settings");
  redirect("/settings?tab=profile-privacy&notice=created");
}

export async function updateProfileQuestionAction(_prev: SettingsFormState, formData: FormData): Promise<SettingsFormState> {
  const actor = await requireMember();
  const questionId = String(formData.get("questionId"));

  try {
    await requireAdmins(actor);
    const options = formData.getAll("options").map(String).map((o) => o.trim()).filter(Boolean);
    const input = updateProfileQuestionInput.parse({
      label: String(formData.get("label") ?? "") || undefined,
      helpText: formData.has("helpText") ? String(formData.get("helpText") ?? "").trim() || null : undefined,
      responseType: String(formData.get("responseType") ?? "") || undefined,
      options,
      multiline: formData.get("multiline") === "on",
      validation: String(formData.get("validation") || "none") as "none" | "email" | "phone" | "url",
      allowOther: formData.get("allowOther") === "on",
      min: numberOrNull(formData.get("min")),
      max: numberOrNull(formData.get("max")),
      step: numberOrNull(formData.get("step")),
      required: formData.get("required") === "on",
      requiredBy: String(formData.get("requiredBy") ?? "").trim() || null,
      allowDeferral: formData.get("allowDeferral") === "on",
      allowPreferNotToSay: formData.get("allowPreferNotToSay") === "on",
      feedsCapacitySignal: formData.get("feedsCapacitySignal") === "on",
      publishedAsIndicator: formData.get("publishedAsIndicator") === "on",
      // No `sensitive` here — the update input has no such field at all,
      // which is the mechanism rather than a check. Emergency *is* still
      // mutable and deliberately so: switching it off discloses nothing,
      // and a Community should be able to stop advertising a standing
      // emergency reachability of its members' facts.
      //
      // The one asymmetry, and it is unresolved: switching it ON is a
      // widening, so it ought to require the same per-answer consent
      // `profile_answer_rule_consent` gives an access rule. It doesn't yet
      // — an Admin ticking this on a question that already has answers
      // makes every one of them emergency-reachable without asking. See
      // `extendAnswerConsent`'s sibling gap in sensitive-data.ts. Noted
      // here rather than in a TODO because it is a disclosure decision,
      // not a bug report.
      emergencyAccess: formData.get("emergencyAccess") === "on",
      surfaces: formData.get("onboardingSurface") === "on" ? ["onboarding"] : [],
    });
    await updateProfileQuestion(actor, questionId, input);
  } catch (err) {
    return formState(err);
  }

  revalidatePath("/settings");
  // The published aggregate is rendered on /community, not here, so a
  // publish/unpublish/re-gate has to invalidate that page too — a stale
  // /community would keep showing (or keep hiding) a breakdown the
  // community just changed its mind about.
  revalidatePath("/community");
  redirect("/settings?tab=profile-privacy&notice=updated");
}

export async function seedDefaultProfileQuestionsAction(_prev: SettingsFormState, formData: FormData): Promise<SettingsFormState> {
  const actor = await requireMember();

  try {
    await requireAdmins(actor);
    // The same guard the first-member path uses, and for the same reason:
    // a second run would silently double every question, which is the
    // kind of bug that looks like a data problem for ever afterwards.
    if (await hasProfileQuestions(actor.communityId)) {
      throw new AppError(
        "This Community already has questions, so the starter set wasn't added. Edit or archive what you have instead — a second set would be a duplicate of every one of them.",
      );
    }

    // Parsing lives in the lib, not here: this module is `"use server"`,
    // so a test cannot call it without a request context, and the parse is
    // exactly the kind of thing that needs one. It reads a real FormData
    // built with the same field names the review form renders.
    const choices = parseStarterSetChoices(formData);

    await seedDefaultProfileQuestions(actor, choices);
  } catch (err) {
    return formState(err);
  }

  revalidatePath("/settings");
  redirect("/settings?tab=profile-privacy&notice=created");
}

// Kitchen questions panel (Settings → Profile & Privacy). Which question
// feeds each of the kitchen's dietary signals. Neither action grants
// anyone access to anything: wiring a question chooses which answers the
// kitchen interprets, and the kitchen still reads them only through the
// question's own audience and each member's consent.
function kitchenSignalFrom(formData: FormData) {
  const parsed = z.enum(KITCHEN_SIGNALS).safeParse(String(formData.get("signal") ?? ""));
  if (!parsed.success) throw new AppError("Unknown kitchen signal");
  return parsed.data;
}

export async function setKitchenSignalAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await requireAdmins(actor);
    const signal = kitchenSignalFrom(formData);
    // Clearing is its own explicit request. A blank question on a plain
    // "use this one" submit is a mistake, not an instruction to unwire.
    const clear = formData.get("clear") === "1";
    const questionId = String(formData.get("questionId") ?? "").trim();
    if (!clear && !questionId) throw new AppError("Choose a question first");
    await setKitchenSignalQuestion(actor, signal, clear ? null : questionId);
  } catch (err) {
    redirectWithError(err, "profile-privacy");
  }
  revalidatePath("/settings");
  revalidatePath("/kitchen");
}

export async function addKitchenStarterQuestionAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await requireAdmins(actor);
    await addKitchenStarterQuestion(actor, kitchenSignalFrom(formData));
  } catch (err) {
    redirectWithError(err, "profile-privacy");
  }
  revalidatePath("/settings");
  revalidatePath("/kitchen");
}

export async function archiveProfileQuestionAction(formData: FormData) {
  const actor = await requireMember();
  const questionId = String(formData.get("questionId"));

  try {
    await requireAdmins(actor);
    await archiveProfileQuestion(actor, questionId);
  } catch (err) {
    redirectWithError(err, "profile-privacy");
  }

  revalidatePath("/settings");
  redirect("/settings?tab=profile-privacy&notice=archived");
}

export async function unarchiveProfileQuestionAction(formData: FormData) {
  const actor = await requireMember();
  const questionId = String(formData.get("questionId"));

  try {
    await requireAdmins(actor);
    await unarchiveProfileQuestion(actor, questionId);
  } catch (err) {
    redirectWithError(err, "profile-privacy");
  }

  revalidatePath("/settings");
  redirect("/settings?tab=profile-privacy&notice=unarchived");
}

export async function createSensitiveFieldAccessRuleAction(formData: FormData) {
  const actor = await requireMember();
  const screen = `/settings/questions/${String(formData.get("questionId") ?? "")}`;

  try {
    await requireAdmins(actor);
    const input = createSensitiveFieldAccessRuleInput.parse({
      fieldKey: String(formData.get("fieldKey") ?? "").trim() || null,
      questionId: String(formData.get("questionId") ?? "").trim() || null,
      unlockedByTaskId: String(formData.get("unlockedByTaskId") ?? "").trim() || null,
      unlockedByTierId: String(formData.get("unlockedByTierId") ?? "").trim() || null,
      unlockedByGrantModuleKey: String(formData.get("unlockedByGrantModuleKey") ?? "").trim() || null,
      unlockedByAccompaniment: formData.get("unlockedByAccompaniment") === "on" ? true : null,
    });
    await createSensitiveFieldAccessRule(actor, input);
  } catch (err) {
    redirectWithError(err, undefined, screen);
  }

  revalidatePath("/settings", "layout");
  // No redirect: one would reset the question form on the same screen, along with anything not saved yet.
}

export async function deleteSensitiveFieldAccessRuleAction(formData: FormData) {
  const actor = await requireMember();
  const screen = `/settings/questions/${String(formData.get("questionId") ?? "")}`;
  const ruleId = String(formData.get("ruleId"));

  try {
    await requireAdmins(actor);
    await deleteSensitiveFieldAccessRule(actor, ruleId);
  } catch (err) {
    redirectWithError(err, undefined, screen);
  }

  revalidatePath("/settings", "layout");
}

export async function createFormAction(_prev: SettingsFormState, formData: FormData): Promise<SettingsFormState> {
  const actor = await requireMember();

  try {
    await requireAdmins(actor);
    const input = createFormInput.parse({
      title: String(formData.get("title") ?? ""),
      description: String(formData.get("description") ?? "").trim() || undefined,
      fields: parseFieldsJson(String(formData.get("fieldsJson") ?? "[]")),
      audience: String(formData.get("audience") ?? "members"),
      allowAnonymous: formData.get("allowAnonymous") === "on",
    });
    await createForm(actor, input);
  } catch (err) {
    return formState(err);
  }

  revalidatePath("/settings");
  redirect("/settings?tab=forms&notice=created");
}

// New in Phase 58 — Form.fields (and title/description) are now
// editable post-creation through the same field-builder the create
// form uses, not just archivable. See src/lib/forms.ts's updateForm.
export async function updateFormAction(_prev: SettingsFormState, formData: FormData): Promise<SettingsFormState> {
  const actor = await requireMember();
  const formId = String(formData.get("formId"));

  try {
    await requireAdmins(actor);
    const input = updateFormInput.parse({
      title: String(formData.get("title") ?? "") || undefined,
      description: String(formData.get("description") ?? "").trim() || null,
      fields: parseFieldsJson(String(formData.get("fieldsJson") ?? "[]")),
      audience: String(formData.get("audience") ?? "") || undefined,
      allowAnonymous: formData.get("allowAnonymous") === "on",
    });
    await updateForm(actor, formId, input);
  } catch (err) {
    return formState(err);
  }

  revalidatePath("/settings");
  redirect("/settings?tab=forms&notice=updated");
}

export async function archiveFormAction(formData: FormData) {
  const actor = await requireMember();
  const formId = String(formData.get("formId"));

  try {
    await requireAdmins(actor);
    await archiveForm(actor, formId);
  } catch (err) {
    redirectWithError(err, "forms");
  }

  revalidatePath("/settings");
  redirect("/settings?tab=forms&notice=archived");
}

export async function unarchiveFormAction(formData: FormData) {
  const actor = await requireMember();
  const formId = String(formData.get("formId"));

  try {
    await requireAdmins(actor);
    await unarchiveForm(actor, formId);
  } catch (err) {
    redirectWithError(err, "forms");
  }

  revalidatePath("/settings");
  redirect("/settings?tab=forms&notice=unarchived");
}

export async function createConsentPurposeAction(_prev: SettingsFormState, formData: FormData): Promise<SettingsFormState> {
  const actor = await requireMember();

  try {
    await requireAdmins(actor);
    const gatesSensitiveField = String(formData.get("gatesSensitiveField") ?? "").trim();
    const input = createConsentPurposeInput.parse({
      key: String(formData.get("key") ?? "").trim(),
      label: String(formData.get("label") ?? "").trim(),
      noticeText: String(formData.get("noticeText") ?? "").trim(),
      requiresExplicit: checkboxOf(formData, "requiresExplicit") ?? false,
      gatesSensitiveField: gatesSensitiveField || null,
      gatesQuestionId: String(formData.get("gatesQuestionId") ?? "").trim() || null,
    });
    await createConsentPurpose(actor, input);
  } catch (err) {
    return formState(err);
  }

  revalidatePath("/settings");
  redirect("/settings?tab=profile-privacy&notice=created");
}

export async function deleteConsentPurposeAction(formData: FormData) {
  const actor = await requireMember();
  const purposeId = String(formData.get("purposeId"));

  try {
    await requireAdmins(actor);
    await deleteConsentPurpose(actor, purposeId);
  } catch (err) {
    redirectWithError(err, "profile-privacy");
  }

  revalidatePath("/settings");
}

// Connected agents (docs/plans/mcp-interface-plan.md D13). Two cards, so a
// notice that fails validation can't roll back an access change somebody just
// made, and the other way round. updateAgentSettings is the gate
// (requireAdmins, the settings history, the on-site lock); these only read the form.
export async function updateAgentAccessAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await updateAgentSettings(
      actor,
      updateAgentSettingsInput.parse({
        agentAccess: text(formData, "agentAccess"),
        agentAreas: checkboxGroup(formData, "agentAreas"),
      }),
    );
  } catch (err) {
    redirectWithError(err, "agents");
  }
  revalidatePath("/profile", "layout");
  revalidatePath("/settings");
}

export async function updateAgentNoticeAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await updateAgentSettings(
      actor,
      updateAgentSettingsInput.parse({
        agentNotice: text(formData, "agentNotice"),
        requireReconfirm: checkboxOf(formData, "requireReconfirm") ?? false,
      }),
    );
  } catch (err) {
    redirectWithError(err, "agents");
  }
  revalidatePath("/profile", "layout");
  revalidatePath("/settings");
}

export async function revokeAgentTokenAsAdminAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await revokeAgentTokenAsAdmin(actor, text(formData, "tokenId"));
  } catch (err) {
    redirectWithError(err, "agents");
  }
  revalidatePath("/profile", "layout");
  revalidatePath("/settings");
}
