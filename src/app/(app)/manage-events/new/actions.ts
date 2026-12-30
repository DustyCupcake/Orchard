"use server";

import { ZodError } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireMember } from "@/lib/api";
import { assertNotViewingAs, getViewingContext } from "@/lib/view-as";
import { createCycle, previewClonePreviousCycle, type ClonePreview } from "@/lib/cycles";
import { AppError, ConfirmationRequiredError } from "@/lib/errors";

// Refusals come back as state instead of a redirect, so the form keeps what
// was typed. `needsConfirm` also covers an event opened by someone else since
// this form was loaded, when it had no checkbox to tick.
export type NewEventState = { error?: string; needsConfirm?: string };

export async function createEventAction(_prev: NewEventState, formData: FormData): Promise<NewEventState> {
  const actor = await requireMember();
  await assertNotViewingAs();

  const name = String(formData.get("name") ?? "").trim();
  if (!name) return { error: "Give the event a name." };

  let created: Awaited<ReturnType<typeof createCycle>>;
  try {
    created = await createCycle(actor, {
      source: formData.get("source") === "clone_previous" ? "clone_previous" : "blank",
      name,
      cycleTypeId: String(formData.get("cycleTypeId") ?? "").trim() || null,
      startDate: String(formData.get("startDate") ?? "").trim() || null,
      endDate: String(formData.get("endDate") ?? "").trim() || null,
      confirmed: formData.get("confirmed") === "on",
    });
  } catch (err) {
    if (err instanceof ConfirmationRequiredError) {
      return { needsConfirm: "Another event is already open. Tick the box to start this one as well." };
    }
    if (err instanceof ZodError) return { error: err.issues[0]?.message ?? "Invalid input" };
    if (err instanceof AppError) return { error: err.message };
    throw err;
  }

  revalidatePath("/", "layout");
  redirect(`/${created.id}/settings?notice=event_created`);
}

export type PreviewResult = { preview: ClonePreview | null } | { error: string };

export async function previewCopyAction(startDate: string, endDate: string): Promise<PreviewResult> {
  const { viewing } = await getViewingContext();
  if (!viewing) return { error: "Log in again to see the preview." };
  try {
    return { preview: await previewClonePreviousCycle(viewing, startDate || null, endDate || null) };
  } catch (err) {
    if (err instanceof AppError) return { error: err.message };
    throw err;
  }
}
