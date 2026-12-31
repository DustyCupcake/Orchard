"use server";

import { ZodError } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireMember as requireRealMember } from "@/lib/api";
import { assertNotViewingAs } from "@/lib/view-as";
import {
  acceptJoinRequest,
  addComment,
  addCommentInput,
  addResource,
  addResourceInput,
  addTaskDependency,
  addWikiRevision,
  addWikiRevisionInput,
  claimAsShadow,
  claimOrRequestToJoin,
  confirmContinuing,
  pauseHolderGrants,
  raiseObjection,
  resolveObjection,
  resumeHolderGrants,
  withdrawObjection,
  confirmTaskMilestone,
  setTaskDeadline,
  setTaskMilestoneDone,
  createRequirement,
  createRequirementInput,
  createSignal,
  createSignalInput,
  createTaskMilestone,
  declineJoinRequest,
  deleteRequirement,
  deleteTaskMilestone,
  deescalateTask,
  endorseCandidacy,
  escalateTask,
  expressCandidacy,
  finishTask,
  finishWaitingTask,
  nominateForTask,
  nominateForTaskInput,
  parkTask,
  pingCoordinator,
  releaseTask,
  removeTaskDependency,
  resnoozeTask,
  resolvePing,
  resolveSignal,
  resumeTask,
  setOutgoing,
  setTaskConfirmation,
  splitSubtask,
  splitSubtaskInput,
  updateRequirement,
  updateRequirementInput,
  updateTask,
  updateTaskInput,
  updateTaskMilestone,
  waiveAndClaim,
  waiveAndClaimInput,
  withdrawCandidacy,
  withdrawJoinRequest,
  type MilestoneDateInput,
} from "@/lib/tasks";
import { createQuestion, createQuestionInput } from "@/lib/input-rounds";
import { applyTaskGrantSelection } from "@/lib/grant-attach";
import { AppError } from "@/lib/errors";
import type { ScreenFormState } from "@/components/ui/ScreenForm";

function redirectWithError(taskId: string, err: unknown, returnTo?: string | null): never {
  const base = returnTo ?? `/tasks/${taskId}`;
  if (err instanceof ZodError) {
    redirect(`${base}?error=${encodeURIComponent(err.issues[0]?.message ?? "Invalid input")}`);
  }
  if (err instanceof AppError) {
    redirect(`${base}?error=${encodeURIComponent(err.message)}`);
  }
  throw err;
}

// What this task's own form screens get back on a refusal, so that what was
// typed stays put (ScreenForm).
function formState(err: unknown): ScreenFormState {
  if (err instanceof ZodError) return { error: err.issues[0]?.message ?? "Invalid input" };
  if (err instanceof AppError) return { error: err.message };
  throw err;
}

// The edit screen (/tasks/[id]/edit) reuses this file's config actions
// (docs/plans/task-interface-plan.md D1); its forms carry a hidden
// `returnTo` so errors and revalidation land back there instead of on
// the read page. Constrained to this task's own paths so a forged field
// can't turn the error redirect into an open redirect.
function validReturnTo(taskId: string, formData: FormData): string | null {
  const returnTo = String(formData.get("returnTo") ?? "");
  return returnTo.startsWith(`/tasks/${taskId}`) ? returnTo : null;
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

export async function editWikiAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));

  try {
    const input = addWikiRevisionInput.parse({ content: String(formData.get("content") ?? "") });
    await addWikiRevision(actor, taskId, input);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
}

export async function addCommentAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));

  try {
    const input = addCommentInput.parse({ body: String(formData.get("body") ?? "") });
    await addComment(actor, taskId, input);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
}

export async function addResourceAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));

  try {
    const input = addResourceInput.parse({
      label: String(formData.get("label") ?? ""),
      url: String(formData.get("url") ?? ""),
      tag: String(formData.get("tag") ?? "") || undefined,
    });
    await addResource(actor, taskId, input);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
}

