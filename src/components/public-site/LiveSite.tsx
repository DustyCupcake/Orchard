import Link from "next/link";
import type { LiveSite } from "@/lib/public-site/live";
import { SITE_BUTTON, SiteFooter, SiteFrame, SiteHeader, SiteHome, type SiteViewContext } from "./SiteView";

// The public site as a visitor sees it at `/` (public-site plan §3.1). The
// header button is the one way from the site into the app: Log in for a
// visitor, Dashboard for a member who is signed in already, so it never asks
// them to sign in again.

export function liveContext(live: LiveSite, signedIn: boolean): SiteViewContext {
  return {
    communityName: live.communityName,
    terms: live.voice.words,
    voice: live.voice,
    ways: live.recruitmentOn ? live.ways : null,
    image: (id) => live.images.get(id) ?? null,
    // Extra pages get their address in slice D; until then they aren't linked.
    pageHref: () => null,
    headerAction: (
      <Link href={signedIn ? "/dashboard" : "/login"} className={SITE_BUTTON}>
        {signedIn ? "Dashboard" : "Log in"}
      </Link>
    ),
  };
}

export function LiveSiteHome({ live, signedIn }: { live: LiveSite; signedIn: boolean }) {
  const ctx = liveContext(live, signedIn);
  return (
    <SiteFrame voice={live.voice}>
      <SiteHeader ctx={ctx} />
      <main>
        <SiteHome site={live.site} ctx={ctx} />
      </main>
      <SiteFooter site={live.site} ctx={ctx} />
    </SiteFrame>
  );
}
