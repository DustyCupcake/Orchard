"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { getCurrentMember } from "@/lib/session";
import { assertNotViewingAs } from "@/lib/view-as";
import { sendOutboundMessage, sendTestMessage, type SendMessageInput } from "@/lib/messages";
import { AppError } from "@/lib/errors";

export type ComposeResult = { error: string } | { tested: string; logged: boolean } | null;

function errorText(err: unknown): string {
  if (err instanceof ZodError) return err.issues[0]?.message ?? "Something in the form isn't right";
  if (err instanceof AppError) return err.message;
  throw err;
}

async function requireMember() {
  const actor = await getCurrentMember();
  if (!actor) {
    redirect("/login");
  }
  // Phase 54 (View-as) — see src/lib/view-as.ts.
  await assertNotViewingAs();
  return actor;
}

// One reader for every audience: the composer screen carries a hidden `scope`,
// and sendMessageInput's discriminated union does the real per-scope checking,
// so this only routes the form into the right shape.
function readMessage(formData: FormData): SendMessageInput {
  const field = (name: string) => String(formData.get(name) ?? "");
  const written = {
    subject: field("subject"),
    body: field("body"),
    repliesToWriter: formData.get("repliesToWriter") === "on",
  };
  switch (field("scope")) {
    case "branch":
      return { scope: "branch", branchId: field("branchId"), ...written };
    case "task_holders":
      return { scope: "task_holders", taskId: field("taskId"), ...written };
    case "arrival_window":
      return { scope: "arrival_window", start: field("start"), end: field("end"), ...written };
    case "cycle": {
      // Checkbox groups submit one entry per checked box (D3: the sender
      // picks coming and/or maybe); zod refuses an empty choice.
      const segments = formData
        .getAll("segments")
        .map(String)
        .filter((s): s is "coming" | "maybe" => s === "coming" || s === "maybe");
      return { scope: "cycle", cycleId: field("cycleId"), segments, ...written };
    }
    case "community":
      return { scope: "community", ...written };
    default:
      throw new AppError("Choose who the message is for");
  }
}

export async function sendMessageAction(_prev: ComposeResult, formData: FormData): Promise<ComposeResult> {
  const actor = await requireMember();
  try {
    await sendOutboundMessage(actor, readMessage(formData));
  } catch (err) {
    return { error: errorText(err) };
  }
  revalidatePath("/messages");
  redirect("/messages?notice=message_sent");
}

// The message as it would arrive, to the writer's own address only
// (docs/plans/community-voice-plan.md §5.1). Returns to the form with
// everything typed still there.
export async function testMessageAction(_prev: ComposeResult, formData: FormData): Promise<ComposeResult> {
  const actor = await requireMember();
  try {
    const { to, outcome } = await sendTestMessage(actor, readMessage(formData));
    return { tested: to, logged: outcome === "logged" };
  } catch (err) {
    return { error: errorText(err) };
  }
}
