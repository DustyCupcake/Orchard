import { redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { getPrivacyDocument } from "@/lib/privacy";
import { getCommunity } from "@/lib/settings";
import { getViewingContext } from "@/lib/view-as";
import { getCommunityTerms } from "@/lib/voice";

export const PRIVACY_HREF = "/settings?tab=voice#privacy";

/** What every privacy notice screen starts from: the draft, and what this member may do with it. Any member drafts. */
export async function loadPrivacyEditor() {
  const ctx = await getViewingContext();
  if (!ctx.real || !ctx.viewing) redirect(await loginUrl());
  const viewing = ctx.viewing;
  const [community, view, terms] = await Promise.all([
    getCommunity(viewing),
    getPrivacyDocument(viewing),
    getCommunityTerms(viewing.communityId),
  ]);
  return { viewing, community, view, terms };
}
