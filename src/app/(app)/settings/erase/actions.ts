"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { AppError } from "@/lib/errors";
import { erasePerson, findPerson, type Found, type WhoToErase } from "@/lib/members/erase";
import { getCurrentMember } from "@/lib/session";
import { assertNotViewingAs } from "@/lib/view-as";

export type EraseState = {
  error?: string;
  /** What was searched for, carried to the second step. Never in the address bar: an email address there ends up in logs. */
  who?: { email: string; memberId: string };
  found?: Pick<Found, "key" | "kind" | "title" | "at" | "theirs">[];
  done?: { erased: number; signInRevoked: boolean };
};

export async function eraseAction(prev: EraseState, formData: FormData): Promise<EraseState> {
  const actor = await getCurrentMember();
  if (!actor) redirect("/login");
  await assertNotViewingAs();
  const email = String(formData.get("email") ?? "").trim();
  const memberId = String(formData.get("memberId") ?? "");
  const erasing = formData.get("step") === "erase";
  try {
    if (Boolean(email) === Boolean(memberId)) throw new AppError("Give an email address or choose a member, not both");
    const who: WhoToErase = email ? { email } : { memberId };
    if (!erasing) {
      const found = await findPerson(actor, who);
      return { who: { email, memberId }, found: found.map(({ key, kind, title, at, theirs }) => ({ key, kind, title, at, theirs })) };
    }
    if (formData.get("sure") !== "on") throw new AppError("Tick the box to say you checked who is asking");
    const done = await erasePerson(actor, who, formData.getAll("key").map(String));
    revalidatePath("/", "layout");
    return { done };
  } catch (err) {
    if (err instanceof AppError) return { ...(erasing ? prev : {}), error: err.message };
    throw err;
  }
}
