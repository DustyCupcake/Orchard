"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { getCurrentMember } from "@/lib/session";
import { AppError } from "@/lib/errors";
import { computeGettingStarted, nextHrefAfter, type GettingStartedStepKey } from "@/lib/getting-started";
import { completeOnboarding } from "@/lib/onboarding";
import { declareParticipation, declareParticipationInput } from "@/lib/participation";
import { answerProfileQuestion, getProfileQuestion, listProfileQuestionsByIds } from "@/lib/profile-questions";
import { upsertMemberAxisValue } from "@/lib/trait-axes";
import { fieldValueFromFormData, toFieldShape } from "@/lib/field-shape";
import { claimOrRequestToJoin } from "@/lib/tasks/join-requests";
import { setMyAccompanimentOffer } from "@/lib/accompaniment-offers";
import { setRecruitmentSubscriptionActive } from "@/lib/recruitment/subscriptions";

// The walkthrough's writes (docs/plans/getting-started-plan.md §3). Each one
// does what the app's existing page for the same thing does, through the same
// library call, and then moves on: to the next unfinished step, or back to the
// same page when there's more to do on it. Errors come back to the page they
// came from as `?error=`.
//
// `getCurrentMember`, never the View-as target: these write the member's own
// answers (see context.ts).

async function requireMember() {
  const current = await getCurrentMember();
  if (!current) redirect("/login");
  return current;
}