// Backs the details form on the task edit screen (/tasks/[id]/edit) —
// the only place a task's core fields (title, description, branch, cycle,
// phase, effort, capacity, critical, tags) are edited after creation.
// The everyday fields are for the task's holders and its curators; placement
// and criticality need curation (updateTask enforces both, and the form hides
// the latter from anyone who lacks it). Submitting a blank
// "No cycle" clears the cycle and likewise "No phase" clears the phase;
// updateTask itself guards the "phase belongs to the resulting cycle"
// invariant when the two are changed together. Saving returns to the
// read page (docs/plans/task-interface-plan.md D1).
export async function updateTaskAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  // A failed save stays on the edit screen (with its banner) rather than
  // bouncing the editor to the read page; a successful one still goes there.
  const returnTo = validReturnTo(taskId, formData);

  try {
    const title = String(formData.get("title") ?? "").trim();
    const description = String(formData.get("description") ?? "").trim();
    const branchId = String(formData.get("branchId") ?? "").trim();
    const cycleIdRaw = String(formData.get("cycleId") ?? "").trim();
    const phaseIdRaw = String(formData.get("phaseId") ?? "").trim();
    const tags = String(formData.get("tags") ?? "")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);

    const effort = String(formData.get("effort") ?? "one_off");
    const duration = String(formData.get("duration") ?? "");
    const hoursPerWeekRaw = String(formData.get("hoursPerWeek") ?? "");
    const effortMagnitude =
      effort === "one_off"
        ? { duration: duration || "few_hours" }
        : { hours_per_week: Number(hoursPerWeekRaw) || 1 };

    const capacityRaw = String(formData.get("capacity") ?? "");
    const cycleId = cycleIdRaw || null;

    // The edit form leaves out the structural fields (placement, critical)
    // for someone who does not curate this task, so absent fields mean
    // "leave alone", not "clear". The server enforces curation regardless
    // (updateTask); this only stops an honest edit being read as a move.
    const structureLocked = formData.get("structureLocked") === "1";

    const input = updateTaskInput.parse({
      title: title || undefined,
      description: description || undefined,
      tags,
      effort,
      effortMagnitude,
      capacity: capacityRaw ? Number(capacityRaw) : null,
      ...(structureLocked
        ? {}
        : {
            branchId: branchId || undefined,
            cycleId,
            phaseId: phaseIdRaw || null,
            critical: formData.get("critical") === "on",
          }),
    });

    await updateTask(actor, taskId, input);
  } catch (err) {
    redirectWithError(taskId, err, returnTo);
  }

  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/board");
  // The form lives on the edit screen; a saved task is read on the task
  // page, so a successful save sends the editor there rather than
  // leaving them on the form.
  redirect(`/tasks/${taskId}`);
}

// One date plus the parent-period choice. The server infers the
// canonical basis/value recipe; no offset/percent controls are submitted.
function milestoneDateFromForm(formData: FormData): MilestoneDateInput | undefined {
  const mode = String(formData.get("dateMode") ?? "absolute");
  const date = String(formData.get("date") ?? "").trim();
  if (mode === "relative" && !date) return undefined;
  if (mode === "absolute") return { type: "absolute", date };
  return {
    type: "relative",
    date,
    parent: String(formData.get("parentType") ?? "cycle") as "cycle" | "phase",
    phaseId: String(formData.get("milestonePhaseId") ?? "").trim() || null,
  };
}

export async function addMilestoneAction(_prev: ScreenFormState, formData: FormData): Promise<ScreenFormState> {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));

  try {
    const date = milestoneDateFromForm(formData);
    if (!date) throw new AppError("A milestone date is required");
    await createTaskMilestone(actor, taskId, {
      label: String(formData.get("label") ?? ""),
      date,
      isDeadline: formData.get("isDeadline") === "on",
    });
  } catch (err) {
    return formState(err);
  }

  revalidatePath(`/tasks/${taskId}`);
  redirect(`/tasks/${taskId}/edit?notice=milestone_added#milestones`);
}

export async function updateMilestoneAction(_prev: ScreenFormState, formData: FormData): Promise<ScreenFormState> {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  const milestoneId = String(formData.get("milestoneId"));

  try {
    // A blank label means "leave the name alone", not "clear it" — map
    // it to undefined rather than letting it fail
    // updateTaskMilestoneInput's min(1) check.
    const label = String(formData.get("label") ?? "").trim() || undefined;
    await updateTaskMilestone(actor, milestoneId, {
      label,
      date: milestoneDateFromForm(formData),
      isDeadline: formData.get("isDeadline") === "on",
    });
  } catch (err) {
    return formState(err);
  }

  revalidatePath(`/tasks/${taskId}`);
  redirect(`/tasks/${taskId}/edit?notice=updated#milestones`);
}

// Also how a holder rejects a still-pending proposal — see
// deleteTaskMilestone's own comment.
export async function deleteMilestoneAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  const returnTo = validReturnTo(taskId, formData);
  const milestoneId = String(formData.get("milestoneId"));

  try {
    await deleteTaskMilestone(actor, milestoneId);
  } catch (err) {
    redirectWithError(taskId, err, returnTo);
  }

  revalidatePath(`/tasks/${taskId}`);
  if (returnTo) revalidatePath(returnTo);
}

