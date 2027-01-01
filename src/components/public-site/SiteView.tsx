import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import CommunityLogo from "@/components/CommunityLogo";
import { ContentView } from "@/components/content/ContentView";
import { getField } from "@/lib/content/fields";
import { parseContent } from "@/lib/content/parse";
import { defaultTerms } from "@/lib/content/placeholders";
import type { ExtraPage, SiteContent } from "@/lib/public-site/document";
import { logoSrc, type VoiceContent } from "@/lib/voice/document";
import { resolveTheme, themeStyle } from "@/lib/voice/theme";

// The public site, drawn from its content (docs/plans/public-site-plan.md §4).
// The preview and the live site (slice C, at `/`) both use it, so a draft
// looks in the preview exactly as it will to a visitor. It reads nothing but
// the content it is given, the community's name and its published look and
// voice (§7.2: nothing about members).
//
// It is not inside the app's shell: a visitor sees a website, not Orchard.

export type SiteViewContext = {
  communityName: string;
  /** The community's own words for `{term.…}`; the platform's defaults if not given. */
  terms?: Record<string, string>;
  /** An image's served copies: `src` and a `srcSet` of the copies it has. Null if it is gone. */
  image: (fileId: string) => { src: string; srcSet: string } | null;
  /** The link to an extra page; null while extra pages have no address (slice D). */
  pageHref: (page: ExtraPage) => string | null;
  /** The published look and voice: colours, font, buttons, logo, contact address. */
  voice: VoiceContent;
  /** Under "Get involved": the open ways to apply (§7.1), or null with the Recruitment module off. */
  ways: { name: string; href: string }[] | null;
  /** The top-right button: Log in or Dashboard. */
  headerAction?: ReactNode;
  /** Where the logo leads: the site's home page, or nowhere (null) while there is no live site. Default "/". */
  homeHref?: string | null;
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

/**
 * The element every public page is drawn in: the voice's colours, font and
 * button shape as CSS custom properties (community-voice plan §3.4). The app's
 * own accent tokens are set to the same colours inside it, so links and
 * focus rings follow the community's look too.
 */
export function SiteFrame({ voice, children, className }: { voice: VoiceContent; children: ReactNode; className?: string }) {
  const theme = resolveTheme(voice);
  const style = {
    ...themeStyle(theme),
    "--accent-1": theme.primary,
    "--accent-1-fg": theme.primaryText,
    "--accent-2": theme.secondary,
    // The app's own font keeps its display face for headings; a chosen font
    // is used for everything.
    ...(voice.font === "system" ? {} : { "--font-display": theme.fontStack }),
    fontFamily: theme.fontStack,
  } as CSSProperties;
  return (
    <div style={style} className={`min-h-screen bg-[var(--bg)] ${className ?? ""}`}>
      {children}
    </div>
  );
}

/** A button in the community's look: its colour, the text colour chosen for contrast, and its shape. */
export const SITE_BUTTON =
  "inline-flex items-center px-4 py-2 text-[length:var(--text-body)] font-medium no-underline bg-[var(--site-accent)] text-[var(--site-accent-fg)] rounded-[var(--site-radius)] hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--site-accent)]";

export function SiteHeader({ ctx }: { ctx: SiteViewContext }) {
  const light = logoSrc(ctx.voice.logos.light);
  const dark = logoSrc(ctx.voice.logos.dark);
  const brand =
    light || dark ? (
      <CommunityLogo name={ctx.communityName} logoUrl={light} logoUrlDark={dark} className="h-9 w-auto max-w-[240px] object-contain" />
    ) : (
      ctx.communityName
    );
  const brandClass = "font-[family-name:var(--font-display)] text-[length:var(--text-title)] font-semibold text-[var(--text)]";
  const home = ctx.homeHref === undefined ? "/" : ctx.homeHref;
  return (
    <header className="flex items-center justify-between gap-4 border-b border-[var(--border)] px-6 py-4 md:px-12">
      {home ? (
        <Link href={home} className={brandClass}>
          {brand}
        </Link>
      ) : (
        <span className={brandClass}>{brand}</span>
      )}
      {ctx.headerAction}
    </header>
  );
}

export function SiteFooter({ site, ctx }: { site?: Pick<SiteContent, "pages">; ctx: SiteViewContext }) {
  const pages = (site?.pages ?? []).flatMap((p) => {
    const href = ctx.pageHref(p);
    return href ? [{ ...p, href }] : [];
  });
  const address = ctx.voice.contactAddress.trim();
  return (
    <footer className="mt-16 border-t border-[var(--border)] px-6 py-8 text-[length:var(--text-meta)] text-[var(--text-muted)] md:px-12">
      <p>
        {ctx.communityName}
        {address && (
          <>
            {" · "}
            <a href={`mailto:${address}`} className="underline">
              {address}
            </a>
          </>
        )}
        {" · "}
        <Link href="/privacy" className="underline">
          Privacy
        </Link>
      </p>
      {pages.length > 0 && (
        <nav aria-label="More about us" className="mt-2">
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            {pages.map((p) => (
              <li key={p.id}>
                <Link href={p.href} className="underline">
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
          <WaysToApply closedText={getInvolved.closedText} ctx={ctx} />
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

/**
 * The open ways to apply, each a button to its application form; with none
 * open, the editors' text for that (or a plain line), and in every case a way
 * to get in touch (§7.1).
 */
function WaysToApply({ closedText, ctx }: { closedText: string; ctx: SiteViewContext }) {
  const ways = ctx.ways;
  return (
    <div className="mt-5 flex flex-col gap-4">
      {ways && ways.length > 0 ? (
        <ul className="flex flex-wrap gap-3">
          {ways.map((w) => (
            <li key={w.href}>
              <Link href={w.href} className={SITE_BUTTON}>
                {ways.length === 1 ? "Apply" : w.name}
              </Link>
            </li>
          ))}
        </ul>
      ) : ways ? (
        closedText.trim() ? (
          <Text source={closedText} field="site.section" ctx={ctx} />
        ) : (
          <p className="text-[var(--text)]">Applications are closed right now.</p>
        )
      ) : null}
      <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
        {ways && ways.length > 0 ? "Questions first? " : ""}
        <Link href="/inquiry" className="text-[var(--accent-1)] underline">
          Get in touch
        </Link>
      </p>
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