/** `href` with `key=value` added to its query. */
function withParam(href: string, key: string, value: string) {
  return `${href}${href.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;
}

function errorMessage(err: unknown): string | null {
  if (err instanceof ZodError) return err.issues[0]?.message ?? "Invalid input";
  if (err instanceof AppError) return err.message;
  return null;
}

function revalidateShell() {
  revalidatePath("/", "layout");
}

/**
 * Where to go once a step is saved. Read fresh, after the write, so a step
 * the save just finished isn't offered again.
 */
async function nextAfterSave(memberId: string, key: GettingStartedStepKey, cycleId: string | null, saved: string) {
  const fresh = await getCurrentMember();
  if (!fresh || fresh.id !== memberId) redirect("/login");
  const gs = await computeGettingStarted(fresh);
  return withParam(nextHrefAfter(gs, key, cycleId), "saved", saved);
}

/** The intro's "Let's start": the welcome cards have been seen. */
export async function startWalkthroughAction() {
  const current = await requireMember();
  await completeOnboarding(current);
  const gs = await computeGettingStarted(current);
  redirect(gs.next?.href ?? "/getting-started/done");
}

export async function declareComingAction(formData: FormData) {
  const current = await requireMember();
  const cycleId = String(formData.get("cycleId") ?? "");
  const back = `/getting-started/event/${cycleId}`;
  const status = String(formData.get("status") ?? "");
  try {
    // Only status and dates are asked here. declareParticipation leaves any
    // field that is left out as it was, so times, meals and a note given on
    // the event page survive a pass through the walkthrough.
    if (!["coming", "maybe", "not_coming"].includes(status)) {
      throw new AppError("Choose one of the answers, or use “Do this later”.");
    }
    const input = declareParticipationInput.parse({
      status,
      arrivalDate: String(formData.get("arrivalDate") ?? "").trim() || null,
      departureDate: String(formData.get("departureDate") ?? "").trim() || null,
    });
    await declareParticipation(current, cycleId, input);
  } catch (err) {
    const message = errorMessage(err);
    if (message) redirect(withParam(back, "error", message));
    throw err;
  }
  revalidateShell();
  redirect(await nextAfterSave(current.id, "coming", cycleId, "coming"));
}

/**
 * One question answered (or deferred, or declined) on the questions step.
 * Stays on the step until every question on it has an answer, then moves on.
 */
export async function answerWalkthroughQuestionAction(formData: FormData) {
  const current = await requireMember();
  const questionId = String(formData.get("questionId"));
  const cycleId = String(formData.get("cycleId") ?? "").trim() || null;
  const back = cycleId ? `/getting-started/questions?cycle=${encodeURIComponent(cycleId)}` : "/getting-started/questions";
  const submitted = formData.getAll("status").map(String);
  const status = submitted.includes("declined") ? "declined" : submitted.includes("deferred") ? "deferred" : "answered";
  try {
    const question = await getProfileQuestion(current, questionId);
    const value = fieldValueFromFormData(toFieldShape(question), formData, "value");
    await answerProfileQuestion(current, questionId, {
      status,
      value: status === "answered" ? value : undefined,
      cycleId,
      shareRuleIds: question.sensitive ? formData.getAll("shareRuleIds").map(String).filter(Boolean) : undefined,
    });
  } catch (err) {
    const message = errorMessage(err);
    if (message) redirect(withParam(back, "error", message));
    throw err;
  }
  revalidateShell();
  const gs = await computeGettingStarted(current);
  const key: GettingStartedStepKey = cycleId ? "event_questions" : "about_questions";
  const step = gs.groups.flatMap((g) => g.steps.map((s) => ({ ...s, cycleId: g.cycleId }))).find((s) => s.key === key && s.cycleId === cycleId);
  if (step && !step.done) redirect(withParam(back, "saved", "questions"));
  redirect(withParam(nextHrefAfter(gs, key, cycleId), "saved", "questions"));
}

export async function claimWalkthroughTaskAction(formData: FormData) {
  const current = await requireMember();
  const cycleId = String(formData.get("cycleId") ?? "");
  const taskId = String(formData.get("taskId") ?? "");
  const back = `/getting-started/task/${cycleId}`;
  let outcome: "claimed" | "requested";
  try {
    const result = await claimOrRequestToJoin(current, taskId);
    outcome = result.status;
  } catch (err) {
    const message = errorMessage(err);
    if (message) redirect(withParam(back, "error", message));
    throw err;
  }
  revalidatePath("/board");
  revalidateShell();
  // A request to join isn't a task held yet, so the step stays open and the
  // page says what happened.
  if (outcome === "requested") redirect(withParam(back, "saved", "requested"));
  redirect(await nextAfterSave(current.id, "task", cycleId, "task"));
}

/**
 * The "help welcome new people" step: recruitment mode and accompanying, on
 * one form, each answerable without the other. A question left unanswered is
 * simply not saved.
 */
export async function saveHelpWelcomeAction(formData: FormData) {
  const current = await requireMember();
  const cycleId = String(formData.get("cycleId") ?? "").trim() || null;
  const back = cycleId ? `/getting-started/help?cycle=${encodeURIComponent(cycleId)}` : "/getting-started/help";
  const mode = String(formData.get("recruitmentMode") ?? "");
  const capacity = String(formData.get("capacity") ?? "");
  if (!mode && !capacity) {
    redirect(withParam(back, "error", "Choose an answer, or use “Do this later”."));
  }
  try {
    if (mode === "on" || mode === "off") {
      await setRecruitmentSubscriptionActive(current, mode === "on");
    }
    if (cycleId && capacity !== "") {
      await setMyAccompanimentOffer(current, cycleId, Number(capacity));
    }
  } catch (err) {
    const message = errorMessage(err);
    if (message) redirect(withParam(back, "error", message));
    throw err;
  }
  revalidatePath("/recruitment");
  revalidatePath("/applications");
  revalidateShell();
  // Both questions live on this page, so move on past whichever of them it
  // was showing.
  const fresh = await getCurrentMember();
  const gs = await computeGettingStarted(fresh ?? current);
  let next = cycleId ? nextHrefAfter(gs, "accompany", cycleId) : nextHrefAfter(gs, "recruitment_mode", null);
  if (next === "/getting-started/help") next = nextHrefAfter(gs, "recruitment_mode", null);
  redirect(withParam(next, "saved", "help"));
}

/**
 * Answers carried over from an application, reviewed together on the about
 * step (PrefilledAnswersReview). Each is still written on its own through
 * answerProfileQuestion; the form only bundles them because they're shown
 * together.
 */
export async function applyPrefilledAnswersAction(formData: FormData) {
  const current = await requireMember();
  const questionIds = formData.getAll("questionId").map(String);
  try {
    const rows = await listProfileQuestionsByIds(current, questionIds);
    const shapeById = new Map(rows.map((r) => [r.id, toFieldShape(r)]));
    for (const questionId of questionIds) {
      const shape = shapeById.get(questionId);
      // A stale id means the question is no longer answerable; nothing to write.
      if (!shape) continue;
      const value = fieldValueFromFormData(shape, formData, `value_${questionId}`);
      await answerProfileQuestion(current, questionId, { status: "answered", value });
    }
  } catch (err) {
    const message = errorMessage(err);
    if (message) redirect(withParam("/getting-started/about", "error", message));
    throw err;
  }
  revalidatePath("/profile", "layout");
  redirect("/getting-started/about?saved=questions");
}

/**
 * One "how do you like to work?" axis, on the task step. Only ever used to
 * order suggestions for this member; never shown to anyone else.
 */
export async function saveWorkStyleAction(formData: FormData) {
  const current = await requireMember();
  const cycleId = String(formData.get("cycleId") ?? "");
  const back = `/getting-started/task/${cycleId}`;
  try {
    await upsertMemberAxisValue(current, String(formData.get("axisId")), Number(formData.get("value")));
  } catch (err) {
    const message = errorMessage(err);
    if (message) redirect(withParam(back, "error", message));
    throw err;
  }
  revalidatePath("/profile", "layout");
  redirect(withParam(back, "saved", "workstyle"));
}