export async function confirmMilestoneAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  const milestoneId = String(formData.get("milestoneId"));

  try {
    await confirmTaskMilestone(actor, milestoneId);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
}

// A holder says a milestone is done, or puts it back. For a check-in that is what stops it being due.
export async function setMilestoneDoneAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  const milestoneId = String(formData.get("milestoneId"));
  const done = String(formData.get("done")) === "true";

  try {
    await setTaskMilestoneDone(actor, milestoneId, done);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/dashboard");
}

export async function splitSubtaskAction(_prev: ScreenFormState, formData: FormData): Promise<ScreenFormState> {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));

  const effort = String(formData.get("effort"));
  const duration = String(formData.get("duration") ?? "");
  const hoursPerWeekRaw = String(formData.get("hoursPerWeek") ?? "");
  const effortMagnitude =
    effort === "one_off"
      ? { duration: duration || "few_hours" }
      : { hours_per_week: Number(hoursPerWeekRaw) || 1 };

  const capacityRaw = String(formData.get("capacity") ?? "");

  let created;
  try {
    const input = splitSubtaskInput.parse({
      title: String(formData.get("title") ?? ""),
      description: String(formData.get("description") ?? ""),
      effort,
      effortMagnitude,
      capacity: capacityRaw ? Number(capacityRaw) : undefined,
      critical: formData.get("critical") === "on",
    });
    created = await splitSubtask(actor, taskId, input);
  } catch (err) {
    return formState(err);
  }

  revalidatePath(`/tasks/${taskId}`);
  redirect(`/tasks/${created.id}`);
}

export async function acceptJoinRequestAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  const requestId = String(formData.get("requestId"));

  try {
    await acceptJoinRequest(actor, taskId, requestId);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/board");
}

export async function declineJoinRequestAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  const requestId = String(formData.get("requestId"));
  const reason = String(formData.get("reason") ?? "") || null;

  try {
    await declineJoinRequest(actor, taskId, requestId, { reason });
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
}

export async function withdrawJoinRequestAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  const requestId = String(formData.get("requestId"));

  try {
    await withdrawJoinRequest(actor, taskId, requestId);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/board");
}

export async function expressCandidacyAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));

  try {
    await expressCandidacy(actor, taskId);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
}

export async function endorseCandidacyAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  const candidacyId = String(formData.get("candidacyId"));

  try {
    await endorseCandidacy(actor, taskId, candidacyId);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/board");
}

export async function withdrawCandidacyAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  const candidacyId = String(formData.get("candidacyId"));

  try {
    await withdrawCandidacy(actor, taskId, candidacyId);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
}

export async function claimAsShadowAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));

  try {
    await claimAsShadow(actor, taskId);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/board");
}

export async function stopShadowingAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));

  try {
    await releaseTask(actor, taskId);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/board");
}

export async function setOutgoingAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  const outgoing = formData.get("outgoing") === "true";

  try {
    await setOutgoing(actor, taskId, outgoing);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
}

// "Still doing this": a holder confirming they are continuing a task that asks
// for it (docs/plans/permissions-overhaul-plan.md §2.6). One click; it restores
// a holder whose confirmation lapsed if nobody has taken their seat.
export async function confirmContinuingAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  const returnTo = validReturnTo(taskId, formData);

  try {
    await confirmContinuing(actor, taskId);
  } catch (err) {
    redirectWithError(taskId, err, returnTo);
  }

  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/dashboard");
  if (returnTo) revalidatePath(returnTo);
}

// The two confirmation settings on the edit screen: whether holders confirm,
// and the period (blank = the community default). Structural, so the server
// asks for curation, and an admin if the task carries a sensitive grant.
export async function updateTaskConfirmationAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  const returnTo = validReturnTo(taskId, formData);

  try {
    const periodRaw = String(formData.get("confirmationPeriodMonths") ?? "").trim();
    await setTaskConfirmation(actor, taskId, {
      required: formData.get("confirmationRequired") === "on",
      periodMonths: periodRaw ? Number(periodRaw) : null,
    });
  } catch (err) {
    redirectWithError(taskId, err, returnTo);
  }

  revalidatePath(`/tasks/${taskId}`);
  if (returnTo) revalidatePath(returnTo);
}

