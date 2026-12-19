import Link from "next/link";
import type { ReactNode } from "react";
import { SiteFooter, SiteHeader, type SiteViewContext } from "@/components/public-site/SiteView";
import type { SiteContent } from "@/lib/public-site/document";

// The preview wears the site's own frame (header, footer), not the app's, with
// a strip across the top saying what this is, so nobody takes it for the live
// site.
export function PreviewFrame({ label, site, ctx, children }: { label: string; site: SiteContent; ctx: SiteViewContext; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-[var(--bg)]">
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
    </div>
  );
}

export function previewContext(
  communityName: string,
  images: Map<string, { src: string; srcSet: string }>,
  versionQuery: string,
  terms: Record<string, string>,
): SiteViewContext {
  return {
    communityName,
    terms,
    image: (id) => images.get(id) ?? null,
    pageHref: (page) => `/public-site/preview/${page.slug}${versionQuery}`,
    getInvolvedExtra: (
      <p className="rounded-[var(--radius-md)] border border-dashed border-[var(--border)] p-3 text-[length:var(--text-meta)] text-[var(--text-muted)]">
        On the live site, the open ways to apply are listed here, or the text for when applications are closed.
      </p>
    ),
    headerAction: (
      <span className="rounded-[var(--radius-md)] border border-[var(--border)] px-3 py-1.5 text-[length:var(--text-meta)] text-[var(--text-muted)]">
        Log in
      </span>
    ),
  };
}
