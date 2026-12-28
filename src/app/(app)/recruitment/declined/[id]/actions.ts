"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requireMember as requireRealMember } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { markDeclineHandled, sendDeclineMessage, sendTestDeclineMessage } from "@/lib/recruitment/decline-message";
import { assertNotViewingAs } from "@/lib/view-as";

// Telling a declined person (docs/plans/community-voice-plan.md §5.2). The send
// and the test answer the form that asked, so what was typed survives an error
// or a test; once someone has been told, the screen shows how.

export type DeclineResult = { error: string } | { tested: string; logged: boolean } | null;

// View-as is read-only: nobody sends mail as the person they are looking at.
async function requireActor() {
  const actor = await requireRealMember();
  await assertNotViewingAs();
  return actor;
}

function errorText(err: unknown): string {
  if (err instanceof ZodError) return err.issues[0]?.message ?? "Something in the form isn't right";
  if (err instanceof AppError) return err.message;
  throw err;
}

const message = (formData: FormData) => ({
  subject: String(formData.get("subject") ?? "").trim(),
  body: String(formData.get("body") ?? "").trim(),
});

function told(arrivalId: string, notice: string): never {
  revalidatePath("/recruitment");
  revalidatePath("/dashboard");
  redirect(`/recruitment/declined/${arrivalId}?notice=${notice}`);
}

export async function sendDeclineAction(arrivalId: string, _prev: DeclineResult, formData: FormData): Promise<DeclineResult> {
  const actor = await requireActor();
  try {
    const m = message(formData);
    if (!m.subject || !m.body) return { error: "Write a subject and a message" };
    await sendDeclineMessage(actor, arrivalId, m);
  } catch (err) {
    return { error: errorText(err) };
  }
  told(arrivalId, "decline_sent");
}

export async function testDeclineAction(arrivalId: string, _prev: DeclineResult, formData: FormData): Promise<DeclineResult> {
  const actor = await requireActor();
  try {
    const m = message(formData);
    if (!m.subject || !m.body) return { error: "Write a subject and a message" };
    const { to, outcome } = await sendTestDeclineMessage(actor, arrivalId, m);
    return { tested: to, logged: outcome === "logged" };
  } catch (err) {
    return { error: errorText(err) };
  }
}

export async function markHandledAction(arrivalId: string): Promise<DeclineResult> {
  const actor = await requireActor();
  try {
    await markDeclineHandled(actor, arrivalId);
  } catch (err) {
    return { error: errorText(err) };
  }
  told(arrivalId, "decline_handled");
}
