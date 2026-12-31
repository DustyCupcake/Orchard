"use server";

import { ZodError } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireMember as requireRealMember } from "@/lib/api";
import { assertNotViewingAs } from "@/lib/view-as";
import {
  archiveShiftSeries,
  confirmShiftProposal,
  createShiftSeries,
  createShiftSeriesInput,
  deleteShiftOccurrence,
  deleteShiftSeries,
  generateShiftOccurrences,
  generateShiftOccurrencesInput,
  getShiftOccurrence,
  getShiftSeriesTimeZone,
  instantFromShiftInput,
  markShiftSignupCompleted,
  markShiftSignupNoShow,
  openCycleShiftSignups,
  parseTags,
  setShiftSeriesScope,
  signUpForShift,
  unarchiveShiftSeries,
  updateShiftOccurrence,
  updateShiftOccurrenceInput,
  updateShiftSeries,
  updateShiftSeriesInput,
  withdrawFromShift,
} from "@/lib/shifts";
import { AppError } from "@/lib/errors";
import { instantFromZoned } from "@/lib/dates";

// `back` is the query the refused submission should land on, so an error
// from the "add a series" form reappears on that open form (compose=1,
// and the task it was started from) rather than on the list behind it.
function redirectWithError(err: unknown, back = "", path = "/shifts"): never {
  const prefix = `${path}?${back ? `${back}&` : ""}error=`;
  if (err instanceof ZodError) {
    redirect(prefix + encodeURIComponent(err.issues[0]?.message ?? "Invalid input"));
  }
  if (err instanceof AppError) {
    redirect(prefix + encodeURIComponent(err.message));
  }
  throw err;
}

// The tab (an event's roster, or Standing) a form was submitted from, so a
// sign-up, withdrawal or roster act lands back on that tab instead of
// whichever one the page opens on. Only a well-formed scope is used.
function scopeFrom(formData: FormData): string | null {
  const scope = String(formData.get("scope") ?? "").trim();
  return scope === "standing" || /^[0-9a-f-]{36}$/i.test(scope) ? scope : null;
}
function scopeBack(formData: FormData): string {
  const scope = scopeFrom(formData);
  return scope ? `scope=${encodeURIComponent(scope)}` : "";
}
function shiftsHref(formData: FormData, okParam: string): string {
  const back = scopeBack(formData);
  return `/shifts?${back ? `${back}&` : ""}${okParam}=1`;
}

