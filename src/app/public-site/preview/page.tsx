import type { Metadata } from "next";
import { SiteHome } from "@/components/public-site/SiteView";
import { PreviewFrame, previewContext } from "./Frame";
import { loadPreview } from "./load";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Preview of the public site", robots: { index: false, follow: false } };

// The draft (or a version) of the public site, drawn by the same components
// the live site will use (docs/plans/public-site-plan.md §9). Members only.
export default async function PublicSitePreview({ searchParams }: { searchParams: Promise<{ version?: string }> }) {
  const { version } = await searchParams;
  const { community, site, label, images, terms, versionQuery } = await loadPreview(version);
  const ctx = previewContext(community.name, images, versionQuery, terms);
  return (
    <PreviewFrame label={label} site={site} ctx={ctx}>
      <SiteHome site={site} ctx={ctx} />
    </PreviewFrame>
  );
}
