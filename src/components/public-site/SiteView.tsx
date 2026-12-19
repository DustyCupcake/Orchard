import Link from "next/link";
import type { ReactNode } from "react";
import { ContentView } from "@/components/content/ContentView";
import { getField } from "@/lib/content/fields";
import { parseContent } from "@/lib/content/parse";
import { defaultTerms } from "@/lib/content/placeholders";
import type { ExtraPage, SiteContent } from "@/lib/public-site/document";

// The public site, drawn from its content (docs/plans/public-site-plan.md §4).
// The preview uses it now and the live site will in slice C, so a draft looks
// in the preview exactly as it will to a visitor. It reads nothing but the
// content it is given and the community's name (§7.2: nothing about members).
//
// It is not inside the app's shell: a visitor sees a website, not Orchard.

export type SiteViewContext = {
  communityName: string;
  /** The community's own words for `{term.…}`; the platform's defaults if not given. */
  terms?: Record<string, string>;
  /** An image's served copies: `src` and a `srcSet` of the copies it has. Null if it is gone. */
  image: (fileId: string) => { src: string; srcSet: string } | null;
  /** The link to an extra page. */
  pageHref: (page: ExtraPage) => string;
  /** Under "Get involved": the open ways to apply, filled in by the live site (slice C). */
  getInvolvedExtra?: ReactNode;
  /** The top-right button: Log in or Dashboard. */
  headerAction?: ReactNode;
};

function Text({ source, field, ctx }: { source: string; field: "site.line" | "site.section" | "site.page"; ctx: SiteViewContext }) {
  if (!source.trim()) return null;
  const spec = getField(field);
  const { blocks, problems } = parseContent(source, spec);
  // A version is checked when it is published, so this only happens to a
  // draft; the editor shows the problem, and the preview shows nothing for it.
  if (problems.length > 0) return null;
  return (
    <ContentView
      blocks={blocks}
      values={{ community: ctx.communityName }}
      terms={ctx.terms ?? defaultTerms()}
      singleLine={field === "site.line"}
    />
  );
}

function Picture({ fileId, alt, ctx, className }: { fileId: string; alt: string; ctx: SiteViewContext; className?: string }) {
  const img = ctx.image(fileId);
  if (!img) return null;
  return (
    // Stored variants are already sized and re-encoded (slice A); next/image
    // would only add a second resizing step for files served by our own route.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={img.src}
      srcSet={img.srcSet}
      sizes="(min-width: 960px) 880px, 100vw"
      alt={alt}
      loading="lazy"
      className={`w-full rounded-[var(--radius-md)] object-cover ${className ?? ""}`}
    />
  );
}

function SiteSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="mt-14 first:mt-0">
      <h2 id={`${id}-h`} className="mb-4 font-[family-name:var(--font-display)] text-[length:var(--text-heading)] font-semibold text-[var(--text)]">
        {title}
      </h2>
      {children}
    </section>
  );
}

export function SiteHeader({ ctx }: { ctx: SiteViewContext }) {
  return (
    <header className="flex items-center justify-between gap-4 border-b border-[var(--border)] px-6 py-4 md:px-12">
      <Link href="/" className="font-[family-name:var(--font-display)] text-[length:var(--text-title)] font-semibold text-[var(--text)]">
        {ctx.communityName}
      </Link>
      {ctx.headerAction}
    </header>
  );
}

