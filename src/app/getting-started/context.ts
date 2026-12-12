import { redirect } from "next/navigation";
import { getCurrentMember } from "@/lib/session";
import { loginUrl } from "@/lib/login-destination";
import { getCommunityRow } from "@/lib/recruitment";
import { getGettingStarted } from "@/lib/getting-started";

/**
 * What every walkthrough page starts from: the signed-in member, their
 * community, and their checklist.
 *
 * `getCurrentMember`, never the View-as target, for the reason the old /welcome
 * gave: these pages write the member's own name, answers and choices, and a
 * support holder mid-View-as must not be able to make them for someone else.
 */
export async function loadWalkthrough() {
  const current = await getCurrentMember();
  if (!current) {
    redirect(await loginUrl());
  }
  const [community, gs] = await Promise.all([getCommunityRow(current.communityId), getGettingStarted(current)]);
  return { current, community, gs };
}

/** Plain-language confirmations for `?saved=`, shown on the page a save lands on. */
export const SAVED_MESSAGES: Record<string, string> = {
  about: "Saved — thanks.",
  coming: "Saved your answer about the event.",
  questions: "Saved your answers.",
  task: "Done — it's yours. You'll find it on your dashboard.",
  requested: "Asked to join — whoever holds it will say yes or no.",
  help: "Saved, thank you.",
  workstyle: "Saved — the suggestions below take it into account.",
};
