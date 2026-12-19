import Link from "next/link";
import type { ReactNode } from "react";
import { SITE_BUTTON, SiteFooter, SiteFrame, SiteHeader, type SiteViewContext } from "@/components/public-site/SiteView";
import type { SiteContent } from "@/lib/public-site/document";
import type { WayToApply } from "@/lib/public-site/live";
import type { VoiceContent } from "@/lib/voice/document";

// The preview wears the site's own frame (header, footer), not the app's, with
// a strip across the top saying what this is, so nobody takes it for the live
// site. It wears the published look and voice, as the live site does.
export function PreviewFrame({ label, site, ctx, children }: { label: string; site: SiteContent; ctx: SiteViewContext; children: ReactNode }) {
  return (
    <SiteFrame voice={ctx.voice}>
      <div role="note" className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 bg-[var(--accent-1)] px-6 py-2 text-[length:var(--text-meta)] text-[var(--accent-1-fg)] md:px-12">
        <span>
          <strong>Preview, not public.</strong> {label}.
        </span>
        <Link href="/settings?tab=voice" className="underline">
          Back to editing
        </Link>
      </div>
      <SiteHeader ctx={ctx} />
      <main>{children}</main>
      <SiteFooter site={site} ctx={ctx} />
    </SiteFrame>
  );
}

export function previewContext(input: {
  communityName: string;
  images: Map<string, { src: string; srcSet: string }>;
  versionQuery: string;
  terms: Record<string, string>;
  voice: VoiceContent;
  ways: WayToApply[] | null;
}): SiteViewContext {
  return {
    communityName: input.communityName,
    terms: input.terms,
    voice: input.voice,
    ways: input.ways,
    image: (id) => input.images.get(id) ?? null,
    pageHref: (page) => `/public-site/preview/${page.slug}${input.versionQuery}`,
    // What a visitor sees; a member on the live site sees Dashboard instead.
    headerAction: <span className={SITE_BUTTON}>Log in</span>,
  };
}
