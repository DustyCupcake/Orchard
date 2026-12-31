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
  getOrganisingTask,
  getShiftOccurrence,
  getShiftSeriesTimeZone,
  instantFromShiftInput,
  minutesBetween,
  slotFromDayAndTimes,
  type GenerateShiftOccurrencesInput,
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
import { getEventTimeZone } from "@/lib/cycles/time-zone";

// `back` is the query the refused submission should land on, such as the tab
// it was made from.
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
function shiftsHref(formData: FormData, notice: string): string {
  const back = scopeBack(formData);
  return `/shifts?${back ? `${back}&` : ""}notice=${notice}`;
}

// Where a sign-up or withdrawal goes back to: the tab it was made on, or, from
// the rota (which sends the first day it shows), that same page of the rota.
function signupOrigin(formData: FormData): { path: string; back: string } {
  const scope = scopeBack(formData);
  const day = String(formData.get("rotaDay") ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { path: "/shifts", back: scope };
  return { path: "/shifts/rota", back: `${scope ? `${scope}&` : ""}day=${day}` };
}
function signupDoneHref(formData: FormData, notice: string): string {
  const { path, back } = signupOrigin(formData);
  return `${path}?${back ? `${back}&` : ""}notice=${notice}`;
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

export type SeriesFormState = { error?: string };

// A refusal comes back as state, so what was typed stays in the form.
export async function createShiftSeriesAction(_prev: SeriesFormState, formData: FormData): Promise<SeriesFormState> {
  const actor = await requireMember();
  const sourceTaskId = String(formData.get("sourceTaskId") ?? "").trim() || null;
  let created: Awaited<ReturnType<typeof createShiftSeries>>;

  try {
    // Shifts a task organises go where the task is, so the times are typed on
    // that event's clock.
    const cycleId = sourceTaskId
      ? (await getOrganisingTask(actor, sourceTaskId)).cycleId
      : String(formData.get("cycleId") ?? "").trim() || null;
    const input = createShiftSeriesInput.parse({
      branchId: String(formData.get("branchId") ?? "").trim() || null,
      title: String(formData.get("title") ?? "").trim(),
      description: String(formData.get("description") ?? "").trim() || undefined,
      defaultCapacity: Number(formData.get("defaultCapacity") ?? NaN),
      tags: parseTags(String(formData.get("tags") ?? "")),
      sourceTaskId,
      cycleId,
      dates: datesFrom(formData, await getEventTimeZone(actor.communityId, cycleId)),
    });
    created = await createShiftSeries(actor, input);
  } catch (err) {
    if (err instanceof ZodError) return { error: err.issues[0]?.message ?? "Invalid input" };
    if (err instanceof AppError) return { error: err.message };
    throw err;
  }

  revalidatePath("/shifts");
  const notice = created.confirmedAt ? "series_added" : "series_proposed";
  if (sourceTaskId) {
    revalidatePath(`/tasks/${sourceTaskId}`);
    redirect(`/tasks/${sourceTaskId}?notice=${notice}`);
  }
  redirect(`/shifts?scope=${created.cycleId ?? "standing"}&notice=${notice}`);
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
  redirect(signupDoneHref(formData, "shift_signed_up"));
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
  redirect(signupDoneHref(formData, "shift_withdrawn"));
}

// What ShiftDatesFields posted, as the lib's own input. `mode` "later" is no
// dates at all.
function datesFrom(formData: FormData, timeZone: string): GenerateShiftOccurrencesInput | undefined {
  const mode = String(formData.get("mode") ?? "later");
  const text = (name: string) => String(formData.get(name) ?? "").trim();
  if (mode === "weekly") {
    const startTime = text("startTime");
    const endTime = text("endTime");
    if (!/^\d{2}:\d{2}$/.test(endTime)) throw new AppError("Choose an end time");
    return generateShiftOccurrencesInput.parse({
      mode,
      startDate: text("startDate"),
      endDate: text("endDate"),
      daysOfWeek: formData.getAll("daysOfWeek").map(Number),
      startTime,
      durationMinutes: minutesBetween(startTime, endTime),
    });
  }
  if (mode === "explicit") {
    const starts = formData.getAll("slotStart").map(String);
    const ends = formData.getAll("slotEnd").map(String);
    const slots = formData.getAll("slotDay").map((day, i) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day)) || !/^\d{2}:\d{2}$/.test(starts[i] ?? "") || !/^\d{2}:\d{2}$/.test(ends[i] ?? "")) {
        throw new AppError("Every shift needs a day, a start and an end");
      }
      return slotFromDayAndTimes(String(day), starts[i], ends[i], timeZone);
    });
    return generateShiftOccurrencesInput.parse({ mode, slots });
  }
  return undefined;
}

// Whoever runs the series, enforced inside generateShiftOccurrences.
export async function generateOccurrencesAction(formData: FormData) {
  const actor = await requireMember();
  const seriesId = String(formData.get("seriesId"));

  try {
    const dates = datesFrom(formData, await getShiftSeriesTimeZone(actor, seriesId));
    if (!dates) throw new AppError("Choose when the shifts are");
    await generateShiftOccurrences(actor, seriesId, dates);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/shifts");
  redirect("/shifts?notice=shifts_added");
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
  redirect("/shifts?notice=series_archived");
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
  redirect("/shifts?notice=series_unarchived");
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
      // Only the shift manager's form has this field.
      ...(formData.has("sourceTaskId") && { sourceTaskId: String(formData.get("sourceTaskId")).trim() || null }),
    });
    await updateShiftSeries(actor, seriesId, input);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/shifts");
  redirect("/shifts?notice=series_saved");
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
  redirect("/shifts?notice=shift_saved");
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
  redirect("/shifts?notice=shift_deleted");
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
  redirect("/shifts?notice=series_deleted");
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
  redirect("/shifts?notice=shift_completed");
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
  redirect("/shifts?notice=shift_no_show");
}

// The D11 open act — the cycle's shift_management holder opens its
// roster's sign-ups once, irreversibly. Enforced inside
// openCycleShiftSignups (manager-only). Postable from /shifts or a
// cycle's own view; the origin cycle's scope is a hidden field so the
// redirect lands back on whichever surface submitted.
function redirectForRosterAction(redirectTo: string | null, notice: string, formData: FormData): never {
  if (redirectTo) {
    redirect(`/${redirectTo}/participation?notice=${notice}`);
  }
  redirect(shiftsHref(formData, notice));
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
  redirectForRosterAction(origin, "signups_opened", formData);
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
  redirectForRosterAction(origin, "series_confirmed", formData);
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
  redirectForRosterAction(origin, "series_moved", formData);
}
