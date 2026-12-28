"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireMember } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { assertNotViewingAs } from "@/lib/view-as";
import type { AttemptOutcome } from "@/lib/email/delivery";
import { dealWithFailedEmails, sendFailedEmailAgain } from "@/lib/email/failures";

// The two answers to an email that didn't arrive, for the two pages that list
// them. The page is chosen from this list, never taken from the form as an address.
const PAGES = { mine: "/profile/contact", joining: "/recruitment/undelivered" } as const;
const pageOf = (formData: FormData) => (formData.get("list") === "joining" ? PAGES.joining : PAGES.mine);

const NOTICES: Record<AttemptOutcome, string> = {
  sent: "email_resent",
  retrying: "email_retrying",
  // The address itself was refused, so trying again would change nothing.
  failed: "",
  dropped: "email_not_needed",
  logged: "email_not_needed",
};

export async function sendFailedEmailAgainAction(formData: FormData) {
  const page = pageOf(formData);
  let to: string;
  try {
    const actor = await requireMember();
    await assertNotViewingAs();
    const outcome = await sendFailedEmailAgain(actor, String(formData.get("id") ?? ""));
    to =
      outcome === "failed"
        ? `${page}?error=${encodeURIComponent("The mail server refused the address, so it can't be delivered there.")}`
        : `${page}?notice=${NOTICES[outcome]}`;
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    to = `${page}?error=${encodeURIComponent(err.message)}`;
  }
  revalidatePath("/", "layout");
  redirect(to);
}

export async function dealWithFailedEmailsAction(formData: FormData) {
  const page = pageOf(formData);
  let to = `${page}?notice=email_dealt_with`;
  try {
    const actor = await requireMember();
    await assertNotViewingAs();
    await dealWithFailedEmails(actor, formData.getAll("id").map(String));
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    to = `${page}?error=${encodeURIComponent(err.message)}`;
  }
  revalidatePath("/", "layout");
  redirect(to);
}