// The plain, ungated claim — the header's primary action on an
// unclaimed (or joinable claimed) task. Distinct from confirmClaimAction
// below: that's the coordinator self-assign *confirmation* path, which
// passes { confirmed: true } to skip the check this one enforces. A
// coordinator on an unclaimed or flagged task is routed to the latter
// via components/tasks/ClaimGate.tsx, which is a dialog around the
// button rather than a banner in place of it.
export async function claimAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));

  try {
    await claimOrRequestToJoin(actor, taskId);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/board");
}

// The coordinator answering "yes" in the self-assign dialog — see
// docs/spec.md's Coordination mechanics. The dialog's other two options
// are nominateForTaskAction (ask someone instead) and flagForGroupAction
// (below), which reuses the anonymous task signal mechanism rather than
// inventing a fourth one. The "suggest a person" option spec lists is
// deliberately gone: it only wrote task.suggested_member_id, which
// nothing in the app read back, so it was a button that told nobody — the
// dashboard's suggestion module reads that column now, but the ask itself
// has to be a real nomination for anyone to actually hear it.
export async function confirmClaimAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));

  try {
    await claimOrRequestToJoin(actor, taskId, { confirmed: true });
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/board");
}

// The self-assign dialog's third option — "flag it for the group",
// spec's own third choice. This is the **escalation**, the same call the
// ⋯ menu's Escalate makes and the same one the Coordinator-initiated
// check-in paragraph describes: it puts the task on the shared Escalation
// queue, which every coordinator community-wide sees rather than only
// this branch's, and which is the mechanism behind "cross-branch
// placement is encouraged" — a coordinator who decides someone else
// should take this needs to reach coordinators who don't cover their
// branch at all, which is exactly what a branch-scoped nudge cannot do.
//
// It was a `createSignal` call before, which is a genuinely different
// thing: an anonymous, dismissable nudge visible only to this task's own
// branch coordinators. Both are worth having — the signal is spec's own
// "anonymous task signal", and it's how a non-coordinator raises a
// concern — but the dialog's "for the group" is the cross-branch one,
// and escalating is also visible to the wider community as an "escalated"
// tag, which is a real disclosure and the reason this isn't a quiet
// nudge.
//
// The task's own ⋯ menu keeps its Escalate row, because a coordinator
// escalating something they don't intend to claim is a normal thing to
// do; this is the same act offered at the moment the coordinator has
// just decided not to take the task themselves, which is when it is most
// likely.
export async function flagForGroupAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));

  try {
    await escalateTask(actor, taskId);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/board");
  revalidatePath("/dashboard");
}

export async function waiveAndClaimAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));

  try {
    const input = waiveAndClaimInput.parse({
      memberId: String(formData.get("memberId") ?? ""),
      reason: String(formData.get("reason") ?? ""),
    });
    await waiveAndClaim(actor, taskId, input);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/board");
}

export async function nominateForTaskAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));

  try {
    const input = nominateForTaskInput.parse({
      memberId: String(formData.get("memberId") ?? ""),
      message: String(formData.get("message") ?? "").trim() || null,
    });
    await nominateForTask(actor, taskId, input);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/board");
  revalidatePath("/dashboard");
}

export async function createSignalAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));

  try {
    const input = createSignalInput.parse({ kind: String(formData.get("kind") ?? "") });
    await createSignal(actor, taskId, input);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
}

export async function resolveSignalAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  const signalId = String(formData.get("signalId"));

  try {
    await resolveSignal(actor, taskId, signalId);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
}

export async function pingCoordinatorAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));

  try {
    await pingCoordinator(actor, taskId);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
}

export async function resolvePingAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  const pingId = String(formData.get("pingId"));

  try {
    await resolvePing(actor, taskId, pingId);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
}

export async function createQuestionAction(_prev: ScreenFormState, formData: FormData): Promise<ScreenFormState> {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));

  try {
    const responseType = String(formData.get("responseType") ?? "text");
    const options = String(formData.get("options") ?? "")
      .split(",")
      .map((o) => o.trim())
      .filter(Boolean);
    const deadline = String(formData.get("deadline") ?? "").trim();
    const input = createQuestionInput.parse({
      text: String(formData.get("text") ?? ""),
      responseType,
      options: options.length > 0 ? options : undefined,
      // The question screen is a plain form, so it
      // carries only the long/written flag; the rest default off and are
      // editable through the richer surfaces.
      multiline: formData.get("multiline") === "on",
      deadline: deadline ? new Date(deadline).toISOString() : undefined,
      priority: formData.get("priority") === "on",
    });
    await createQuestion(actor, taskId, input);
  } catch (err) {
    return formState(err);
  }

  revalidatePath(`/tasks/${taskId}`);
  redirect(`/tasks/${taskId}?notice=question_queued`);
}

