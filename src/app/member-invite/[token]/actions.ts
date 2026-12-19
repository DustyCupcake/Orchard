"use server";

import { ZodError } from "zod";
import { redirect } from "next/navigation";
import { redeemMemberInvite } from "@/lib/member-invites";
import { createSession } from "@/lib/session";
import { AppError } from "@/lib/errors";

function redirectWithError(token: string, err: unknown): never {
  if (err instanceof ZodError) {
    redirect(`/member-invite/${encodeURIComponent(token)}?error=${encodeURIComponent(err.issues[0]?.message ?? "Invalid input")}`);
  }
  if (err instanceof AppError) {
    redirect(`/member-invite/${encodeURIComponent(token)}?error=${encodeURIComponent(err.message)}`);
  }
  throw err;
}

// Public, and deliberately so: the link is the credential, and it was mailed to
// the address it is bound to (docs/plans/archive/existing-member-invites-plan.md D2).
// Like every Server Action it is reachable by a direct POST, so nothing here
// trusts the form: the token is looked up and checked inside
// redeemMemberInvite, the address is read from the invitation and never from
// the form, and a missing name is a fallback there rather than an error here.
//
// The session starts here rather than in the lib because createSession needs
// `next/headers`, which only a Server Action or Route Handler has (D7).
export async function redeemMemberInviteAction(formData: FormData) {
  const token = String(formData.get("token") ?? "");
  const name = String(formData.get("name") ?? "").trim();

  let outcome;
  try {
    outcome = await redeemMemberInvite(token, { name });
  } catch (err) {
    redirectWithError(token, err);
  }

  await createSession(outcome.memberId);
  redirect(outcome.redirectTo);
}
