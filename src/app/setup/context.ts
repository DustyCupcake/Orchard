import { redirect } from "next/navigation";
import { getCurrentMember } from "@/lib/session";
import { loginUrl } from "@/lib/login-destination";
import { getCommunity, requireAdmins } from "@/lib/settings";
import { computeFoundingSetup } from "@/lib/founding-setup";

/**
 * What every setup page starts from: the signed-in member, their community
 * and the computed steps (docs/plans/permissions-overhaul-plan.md §4.1).
 *
 * `getCurrentMember`, never the View-as target: these pages write community
 * settings and create tasks, and a support holder mid-View-as must not be
 * able to do that for someone else.
 *
 * Only somebody who passes requireAdmins may open it: the founder of a new
 * community (src/lib/founder.ts), an Admins holder, or, in a community that
 * has never claimed Admins, any member, as for every other Settings screen.
 * Anyone else goes to the dashboard. The writes check again; this is not the
 * gate, only a kinder answer than an error on each save.
 */
export async function loadSetup() {
  const current = await getCurrentMember();
  if (!current) {
    redirect(await loginUrl());
  }
  try {
    await requireAdmins(current);
  } catch {
    redirect("/dashboard");
  }
  const [community, setup] = await Promise.all([getCommunity(current), computeFoundingSetup(current)]);
  return { current, community, setup };
}

/** Plain-language confirmations for `?saved=`. */
export const SAVED_MESSAGES: Record<string, string> = {
  basics: "Saved the basics.",
  organisation: "Saved how you're organised.",
  modules: "Saved what you use.",
  tasks: "Created those tasks.",
  links: "Saved which permissions each branch may hand out.",
  claim: "Done. You hold them now.",
  nothing: "Nothing needed creating: those are all set up already.",
};