// Where a sign-up or withdrawal goes back to: the tab it was made on, or, from
// the rota (which sends the first day it shows), that same page of the rota.
function signupOrigin(formData: FormData): { path: string; back: string } {
  const scope = scopeBack(formData);
  const day = String(formData.get("rotaDay") ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { path: "/shifts", back: scope };
  return { path: "/shifts/rota", back: `${scope ? `${scope}&` : ""}day=${day}` };
}
function signupDoneHref(formData: FormData, okParam: string): string {
  const { path, back } = signupOrigin(formData);
  return `${path}?${back ? `${back}&` : ""}${okParam}=1`;
}

// Open to any member — see src/lib/shifts/series.ts's createShiftSeries.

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

export async function createShiftSeriesAction(formData: FormData) {
  const actor = await requireMember();
  const fromTask = String(formData.get("sourceTaskId") ?? "").trim();
  const back = `compose=1${fromTask ? `&fromTask=${encodeURIComponent(fromTask)}` : ""}`;

  try {
    const input = createShiftSeriesInput.parse({
      branchId: String(formData.get("branchId") ?? "").trim() || null,
      title: String(formData.get("title") ?? "").trim(),
      description: String(formData.get("description") ?? "").trim() || undefined,
      defaultCapacity: Number(formData.get("defaultCapacity") ?? NaN),
      tags: parseTags(String(formData.get("tags") ?? "")),
      sourceTaskId: String(formData.get("sourceTaskId") ?? "").trim() || null,
      cycleId: String(formData.get("cycleId") ?? "").trim() || null,
    });
    await createShiftSeries(actor, input);
  } catch (err) {
    redirectWithError(err, back);
  }

  revalidatePath("/shifts");
  redirect("/shifts?seriesCreated=1");
}

export async function signUpForShiftAction(formData: FormData) {
  const actor = await requireMember();
  const occurrenceId = String(formData.get("occurrenceId"));

  try {
    await signUpForShift(actor, occurrenceId);
  } catch (err) {
    const { path, back } = signupOrigin(formData);
    redirectWithError(err, back, path);
  }

  revalidatePath("/shifts");
  redirect(signupDoneHref(formData, "signedUp"));
}

export async function withdrawFromShiftAction(formData: FormData) {
  const actor = await requireMember();
  const occurrenceId = String(formData.get("occurrenceId"));

  try {
    await withdrawFromShift(actor, occurrenceId);
  } catch (err) {
    const { path, back } = signupOrigin(formData);
    redirectWithError(err, back, path);
  }

  revalidatePath("/shifts");
  redirect(signupDoneHref(formData, "withdrawn"));
}

// Coordinator-only, enforced inside generateShiftOccurrences. Two
// separate forms on the page (weekly pattern / explicit list) post to
// this same action, distinguished by a hidden "mode" field — no
// client-side JS toggle available in this codebase.
export async function generateOccurrencesAction(formData: FormData) {
  const actor = await requireMember();
  const seriesId = String(formData.get("seriesId"));
  const mode = String(formData.get("mode"));

  try {
    if (mode === "weekly") {
      const input = generateShiftOccurrencesInput.parse({
        mode: "weekly",
        startDate: String(formData.get("startDate") ?? ""),
        endDate: String(formData.get("endDate") ?? ""),
        daysOfWeek: formData.getAll("daysOfWeek").map(Number),
        startTime: String(formData.get("startTime") ?? ""),
        durationMinutes: Number(formData.get("durationMinutes") ?? NaN),
      });
      await generateShiftOccurrences(actor, seriesId, input);
    } else {
      const timeZone = await getShiftSeriesTimeZone(actor, seriesId);
      const slots = String(formData.get("slotsRaw") ?? "")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const [startsAt, endsAt] = line.split("|").map((p) => p?.trim() ?? "");
          // Typed at the venue, so read on the series' own clock rather
          // than the server's.
          return {
            startsAt: startsAt ? instantFromZoned(startsAt, timeZone).toISOString() : "",
            endsAt: endsAt ? instantFromZoned(endsAt, timeZone).toISOString() : "",
          };
        });
      const input = generateShiftOccurrencesInput.parse({ mode: "explicit", slots });
      await generateShiftOccurrences(actor, seriesId, input);
    }
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/shifts");
  redirect("/shifts?occurrencesGenerated=1");
}

