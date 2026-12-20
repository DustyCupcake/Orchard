import type { ReactNode } from "react";
import { getCommunityFace } from "@/lib/public-site/face";
import { SiteFooter, SiteFrame, SiteHeader, type SiteViewContext } from "./SiteView";

// The frame for the pages a person sees before they are a member: applying,
// getting in touch, logging in, an invitation, a support or pairing link,
// their own page (community-voice plan §3.12). The public site's own header
// and footer in the community's published look, so a person always knows
// whom they are dealing with, whether or not there is a public site. The logo
// leads back to the site only while it is live; otherwise `/` would be the
// app's front door. No Log in button: these pages are steps in something, and
// the button would only lead away.
export async function CommunityFrame({ children }: { children: ReactNode }) {
  const face = await getCommunityFace();
  const ctx: SiteViewContext = {
    communityName: face.name,
    terms: face.terms,
    voice: face.voice,
    ways: null,
    image: () => null,
    pageHref: () => null,
    homeHref: face.siteLive ? "/" : null,
  };
  return (
    <SiteFrame voice={face.voice} className="flex flex-col">
      <SiteHeader ctx={ctx} />
      <div className="flex-1">{children}</div>
      <SiteFooter ctx={ctx} />
    </SiteFrame>
  );
}