// Shared by add/update — builds the one value key a given type actually
// needs from whichever of the form's four (type-specific) fields was
// filled in, matching createRequirementInput/updateRequirementInput's
// own superRefine (see src/lib/tasks/requirements.ts).
function requirementValueFromFormData(type: string, formData: FormData): Record<string, unknown> {
  switch (type) {
    case "tier":
      return { tierId: String(formData.get("requirementTierId") ?? "") };
    case "language":
      return { language: String(formData.get("requirementLanguage") ?? "") };
    case "completed_task":
      return { taskId: String(formData.get("requirementCompletedTaskId") ?? "") };
    default:
      return { flag: String(formData.get("requirementFlag") ?? "") };
  }
}

export async function addRequirementAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  const returnTo = validReturnTo(taskId, formData);

  try {
    const type = String(formData.get("requirementType") ?? "");
    const mode = String(formData.get("requirementMode") ?? "individual_gate");
    const input = createRequirementInput.parse({
      type,
      mode,
      value: requirementValueFromFormData(type, formData),
    });
    await createRequirement(actor, taskId, input);
  } catch (err) {
    redirectWithError(taskId, err, returnTo);
  }

  revalidatePath(`/tasks/${taskId}`);
  if (returnTo) revalidatePath(returnTo);
}

export async function updateRequirementAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  const returnTo = validReturnTo(taskId, formData);
  const requirementId = String(formData.get("requirementId"));

  try {
    const type = String(formData.get("requirementType") ?? "");
    const input = updateRequirementInput.parse({
      value: requirementValueFromFormData(type, formData),
    });
    await updateRequirement(actor, taskId, requirementId, input);
  } catch (err) {
    redirectWithError(taskId, err, returnTo);
  }

  revalidatePath(`/tasks/${taskId}`);
  if (returnTo) revalidatePath(returnTo);
}

export async function deleteRequirementAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  const returnTo = validReturnTo(taskId, formData);
  const requirementId = String(formData.get("requirementId"));

  try {
    await deleteRequirement(actor, taskId, requirementId);
  } catch (err) {
    redirectWithError(taskId, err, returnTo);
  }

  revalidatePath(`/tasks/${taskId}`);
  if (returnTo) revalidatePath(returnTo);
}

export async function addDependencyAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  const returnTo = validReturnTo(taskId, formData);
  const dependsOnTaskIds = formData
    .getAll("dependsOnTaskIds")
    .map(String)
    .filter(Boolean);

  try {
    for (const dependsOnTaskId of dependsOnTaskIds) {
      await addTaskDependency(actor, taskId, dependsOnTaskId);
    }
  } catch (err) {
    redirectWithError(taskId, err, returnTo);
  }

  revalidatePath(`/tasks/${taskId}`);
  if (returnTo) revalidatePath(returnTo);
}

export async function removeDependencyAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  const returnTo = validReturnTo(taskId, formData);
  const dependsOnTaskId = String(formData.get("dependsOnTaskId"));

  try {
    await removeTaskDependency(actor, taskId, dependsOnTaskId);
  } catch (err) {
    redirectWithError(taskId, err, returnTo);
  }

  revalidatePath(`/tasks/${taskId}`);
  if (returnTo) revalidatePath(returnTo);
}

// The task-side entry point onto the PermissionGrant rows the settings
// panel's Access & permissions tab edits. One underlying code path; who may
// attach or remove which module is decided per module by resolveGrantAttach
// (src/lib/grant-attach.ts: the sensitive / branch-linked / unlinked tiers of
// docs/plans/permissions-overhaul-plan.md §2.2), re-checked here server-side
// because a forged POST could reach this without ever seeing the UI.
//
// Diffs the requested set against a fresh DB read of what this task currently
// grants (never the form's own stale render-time snapshot) so a concurrent
// change elsewhere can't get silently clobbered, then touches only the
// modules that differ. A module the actor may not attach or remove is left
// exactly as it is, silently: the form posts the whole checked set, and a
// curator who cannot see (or cannot change) a module must not lose it just
// because it was absent from what they could submit. A grant's scope was
// never a form field here (docs/plans/archive/cycle-scope-remediation-plan.md §2.1): it
// comes from this task's own placement (task.cycleId), so adding a module
// means exactly "this task now also grants this module" (any other task
// granting it keeps doing so) and "remove" simply drops this task's row.
export async function updateTaskPermissionGrantsAction(_prev: ScreenFormState, formData: FormData): Promise<ScreenFormState> {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  const selectedModuleKeys = new Set(formData.getAll("moduleKeys").map(String));

  try {
    await applyTaskGrantSelection(actor, taskId, selectedModuleKeys);
  } catch (err) {
    return formState(err);
  }

  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/settings");
  redirect(`/tasks/${taskId}/edit?notice=updated#permissions`);
}