export async function archiveShiftSeriesAction(formData: FormData) {
  const actor = await requireMember();
  const seriesId = String(formData.get("seriesId"));

  try {
    await archiveShiftSeries(actor, seriesId);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/shifts");
  redirect("/shifts?archived=1");
}

export async function unarchiveShiftSeriesAction(formData: FormData) {
  const actor = await requireMember();
  const seriesId = String(formData.get("seriesId"));

  try {
    await unarchiveShiftSeries(actor, seriesId);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/shifts");
  redirect("/shifts?unarchived=1");
}

// Manager-only, enforced inside updateShiftSeries. The form always sends
// every field, so an empty description or branch clears it.
export async function updateShiftSeriesAction(formData: FormData) {
  const actor = await requireMember();
  const seriesId = String(formData.get("seriesId"));

  try {
    const input = updateShiftSeriesInput.parse({
      branchId: String(formData.get("branchId") ?? "").trim() || null,
      title: String(formData.get("title") ?? "").trim(),
      description: String(formData.get("description") ?? "").trim() || null,
      defaultCapacity: Number(formData.get("defaultCapacity") ?? NaN),
      tags: parseTags(String(formData.get("tags") ?? "")),
      ...(formData.has("color") && { color: String(formData.get("color")) || null }),
    });
    await updateShiftSeries(actor, seriesId, input);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/shifts");
  redirect("/shifts?seriesUpdated=1");
}

// Manager-only, enforced inside updateShiftOccurrence. Times are typed on
// the venue's clock, like "Pick exact times", read from the shift's own
// series. An empty "people needed" means the shift follows the series
// default again.
export async function updateShiftOccurrenceAction(formData: FormData) {
  const actor = await requireMember();
  const occurrenceId = String(formData.get("occurrenceId"));

  try {
    const { occurrence, series } = await getShiftOccurrence(actor, occurrenceId);
    const timeZone = await getShiftSeriesTimeZone(actor, series.id);
    const startsAt = String(formData.get("startsAt") ?? "").trim();
    const endsAt = String(formData.get("endsAt") ?? "").trim();
    const capacity = String(formData.get("capacity") ?? "").trim();
    const input = updateShiftOccurrenceInput.parse({
      startsAt: startsAt ? instantFromShiftInput(startsAt, occurrence.startsAt, timeZone).toISOString() : undefined,
      endsAt: endsAt ? instantFromShiftInput(endsAt, occurrence.endsAt, timeZone).toISOString() : undefined,
      capacity: capacity ? Number(capacity) : null,
    });
    await updateShiftOccurrence(actor, occurrenceId, input);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/shifts");
  redirect("/shifts?shiftUpdated=1");
}

// Only while the roster's sign-ups are not open — enforced inside
// deleteShiftOccurrence / deleteShiftSeries.
export async function deleteShiftOccurrenceAction(formData: FormData) {
  const actor = await requireMember();
  const occurrenceId = String(formData.get("occurrenceId"));

  try {
    await deleteShiftOccurrence(actor, occurrenceId);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/shifts");
  redirect("/shifts?shiftDeleted=1");
}

export async function deleteShiftSeriesAction(formData: FormData) {
  const actor = await requireMember();
  const seriesId = String(formData.get("seriesId"));

  try {
    await deleteShiftSeries(actor, seriesId);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/shifts");
  redirect("/shifts?seriesDeleted=1");
}

// Self-reported, enforced inside markShiftSignupCompleted.
export async function markShiftSignupCompletedAction(formData: FormData) {
  const actor = await requireMember();
  const signupId = String(formData.get("signupId"));

  try {
    await markShiftSignupCompleted(actor, signupId);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/shifts");
  redirect("/shifts?markedCompleted=1");
}

// Coordinator-only, enforced inside markShiftSignupNoShow.
export async function markShiftSignupNoShowAction(formData: FormData) {
  const actor = await requireMember();
  const signupId = String(formData.get("signupId"));

  try {
    await markShiftSignupNoShow(actor, signupId);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/shifts");
  redirect("/shifts?markedNoShow=1");
}

// The D11 open act — the cycle's shift_management holder opens its
// roster's sign-ups once, irreversibly. Enforced inside
// openCycleShiftSignups (manager-only). Postable from /shifts or a
// cycle's own view; the origin cycle's scope is a hidden field so the
// redirect lands back on whichever surface submitted.
function redirectForRosterAction(redirectTo: string | null, okParam: string, formData: FormData): never {
  if (redirectTo) {
    redirect(`/${redirectTo}/participation?${okParam}=1`);
  }
  redirect(shiftsHref(formData, okParam));
}

export async function openCycleShiftSignupsAction(formData: FormData) {
  const actor = await requireMember();
  const cycleId = String(formData.get("cycleId"));
  const origin = String(formData.get("cycleScope") ?? "").trim() || null;

  try {
    await openCycleShiftSignups(actor, cycleId);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/shifts");
  if (origin) revalidatePath(`/${origin}/participation`);
  redirectForRosterAction(origin, "shiftOpened", formData);
}

// The cycle's shift_management holder confirms a series placed after
// the open act. Enforced inside confirmShiftProposal.
export async function confirmShiftProposalAction(formData: FormData) {
  const actor = await requireMember();
  const seriesId = String(formData.get("seriesId"));
  const origin = String(formData.get("cycleScope") ?? "").trim() || null;

  try {
    await confirmShiftProposal(actor, seriesId);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/shifts");
  if (origin) revalidatePath(`/${origin}/participation`);
  redirectForRosterAction(origin, "proposalConfirmed", formData);
}

// Re-place an existing series into another scope (standing ↔ cycle, or
// cycle → cycle) — the destination scope's shift manager's act, per
// D10. Posting the form with an empty cycleId demotes the series to a
// standing one; a real cycleId places it into that cycle's roster.
export async function setShiftSeriesScopeAction(formData: FormData) {
  const actor = await requireMember();
  const seriesId = String(formData.get("seriesId"));
  const cycleId = String(formData.get("cycleId") ?? "").trim() || null;
  const origin = String(formData.get("cycleScope") ?? "").trim() || null;

  try {
    await setShiftSeriesScope(actor, seriesId, cycleId);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/shifts");
  if (origin) revalidatePath(`/${origin}/participation`);
  redirectForRosterAction(origin, "seriesReplaced", formData);
}
