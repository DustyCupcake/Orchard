import type { MetadataRoute } from "next";
import { getOrCreateCommunity } from "@/lib/community";
import { getLiveSite, livePageHref } from "@/lib/public-site/live";
import { publicAppUrl } from "@/lib/public-url";

// The public site's pages, for search engines (public-site plan §8): the home
// page, its extra pages and each open way to apply. Empty while the site
// isn't live.
export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  let live: Awaited<ReturnType<typeof getLiveSite>> = null;
  try {
    const community = await getOrCreateCommunity();
    live = await getLiveSite(community.id);
  } catch {
    return [];
  }
  if (!live) return [];
  const base = publicAppUrl();
  const pages = live.site.pages.flatMap((p) => {
    const href = livePageHref(live!, p);
    return href ? [{ url: `${base}${href}` }] : [];
  });
  return [{ url: `${base}/` }, ...pages, ...(live.recruitmentOn ? live.ways.map((w) => ({ url: `${base}${w.href}` })) : [])];
}
