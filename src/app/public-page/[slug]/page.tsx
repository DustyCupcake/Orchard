import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { LiveSitePage } from "@/components/public-site/LiveSite";
import { getOrCreateCommunity } from "@/lib/community";
import { getLiveSite, livePageHref } from "@/lib/public-site/live";
import { pageTitle } from "@/lib/public-site/metadata";
import { PUBLIC_PAGE_HEADER } from "@/lib/public-site/prefix-rules";
import { getCurrentMember } from "@/lib/session";

// An extra page of the public site (public-site plan §3.2, slice D). Its
// address is /<prefix>/<slug>: src/proxy.ts rewrites that here and names the
// slug in a header. Asked for at /public-page/<slug> directly, it isn't found,
// so each page has one address. Rendered per request, as `/` is.
export const dynamic = "force-dynamic";

const found = cache(async (slug: string) => {
  if ((await headers()).get(PUBLIC_PAGE_HEADER) !== slug) return null;
  const community = await getOrCreateCommunity();
  const live = await getLiveSite(community.id);
  const page = live?.site.pages.find((p) => p.slug === slug);
  return live && page ? { live, page } : null;
});

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const hit = await found((await params).slug);
  if (!hit) return {};
  const title = `${pageTitle(hit.live, hit.page.title)} · ${hit.live.communityName}`;
  const href = livePageHref(hit.live, hit.page);
  return {
    title,
    alternates: href ? { canonical: href } : undefined,
    openGraph: { type: "article", title, siteName: hit.live.communityName },
  };
}

export default async function PublicPage({ params }: { params: Promise<{ slug: string }> }) {
  const hit = await found((await params).slug);
  if (!hit) notFound();
  const member = await getCurrentMember();
  return <LiveSitePage live={hit.live} page={hit.page} signedIn={Boolean(member)} />;
}
