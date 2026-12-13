"use server";

import { ZodError } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireMember as requireRealMember } from "@/lib/api";
import { assertNotViewingAs } from "@/lib/view-as";
import { respondToNomination, respondToNominationInput } from "@/lib/tasks";
import { askForSomeoneElse, claimAccompanimentTask, setMyShares } from "@/lib/accompaniment";
import { dismissMySuggestion } from "@/lib/tasks/suggestions";
import { setTaskMilestoneDone } from "@/lib/tasks/milestones";
import { answerCompanionRequest } from "@/lib/recruitment/interview-companions";
import { listOutstandingQuestions } from "@/lib/profile-questions/answers";
import { declareParticipation, declareParticipationInput } from "@/lib/participation";
import { decideTierRequest } from "@/lib/tier-requests";
import { AppError } from "@/lib/errors";

function redirectWithError(err: unknown): never {
  if (err instanceof ZodError) {
    redirect(`/dashboard?error=${encodeURIComponent(err.issues[0]?.message ?? "Invalid input")}`);
  }
  if (err instanceof AppError) {
    redirect(`/dashboard?error=${encodeURIComponent(err.message)}`);
  }
  throw err;
}

// The in-app mirror of the emailed one-click links — see
// src/lib/tasks/nominations.ts and src/app/api/task-nominations/respond/route.ts.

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

export async function respondToNominationAction(formData: FormData) {
  const actor = await requireMember();
  const nominationId = String(formData.get("nominationId"));

  try {
    const input = respondToNominationInput.parse({ response: String(formData.get("response") ?? "") });
    await respondToNomination(actor, nominationId, input);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/dashboard");
  revalidatePath("/board");
}

// The one-click declare-joining control on this page's event cards and
// coming ribbon (src/components/EventParticipation.tsx). Status only —
// arrival/departure dates and the note stay on /participation's own full
// form, which this never overwrites (declareParticipation treats an
// omitted field as "leave it alone").
//
// After recording, this checks whether the event has questions of its own
// still unanswered and hands the member straight to them, rather than
// leaving required information to be collected by the sidebar badge and
// the shell banner alone. The Dashboard is where the whole flow starts,
// so this is the only place the "declare, then answer" pairing exists.
export async function declareEventStatusAction(formData: FormData) {
  const actor = await requireMember();
  const cycleId = String(formData.get("cycleId"));

  let eventQuestions = 0;
  try {
    const input = declareParticipationInput.parse({
      status: String(formData.get("status") ?? "unknown"),
    });
    await declareParticipation(actor, cycleId, input);

    // Only event-scoped questions — the once-ever ones are that member's
    // own standing facts and shouldn't hijack the flow they just started.
    eventQuestions = (await listOutstandingQuestions(actor, { cycleId })).filter(
      (q) => q.question.scope !== "once_ever",
    ).length;
  } catch (err) {
    redirectWithError(err);
  }

  // The declaration moves the participant count the cards and the
  // Community snapshot both render, and (for a first declaration) the
  // nav switcher's own "coming to" aggregate — hence the layout-wide
  // revalidate.
  revalidatePath("/dashboard");
  revalidatePath("/community");
  revalidatePath("/participation");
  revalidatePath("/", "layout");

  // Redirecting only after the revalidations, and outside the try, so
  // this isn't caught by its own error handling on the way out.
  if (eventQuestions > 0) {
    redirect(`/questions?cycle=${encodeURIComponent(cycleId)}`);
  }
}

// Confirming or declining someone's request for a manual tier. The lib
// decides who may (an Admin, or a member already in that tier — never the
// requester, bar an Admin); this only carries the click.
export async function decideTierRequestAction(formData: FormData) {
  const actor = await requireMember();
  const decision = String(formData.get("decision") ?? "") === "approved" ? "approved" : "declined";
  try {
    await decideTierRequest(actor, String(formData.get("requestId") ?? ""), decision);
  } catch (err) {
    redirectWithError(err);
  }
  revalidatePath("/dashboard");
}

// "Ask for someone else" on the new member's own card (docs/plans/accompaniment-plan.md §3.6): the
// task goes back to unclaimed and nothing is held against anyone.
export async function askForSomeoneElseAction() {
  await assertNotViewingAs();
  const actor = await requireRealMember();
  try {
    await askForSomeoneElse(actor);
  } catch (err) {
    redirectWithError(err);
  }
  revalidatePath("/dashboard");
}

// "I'll accompany them" on a suggestion (docs/plans/accompaniment-plan.md §3.5): the ordinary claim,
// so a requirement the task carries (a tier, say) is checked exactly as it is anywhere else. Only
// the accompaniment task this member was suggested on is claimed directly; any other task id goes
// through the normal claim-or-request path (claimAccompanimentTask).
export async function claimAccompanimentAction(formData: FormData) {
  await assertNotViewingAs();
  const actor = await requireRealMember();
  try {
    await claimAccompanimentTask(actor, String(formData.get("taskId") ?? ""));
  } catch (err) {
    redirectWithError(err);
  }
  revalidatePath("/dashboard");
}

// "Not me": hides the prompt from this member's dashboard and does nothing else.
export async function dismissAccompanimentSuggestionAction(formData: FormData) {
  await assertNotViewingAs();
  const actor = await requireRealMember();
  try {
    await dismissMySuggestion(actor, String(formData.get("taskId") ?? ""));
  } catch (err) {
    redirectWithError(err);
  }
  revalidatePath("/dashboard");
}

// "Done" on a check-in that is due (docs/plans/accompaniment-plan.md §5).
export async function completeCheckInAction(formData: FormData) {
  await assertNotViewingAs();
  const actor = await requireRealMember();
  try {
    await setTaskMilestoneDone(actor, String(formData.get("milestoneId") ?? ""), true);
  } catch (err) {
    redirectWithError(err);
  }
  revalidatePath("/dashboard");
}

// What the new member lets their accompanier see beyond the basics (docs/plans/accompaniment-plan.md §4.2):
// a plain form of checkboxes, so an unticked one is "no". Made for whoever is accompanying them now.
export async function setMySharesAction(formData: FormData) {
  await assertNotViewingAs();
  const actor = await requireRealMember();
  try {
    await setMyShares(actor, {
      axes: formData.get("axes") === "on",
      contribution: formData.get("contribution") === "on",
      answers: formData.get("answers") === "on",
    });
  } catch (err) {
    redirectWithError(err);
  }
  revalidatePath("/dashboard");
}

// "I'd like to come" / "Not this time" on a request to be at an interview as company (docs/plans/
// accompaniment-plan.md §6). A no needs no reason and tells nobody.
export async function answerCompanionRequestAction(formData: FormData) {
  await assertNotViewingAs();
  const actor = await requireRealMember();
  try {
    await answerCompanionRequest(actor, String(formData.get("arrivalId") ?? ""), formData.get("accept") === "1");
  } catch (err) {
    redirectWithError(err);
  }
  revalidatePath("/dashboard");
}