export async function escalateTaskAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));

  try {
    await escalateTask(actor, taskId);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/escalation");
}

export async function deescalateTaskAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));

  try {
    await deescalateTask(actor, taskId);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/escalation");
}

// "It carries on": the answer to a passed date, in place of a button that only
// put the question off (docs/plans/task-flagging-plan.md F11).
export async function setTaskDeadlineAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));

  try {
    await setTaskDeadline(actor, taskId, String(formData.get("date") ?? ""));
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/board");
  revalidatePath("/dashboard");
}

export async function finishWaitingTaskAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));

  try {
    await finishWaitingTask(actor, taskId);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/board");
  revalidatePath("/dashboard");
}

export async function resnoozeTaskAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  const nextCheckinAt = String(formData.get("nextCheckinAt"));
  const waitingNote = String(formData.get("waitingNote") ?? "").trim() || undefined;

  try {
    await resnoozeTask(actor, taskId, {
      nextCheckinAt: new Date(nextCheckinAt),
      waitingNote,
    });
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/board");
  revalidatePath("/dashboard");
}

export async function parkAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  const nextCheckinAt = String(formData.get("nextCheckinAt"));
  const waitingNote = String(formData.get("waitingNote") ?? "").trim() || undefined;

  try {
    await parkTask(actor, taskId, {
      nextCheckinAt: new Date(nextCheckinAt),
      waitingNote,
    });
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/board");
  revalidatePath("/dashboard");
}

export async function finishAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));

  try {
    await finishTask(actor, taskId);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/board");
  revalidatePath("/dashboard");
}

export async function releaseAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));

  try {
    await releaseTask(actor, taskId);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/board");
  revalidatePath("/dashboard");
}

export async function resumeAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));

  try {
    await resumeTask(actor, taskId);
  } catch (err) {
    redirectWithError(taskId, err);
  }

  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/board");
  revalidatePath("/dashboard");
}

// Concerns about a holder (permissions overhaul plan §2.8). Anyone may raise one,
// at any time, with a reason; the handlers of a conduct concern may pause and
// resume the holder's grants and settle it.
// Returns state (for useActionState in RaiseConcern) so the form can close and
// confirm at once; a failure still redirects with ?error=, as elsewhere here.
export async function raiseObjectionAction(_prev: { raised: boolean }, formData: FormData): Promise<{ raised: boolean }> {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  try {
    const kind = String(formData.get("kind")) === "conduct" ? "conduct" : "work";
    await raiseObjection(actor, taskId, String(formData.get("holderMemberId")), kind, String(formData.get("reason") ?? ""));
  } catch (err) {
    redirectWithError(taskId, err);
  }
  revalidatePath(`/tasks/${taskId}`);
  return { raised: true };
}

export async function withdrawObjectionAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  try {
    await withdrawObjection(actor, String(formData.get("objectionId")));
  } catch (err) {
    redirectWithError(taskId, err);
  }
  revalidatePath(`/tasks/${taskId}`);
}

export async function pauseHolderGrantsAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  const returnTo = validReturnTo(taskId, formData);
  try {
    await pauseHolderGrants(actor, String(formData.get("objectionId")), String(formData.get("reason") ?? ""));
  } catch (err) {
    redirectWithError(taskId, err, returnTo);
  }
  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/conflict-reports");
}

export async function resumeHolderGrantsAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  try {
    await resumeHolderGrants(actor, String(formData.get("objectionId")));
  } catch (err) {
    redirectWithError(taskId, err);
  }
  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/conflict-reports");
}

export async function resolveObjectionAction(formData: FormData) {
  const actor = await requireMember();
  const taskId = String(formData.get("taskId"));
  try {
    await resolveObjection(actor, String(formData.get("objectionId")), String(formData.get("note") ?? ""));
  } catch (err) {
    redirectWithError(taskId, err);
  }
  revalidatePath(`/tasks/${taskId}`);
}