export function SiteFooter({ site, ctx }: { site: SiteContent; ctx: SiteViewContext }) {
  return (
    <footer className="mt-16 border-t border-[var(--border)] px-6 py-8 text-[length:var(--text-meta)] text-[var(--text-muted)] md:px-12">
      <p>{ctx.communityName}</p>
      {site.pages.length > 0 && (
        <nav aria-label="More about us" className="mt-2">
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            {site.pages.map((p) => (
              <li key={p.id}>
                <Link href={ctx.pageHref(p)} className="underline">
                  {p.title}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </footer>
  );
}

/** The home page's sections, in the template's order, leaving out hidden and empty ones. */
export function SiteHome({ site, ctx }: { site: SiteContent; ctx: SiteViewContext }) {
  const { intro, about, photos, faq, getInvolved, contact } = site;
  return (
    <div className="mx-auto max-w-[880px] px-6 py-10 md:px-12 md:py-14">
      {!intro.hidden && (
        <section aria-label="Introduction" className="mb-14">
          {intro.coverImageId && <Picture fileId={intro.coverImageId} alt="" ctx={ctx} className="mb-8 max-h-[420px]" />}
          <h1 className="font-[family-name:var(--font-display)] text-[length:var(--text-display)] font-semibold leading-tight text-[var(--text)]">
            {intro.title.trim() ? <Text source={intro.title} field="site.line" ctx={ctx} /> : ctx.communityName}
          </h1>
          {intro.tagline.trim() && (
            <p className="mt-3 text-[length:var(--text-title)] text-[var(--text-muted)]">
              <Text source={intro.tagline} field="site.line" ctx={ctx} />
            </p>
          )}
        </section>
      )}

      {!about.hidden && (about.text.trim() || about.imageId) && (
        <SiteSection id="about" title="About">
          <Text source={about.text} field="site.section" ctx={ctx} />
          {about.imageId && <Picture fileId={about.imageId} alt="" ctx={ctx} className="mt-6" />}
        </SiteSection>
      )}

      {!photos.hidden && photos.items.length > 0 && (
        <SiteSection id="photos" title="Photos">
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {photos.items.map((p) => (
              <li key={p.fileId}>
                <figure>
                  <Picture fileId={p.fileId} alt={p.alt} ctx={ctx} className="aspect-[4/3]" />
                  {p.caption.trim() && (
                    <figcaption className="mt-2 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                      <Text source={p.caption} field="site.line" ctx={ctx} />
                    </figcaption>
                  )}
                </figure>
              </li>
            ))}
          </ul>
        </SiteSection>
      )}

      {!faq.hidden && faq.items.length > 0 && (
        <SiteSection id="questions" title="Questions">
          <dl className="flex flex-col gap-6">
            {faq.items.map((item, i) => (
              <div key={i}>
                <dt className="font-semibold text-[var(--text)]">
                  <Text source={item.question} field="site.line" ctx={ctx} />
                </dt>
                <dd className="mt-2">
                  <Text source={item.answer} field="site.section" ctx={ctx} />
                </dd>
              </div>
            ))}
          </dl>
        </SiteSection>
      )}

      {!getInvolved.hidden && (
        <SiteSection id="get-involved" title="Get involved">
          <Text source={getInvolved.text} field="site.section" ctx={ctx} />
          {ctx.getInvolvedExtra && <div className="mt-4">{ctx.getInvolvedExtra}</div>}
        </SiteSection>
      )}

      {!contact.hidden && (contact.text.trim() || contact.links.length > 0) && (
        <SiteSection id="contact" title="Contact">
          <Text source={contact.text} field="site.section" ctx={ctx} />
          {contact.links.length > 0 && (
            <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-2">
              {contact.links.map((l, i) => (
                <li key={i}>
                  <a href={l.url} target="_blank" rel="noopener noreferrer" className="text-[var(--accent-1)] underline">
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </SiteSection>
      )}
    </div>
  );
}

/** One extra page. */
export function SitePage({ page, ctx }: { page: ExtraPage; ctx: SiteViewContext }) {
  return (
    <article className="mx-auto max-w-[720px] px-6 py-10 md:px-12 md:py-14">
      <h1 className="mb-6 font-[family-name:var(--font-display)] text-[length:var(--text-display)] font-semibold leading-tight text-[var(--text)]">
        <Text source={page.title} field="site.line" ctx={ctx} />
      </h1>
      <Text source={page.text} field="site.page" ctx={ctx} />
    </article>
  );
}
