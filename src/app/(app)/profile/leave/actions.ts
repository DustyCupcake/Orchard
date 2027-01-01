"use server";

import { redirect } from "next/navigation";
import { AppError } from "@/lib/errors";
import { leaveCommunity } from "@/lib/members/leave";
import { destroySession, getCurrentMember } from "@/lib/session";
import { assertNotViewingAs } from "@/lib/view-as";

export async function leaveAction(formData: FormData) {
  const actor = await getCurrentMember();
  if (!actor) redirect("/login");
  await assertNotViewingAs();
  if (formData.get("sure") !== "on") redirect(`/profile/leave?error=${encodeURIComponent("Tick the box to say you're sure")}`);
  let signInRevoked: boolean | null;
  try {
    ({ signInRevoked } = await leaveCommunity(actor, { keepName: formData.get("keepName") === "on" }));
  } catch (err) {
    if (err instanceof AppError) redirect(`/profile/leave?error=${encodeURIComponent(err.message)}`);
    throw err;
  }
  await destroySession();
  // Not /login: where single sign-on is the way in, that signs them straight back in as somebody new.
  redirect(signInRevoked === false ? "/left?signin=open" : "/left");
}
