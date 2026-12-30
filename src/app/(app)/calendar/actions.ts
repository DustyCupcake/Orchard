"use server";

import { ZodError } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireMember as requireRealMember } from "@/lib/api";
import { assertNotViewingAs } from "@/lib/view-as";
import {
  acceptCalendarEventInvite,
  createCalendarEvent,
  createCalendarEventInput,
  declineCalendarEventInvite,
  deleteCalendarEvent,
  inviteBranchRosterToCalendarEvent,
  inviteCommunityToCalendarEvent,
  inviteMemberToCalendarEvent,
  updateCalendarEvent,
  updateCalendarEventInput,
} from "@/lib/calendar-events";
import type { DateBoundaryInput } from "@/lib/dates";
import { AppError } from "@/lib/errors";
import { calendarReturnHref } from "./return-href";

function redirectWithError(err: unknown): never {
  if (err instanceof ZodError) {
    redirect(`/calendar?tab=your-events&error=${encodeURIComponent(err.issues[0]?.message ?? "Invalid input")}`);
  }
  if (err instanceof AppError) {
    redirect(`/calendar?tab=your-events&error=${encodeURIComponent(err.message)}`);
  }
  throw err;
}

// Mirrors the Phase boundary parser: one date, with the server deriving
// the canonical relative recipe from the event's selected Cycle.
function dateFromForm(formData: FormData): DateBoundaryInput {
  const mode = String(formData.get("dateMode") ?? "absolute");
  const date = String(formData.get("date") ?? "").trim();
  if (!date) return { type: "absolute", date: null };
  return mode === "relative" ? { type: "relative", date } : { type: "absolute", date };
}

function shareTargetFromForm(formData: FormData) {
  const shareTarget = String(formData.get("shareTarget") ?? "personal") as "personal" | "branch" | "community";
  const sharedBranchId = String(formData.get("sharedBranchId") ?? "").trim() || null;
  return { shareTarget, sharedBranchId };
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

// The two form screens get a refusal back as state rather than a redirect, so
// what was typed stays in the form.
export type EntryFormState = { error?: string };

function refusal(err: unknown): EntryFormState {
  if (err instanceof ZodError) return { error: err.issues[0]?.message ?? "Invalid input" };
  if (err instanceof AppError) return { error: err.message };
  throw err;
}

function entryFromForm(formData: FormData) {
  return {
    title: String(formData.get("title") ?? "").trim(),
    description: String(formData.get("description") ?? "").trim() || null,
    cycleId: String(formData.get("cycleId") ?? "").trim() || null,
    date: dateFromForm(formData),
    ...shareTargetFromForm(formData),
  };
}

export async function createCalendarEventAction(_prev: EntryFormState, formData: FormData): Promise<EntryFormState> {
  const actor = await requireMember();
  try {
    await createCalendarEvent(actor, createCalendarEventInput.parse(entryFromForm(formData)));
  } catch (err) {
    return refusal(err);
  }

  revalidatePath("/calendar");
  revalidatePath("/dashboard");
  redirect(calendarReturnHref(String(formData.get("from") ?? ""), { tab: "your-events", notice: "created" }));
}

export async function updateCalendarEventAction(_prev: EntryFormState, formData: FormData): Promise<EntryFormState> {
  const actor = await requireMember();
  try {
    await updateCalendarEvent(
      actor,
      String(formData.get("eventId")),
      updateCalendarEventInput.parse(entryFromForm(formData)),
    );
  } catch (err) {
    return refusal(err);
  }

  revalidatePath("/calendar");
  revalidatePath("/dashboard");
  redirect(calendarReturnHref(String(formData.get("from") ?? ""), { tab: "your-events", notice: "updated" }));
}

export async function deleteCalendarEventAction(formData: FormData) {
  const actor = await requireMember();
  const eventId = String(formData.get("eventId"));

  try {
    await deleteCalendarEvent(actor, eventId);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/calendar");
  revalidatePath("/dashboard");
  redirect("/calendar?tab=your-events&notice=deleted");
}

export async function inviteMemberAction(formData: FormData) {
  const actor = await requireMember();
  const eventId = String(formData.get("eventId"));
  const memberId = String(formData.get("memberId"));

  try {
    await inviteMemberToCalendarEvent(actor, eventId, memberId);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/calendar");
  redirect("/calendar?tab=your-events&notice=calendar_invites_sent");
}

export async function inviteBranchAction(formData: FormData) {
  const actor = await requireMember();
  const eventId = String(formData.get("eventId"));
  const branchId = String(formData.get("branchId"));

  try {
    await inviteBranchRosterToCalendarEvent(actor, eventId, branchId);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/calendar");
  redirect("/calendar?tab=your-events&notice=calendar_invites_sent");
}

export async function inviteCommunityAction(formData: FormData) {
  const actor = await requireMember();
  const eventId = String(formData.get("eventId"));

  try {
    await inviteCommunityToCalendarEvent(actor, eventId);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/calendar");
  redirect("/calendar?tab=your-events&notice=calendar_invites_sent");
}

export async function acceptInviteAction(formData: FormData) {
  const actor = await requireMember();
  const eventId = String(formData.get("eventId"));

  try {
    await acceptCalendarEventInvite(actor, eventId);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/calendar");
  revalidatePath("/dashboard");
  redirect("/calendar?tab=your-events&notice=response_saved");
}

export async function declineInviteAction(formData: FormData) {
  const actor = await requireMember();
  const eventId = String(formData.get("eventId"));

  try {
    await declineCalendarEventInvite(actor, eventId);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/calendar");
  revalidatePath("/dashboard");
  redirect("/calendar?tab=your-events&notice=response_saved");
}
