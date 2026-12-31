import type { MetadataRoute } from "next";
import { getOrCreateCommunity } from "@/lib/community";
import { getLiveSite } from "@/lib/public-site/live";
import { publicAppUrl } from "@/lib/public-url";

// What search engines may read (public-site plan §8). While the public site
// is live: its home page, its extra pages, the ways to apply and get in touch, and what those
// pages load (styles, scripts, the published images, the icon). Everything
// else is the app and stays out. With no live site, nothing at all.
//
// Per request, because going live or offline changes it.
export const dynamic = "force-dynamic";

export default async function robots(): Promise<MetadataRoute.Robots> {
  let live: Awaited<ReturnType<typeof getLiveSite>> = null;
  try {
    const community = await getOrCreateCommunity();
    live = await getLiveSite(community.id);
  } catch {
    // No database: say nothing is open rather than fail.
  }
  if (!live) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: {
      userAgent: "*",
      // "/$" is the home page alone; a longer rule wins over "/", so these
      // are read before the disallow below.
      allow: [
        "/$",
        ...(live.pagesPrefix ? [`/${live.pagesPrefix}/`] : []),
        "/apply",
        "/inquiry",
        "/privacy",
        "/api/files/",
        "/api/community/icon/",
        "/_next/",
        "/icon.svg",
        "/favicon.ico",
      ],
      disallow: "/",
    },
    sitemap: `${publicAppUrl()}/sitemap.xml`,
  };
}
