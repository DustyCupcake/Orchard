import { redirect } from "next/navigation";
import { getVersionContent } from "@/lib/content-documents";
import { loginUrl } from "@/lib/login-destination";
import { isModuleEnabled } from "@/lib/modules";
import { getSiteDocument } from "@/lib/public-site";
import { SITE_DOCUMENT, siteFileIds, type SiteContent } from "@/lib/public-site/document";
import { siteImageSources } from "@/lib/public-site/images";
import { getCommunity } from "@/lib/settings";
import { getViewingContext } from "@/lib/view-as";
import { previewContext } from "./Frame";
import { getCommunityTerms, getLiveVoice } from "@/lib/voice";
import { listWaysToApply } from "@/lib/public-site/live";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The preview's content: the draft, or a published version when `version` is
 * given. Members only (public-site plan §3.1); a visitor is sent to log in.
 */
export async function loadPreview(versionId: string | undefined) {
  const session = await getViewingContext();
  if (!session.real || !session.viewing) redirect(await loginUrl());
  const viewing = session.viewing;
  const community = await getCommunity(viewing);
  if (!isModuleEnabled(community, "public_site")) redirect("/settings?tab=voice");

  let site: SiteContent;
  let label: string;
  if (versionId && UUID.test(versionId)) {
    const version = await getVersionContent(viewing, SITE_DOCUMENT, versionId);
    if (!version) redirect("/public-site/versions");
    site = version.content as SiteContent;
    label = `Version ${version.number}, published by ${version.publishedBy}`;
  } else {
    const view = await getSiteDocument(viewing);
    site = view.draft;
    label = view.updatedBy ? `The draft, last changed by ${view.updatedBy}` : "The draft";
  }
  const [images, terms, voice, ways] = await Promise.all([
    siteImageSources(community.id, siteFileIds(site)),
    getCommunityTerms(community.id),
    getLiveVoice(community.id),
    listWaysToApply(community.id, community.modulesEnabled),
  ]);
  const ctx = previewContext({
    communityName: community.name,
    images,
    versionQuery: versionId && UUID.test(versionId) ? `?version=${versionId}` : "",
    terms,
    voice,
    ways: isModuleEnabled(community, "recruitment") ? ways : null,
  });
  return { site, label, ctx };
}
