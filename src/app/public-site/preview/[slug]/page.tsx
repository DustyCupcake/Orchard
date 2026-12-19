import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SitePage } from "@/components/public-site/SiteView";
import { PreviewFrame, previewContext } from "../Frame";
import { loadPreview } from "../load";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Preview of a page", robots: { index: false, follow: false } };

export default async function PublicSitePagePreview({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ version?: string }>;
}) {
  const [{ slug }, { version }] = await Promise.all([params, searchParams]);
  const { community, site, label, images, terms, versionQuery } = await loadPreview(version);
  const page = site.pages.find((p) => p.slug === slug);
  if (!page) notFound();
  const ctx = previewContext(community.name, images, versionQuery, terms);
  return (
    <PreviewFrame label={label} site={site} ctx={ctx}>
      <SitePage page={page} ctx={ctx} />
    </PreviewFrame>
  );
}
