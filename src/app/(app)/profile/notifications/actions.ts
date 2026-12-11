"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getCurrentMember } from "@/lib/session";
import { assertNotViewingAs } from "@/lib/view-as";
import { applyPushPreset, CATEGORIES, CHANNELS, saveMemberPreferences, type Matrix } from "@/lib/notifications";

// Both actions change only the signed-in member's own rows, derived from the
// session and never from the form, and are refused while View-as is on (the
// same guard the rest of /profile uses).
async function requireMember() {
  const actor = await getCurrentMember();
  if (!actor) redirect("/login");
  await assertNotViewingAs();
  return actor;
}

// The matrix form. An unticked checkbox isn't submitted, so every category and
// channel the catalogue knows is read here as present-or-absent: this form
// always renders all of them, so absent means unticked.
export async function saveNotificationPreferences(formData: FormData) {
  const actor = await requireMember();

  const matrix: Matrix = {};
  for (const category of CATEGORIES) {
    matrix[category.key] = { push: false, email: false };
    for (const channel of CHANNELS) {
      matrix[category.key][channel] = formData.get(`pref:${category.key}:${channel}`) === "on";
    }
  }

  await saveMemberPreferences(actor.id, {
    matrix,
    emailNotificationsEnabled: formData.get("emailNotificationsEnabled") === "on",
    hideNotificationDetails: formData.get("hideNotificationDetails") === "on",
  });
  revalidatePath("/profile/notifications");
  redirect("/profile/notifications?saved=1");
}

// A preset button: sets which things ring a phone and nothing else.
export async function applyNotificationPreset(formData: FormData) {
  const actor = await requireMember();
  const applied = await applyPushPreset(actor.id, String(formData.get("preset") ?? ""));
  revalidatePath("/profile/notifications");
  redirect(applied ? "/profile/notifications?saved=1" : "/profile/notifications");
}
