import type { MetadataRoute } from "next";
import { getOrCreateCommunity } from "@/lib/community";
import { getLiveSite } from "@/lib/public-site/live";
import { publicAppUrl } from "@/lib/public-url";

// The public site's pages, for search engines (public-site plan §8): the home
// page and each open way to apply. Empty while the site isn't live. Extra
// pages join it with their addresses in slice D.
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
  return [{ url: `${base}/` }, ...(live.recruitmentOn ? live.ways.map((w) => ({ url: `${base}${w.href}` })) : [])];
}
