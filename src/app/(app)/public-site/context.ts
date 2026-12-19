import { redirect } from "next/navigation";
import { getPublishedContent } from "@/lib/content-documents";
import { loginUrl } from "@/lib/login-destination";
import { isModuleEnabled } from "@/lib/modules";
import { getSiteDocument } from "@/lib/public-site";
import { SITE_DOCUMENT, type SiteContent } from "@/lib/public-site/document";
import { getCommunity } from "@/lib/settings";
import { getViewingContext } from "@/lib/view-as";
import { getCommunityTerms } from "@/lib/voice";

export const VOICE_HREF = "/settings?tab=voice";

/**
 * What every public-site screen starts from: the member, the community's name,
 * the draft and what they may do with it. With the module off the editor
 * screens have nothing to edit, so they go back to the settings tab, which
 * says how to turn it on.
 */
export async function loadSiteEditor() {
  const ctx = await getViewingContext();
  if (!ctx.real || !ctx.viewing) redirect(await loginUrl());
  const viewing = ctx.viewing;
  const community = await getCommunity(viewing);
  if (!isModuleEnabled(community, "public_site")) redirect(VOICE_HREF);
  const [view, terms] = await Promise.all([getSiteDocument(viewing), getCommunityTerms(community.id)]);
  return { viewing, community, communityName: community.name, terms, view, draft: view.draft as SiteContent };
}

export async function loadPublishedSite(communityId: string) {
  return (await getPublishedContent(communityId, SITE_DOCUMENT)) as SiteContent | null;
}
