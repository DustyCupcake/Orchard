import Link from "next/link";
import CommunityLogo from "@/components/CommunityLogo";
import FlashBanner from "@/components/ui/FlashBanner";
import { BUTTON_SECONDARY, Tag } from "@/components/ui/kit";
import Section from "@/components/ui/Section";
import type { DocumentView } from "@/lib/content-documents";
import { LIMITS, SITE_SECTIONS, type SiteContent, type SiteSectionKey } from "@/lib/public-site/document";
import type { ViewerClock } from "@/lib/view-clock";
import type { SiteLiveState } from "@/lib/public-site/live";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { setSiteLiveAction } from "../../public-site/actions";
import { TERMS } from "@/lib/content/placeholders";
import type { SitePrefix } from "@/lib/public-site/prefix";
import { FONTS, BUTTON_SHAPES, DEFAULT_ACCENTS, logoSrc, type VoiceContent } from "@/lib/voice/document";
import { EMAIL_KINDS, type EmailKindId } from "@/lib/email/kinds";
import { EMAIL_GROUPS, type EmailWordingRow } from "@/lib/voice/emails";
import type { PrivacyEditorView } from "@/lib/privacy";
import { blanksIn, NOTICE_SECTIONS } from "@/lib/privacy/document";
import { defaultWording, WORDING_PAGES, type PagesWording } from "@/lib/voice/pages";

// Settings → Voice: how the community presents itself (community-voice plan
// §3.11): its look and voice (step F3) and the public site (public-site plan
// §9), with the wording of the joining pages (O2) and of the emails (E3).
//
// Unlike the other tabs, this one is not read-only for non-admins: any member
// drafts the site, and the look and voice is for holders of `voice` as well
// as admins. The settings page renders it outside the admins-only fieldset
// for that reason; each section says what this member may do.

export type Publishers = { open: boolean; tasks: { id: string; title: string; holders: string[] }[] };

export type LookData = {
  view: DocumentView & { draft: VoiceContent };
  inEffect: VoiceContent;
  versionCount: number;
  publishers: Publishers;
  communityName: string;
  /** The page for before an interview in words, and why it isn't linked to. */
  infoPage: { text: string; problem: string | null };
};

export type WordingData = {
  view: DocumentView & { draft: PagesWording };
  /** What each piece says now: the published wording, or the standard. */
  inEffect: PagesWording;
  versionCount: number;
  publishers: Publishers;
};

export type EmailsData = {
  rows: Map<EmailKindId, EmailWordingRow>;
  publishers: Publishers;
  mayPublish: boolean;
};

export type PrivacyData = {
  view: PrivacyEditorView;
  versionCount: number;
  /** The sections Orchard would write differently now than when the notice was published. */
  outdated: string[];
};

export type VoiceTabData = {
  look: LookData;
  wording: WordingData;
  emails: EmailsData;
  privacy: PrivacyData;
  site: SiteData;
  clock: ViewerClock;
};

type SiteData =
  | { moduleOn: false }
  | {
      moduleOn: true;
      view: DocumentView & { draft: SiteContent };
      versionCount: number;
      publishers: Publishers;
      live: SiteLiveState;
      prefix: SitePrefix;
    };

export default function VoiceTab({ data, notice }: { data: VoiceTabData; notice?: string }) {
  return (
    <>
      <FlashBanner notice={notice} />
      <LookSection data={data.look} clock={data.clock} />
      <WordingSection data={data.wording} clock={data.clock} />
      <EmailsSection data={data.emails} />
      <PrivacySection data={data.privacy} clock={data.clock} />
      <PublicSiteSection data={data.site} clock={data.clock} />
    </>
  );
}

function LookSection({ data, clock }: { data: LookData; clock: ViewerClock }) {
  const { view, inEffect, versionCount, publishers, communityName, infoPage } = data;
  const v = inEffect;
  const swatch = (hex: string | null, standard: string) => (
    <span className="inline-flex items-center gap-1.5">
      <span className="inline-block h-3.5 w-3.5 rounded-full border border-[var(--border)]" style={{ background: hex ?? standard }} />
      <code className="text-[length:var(--text-meta)]">{hex ?? "standard"}</code>
    </span>
  );
  const hasLogo = Boolean(v.logos.light || v.logos.dark);
  const rows: { label: string; value: React.ReactNode; href: string }[] = [
    {
      label: "Colours",
      value: (
        <span className="inline-flex flex-wrap gap-3">
          {swatch(v.colours.primary, DEFAULT_ACCENTS.primary)} {swatch(v.colours.secondary, DEFAULT_ACCENTS.secondary)}
        </span>
      ),
      href: "/voice/look",
    },
    {
      label: "Logo",
      value: hasLogo ? (
        <CommunityLogo
          name={communityName}
          alt="The community's logo"
          logoUrl={logoSrc(v.logos.light)}
          logoUrlDark={logoSrc(v.logos.dark)}
          className="h-7 w-auto object-contain"
        />
      ) : (
        "none: the community's name is shown"
      ),
      href: "/voice/look",
    },
    {
      label: "On the public site",
      value: `${FONTS.find((f) => f.key === v.font)?.label ?? v.font} font, ${(BUTTON_SHAPES.find((b) => b.key === v.buttonShape)?.label ?? v.buttonShape).toLowerCase()} buttons`,
      href: "/voice/look",
    },
    { label: "Emails come from", value: v.senderName.trim() || communityName, href: "/voice/sender" },
    { label: "Public contact address", value: v.contactAddress || "none", href: "/voice/sender" },
    {
      label: "Before an interview",
      value: infoPage.problem ? `${infoPage.text}, left out for now: ${infoPage.problem}` : infoPage.text,
      href: "/voice/sender",
    },
    {
      label: "The community's words",
      value: [...TERMS.values()].map((t) => v.words[t.key] ?? t.default).join(", "),
      href: "/voice/words",
    },
  ];

  return (
    <Section
      id="look-and-voice"
      title="Look and voice"
      description="How the community looks and speaks, in the app, on the public site and in its emails. Changes are drafted, and take effect when published."
      action={
        view.mayPublish && view.changesWaiting ? (
          <Link href="/voice/publish" className={BUTTON_SECONDARY}>
            Publish
          </Link>
        ) : undefined
      }
    >
      <dl className="grid gap-x-6 gap-y-2 text-[length:var(--text-body)] sm:grid-cols-[max-content_1fr]">
        <dt className="text-[var(--text-muted)]">In effect</dt>
        <dd className="text-[var(--text)]">
          {view.live ? (
            <>
              version {view.live.number}, by {view.live.publishedBy}, {clock.dateTime(view.live.publishedAt)}
            </>
          ) : (
            "what was set before, under General"
          )}
          {versionCount > 0 && (
            <>
              {" "}·{" "}
              <Link href="/voice/versions" className="text-[var(--accent-1)] underline">
                {versionCount === 1 ? "1 version" : `${versionCount} versions`}
              </Link>
            </>
          )}
        </dd>
        {view.changesWaiting && (
          <>
            <dt className="text-[var(--text-muted)]">Draft</dt>
            <dd className="text-[var(--text)]">
              <Tag tone="warning">changes waiting</Tag>
              {view.updatedBy && view.updatedAt && (
                <span className="text-[var(--text-muted)]">
                  {" "}· last changed by {view.updatedBy}, {clock.dateTime(view.updatedAt)}
                </span>
              )}
            </dd>
          </>
        )}
        <dt className="text-[var(--text-muted)]">Who changes it</dt>
        <dd className="text-[var(--text)]">
          <PublishersLine publishers={publishers} mayPublish={view.mayPublish} adminsToo permissionHint="Look and voice" />
        </dd>
      </dl>

      <ul className="mt-4 flex flex-col">
        {rows.map((r) => (
          <li key={r.label} className="flex items-center gap-4 border-t border-[var(--border)] py-3">
            <span className="w-44 shrink-0 text-[length:var(--text-meta)] text-[var(--text-muted)]">{r.label}</span>
            <span className="min-w-0 flex-1 text-[length:var(--text-body)] text-[var(--text)]">{r.value}</span>
            {view.mayDraft && (
              <Link href={r.href} className="text-[length:var(--text-meta)] text-[var(--accent-1)] underline">
                Edit
              </Link>
            )}
          </li>
        ))}
      </ul>
      {view.changesWaiting && (
        <p className="mt-2 text-[length:var(--text-meta)] text-[var(--text-muted)]">This list shows what is in effect, not the draft.</p>
      )}
    </Section>
  );
}

function WordingSection({ data, clock }: { data: WordingData; clock: ViewerClock }) {
  const { view, inEffect, versionCount, publishers } = data;
  const standard = defaultWording();
  return (
    <Section
      id="pages"
      title="Joining pages"
      description="The community's own words on the pages people see before they join. Any member can change the draft; it reaches the pages when somebody who can publish publishes it."
      action={
        view.mayPublish && view.changesWaiting ? (
          <Link href="/voice/pages/publish" className={BUTTON_SECONDARY}>
            Publish
          </Link>
        ) : undefined
      }
    >
      <dl className="grid gap-x-6 gap-y-2 text-[length:var(--text-body)] sm:grid-cols-[max-content_1fr]">
        <dt className="text-[var(--text-muted)]">In effect</dt>
        <dd className="text-[var(--text)]">
          {view.live ? (
            <>
              version {view.live.number}, by {view.live.publishedBy}, {clock.dateTime(view.live.publishedAt)}
            </>
          ) : (
            "the standard wording"
          )}
          {versionCount > 0 && (
            <>
              {" "}·{" "}
              <Link href="/voice/pages/versions" className="text-[var(--accent-1)] underline">
                {versionCount === 1 ? "1 version" : `${versionCount} versions`}
              </Link>
            </>
          )}
        </dd>
        {view.changesWaiting && (
          <>
            <dt className="text-[var(--text-muted)]">Draft</dt>
            <dd className="text-[var(--text)]">
              <Tag tone="warning">changes waiting</Tag>
              {view.updatedBy && view.updatedAt && (
                <span className="text-[var(--text-muted)]">
                  {" "}· last changed by {view.updatedBy}, {clock.dateTime(view.updatedAt)}
                </span>
              )}
            </dd>
          </>
        )}
        <dt className="text-[var(--text-muted)]">Publishing</dt>
        <dd className="text-[var(--text)]">
          <PublishersLine publishers={publishers} mayPublish={view.mayPublish} permissionHint="Wording" />
        </dd>
      </dl>
      <ul className="mt-4 flex flex-col">
        {WORDING_PAGES.map((p) => {
          const own = p.pieces.filter((x) => inEffect[x.key] !== standard[x.key]).length;
          return (
            <li key={p.key} className="flex items-center gap-4 border-t border-[var(--border)] py-3">
              <div className="min-w-0 flex-1">
                <p className="text-[length:var(--text-body)] font-medium text-[var(--text)]">{p.label}</p>
                <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
                  <code>{p.path}</code> · {p.pieces.map((x) => x.label.toLowerCase()).join(", ")}
                </p>
              </div>
              {own > 0 ? <Tag tone="accent">own wording</Tag> : <Tag>standard</Tag>}
              {view.mayDraft && (
                <Link href={`/voice/pages/${p.key}`} className="text-[length:var(--text-meta)] text-[var(--accent-1)] underline">
                  Edit
                </Link>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-[length:var(--text-meta)] text-[var(--text-muted)]">
        Logging in and the invitations for existing members keep the platform&apos;s own wording, so people can tell they are
        genuine. They still carry the community&apos;s name and look.
      </p>
    </Section>
  );
}

function EmailsSection({ data }: { data: EmailsData }) {
  const fixed = EMAIL_KINDS.filter((k) => k.because === "address");
  return (
    <Section
      id="emails"
      title="Emails"
      description="What the platform's emails and notifications say. Any member can change a draft; people get the new wording when somebody who can publish publishes it."
    >
      <dl className="grid gap-x-6 gap-y-2 text-[length:var(--text-body)] sm:grid-cols-[max-content_1fr]">
        <dt className="text-[var(--text-muted)]">Publishing</dt>
        <dd className="text-[var(--text)]">
          <PublishersLine publishers={data.publishers} mayPublish={data.mayPublish} permissionHint="Wording" />
        </dd>
      </dl>
      {EMAIL_GROUPS.map((g) => (
        <div key={g.label} className="mt-5">
          <h3 className="text-[length:var(--text-meta)] font-medium text-[var(--text-muted)]">{g.label}</h3>
          <ul className="mt-1 flex flex-col">
            {g.kinds.map((id) => {
              const row = data.rows.get(id)!;
              return (
                <li key={id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[var(--border)] py-2.5">
                  <Link href={`/voice/emails/${id}`} className="min-w-0 flex-1 basis-48 text-[length:var(--text-body)] text-[var(--text)] hover:underline">
                    {row.label}
                  </Link>
                  <span className="flex flex-wrap items-center gap-2">
                    {row.waiting && <Tag tone="warning">changes waiting</Tag>}
                    {row.standardChanged && <Tag tone="warning">standard has changed</Tag>}
                    {row.broken ? <Tag tone="danger">needs fixing: standard sent</Tag> : row.own ? <Tag tone="accent">own wording</Tag> : <Tag>standard</Tag>}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      <p className="mt-3 text-[length:var(--text-meta)] text-[var(--text-muted)]">
        {fixed.map((k) => `“${k.label}”`).join(" and ")} keep the platform&apos;s own wording, so people can tell they are genuine. Messages,
        invitations for existing members and decline messages are written each time they are sent.
      </p>
    </Section>
  );
}

function PrivacySection({ data, clock }: { data: PrivacyData; clock: ViewerClock }) {
  const { view, versionCount, outdated } = data;
  return (
    <Section
      id="privacy"
      title="Privacy notice"
      description="What people are told about their data. Orchard writes a first version from how it is set up here; the community checks it, fills in the blanks and makes it its own."
      action={
        view.mayPublish && (view.changesWaiting || !view.live || outdated.length > 0) ? (
          <Link href="/voice/privacy/publish" className={BUTTON_SECONDARY}>
            {view.live && !view.changesWaiting ? "Check it" : "Publish"}
          </Link>
        ) : undefined
      }
    >
      <dl className="grid gap-x-6 gap-y-2 text-[length:var(--text-body)] sm:grid-cols-[max-content_1fr]">
        <dt className="text-[var(--text-muted)]">Published</dt>
        <dd className="text-[var(--text)]">
          {view.live ? (
            <>
              version {view.live.number}, by {view.live.publishedBy}, {clock.dateTime(view.live.publishedAt)}
            </>
          ) : (
            <>
              <Tag tone="warning">nothing yet</Tag> the page says so, and shows Orchard&apos;s text with its blanks
            </>
          )}{" "}
          ·{" "}
          <Link href="/privacy" className="text-[var(--accent-1)] underline">
            See the page
          </Link>
          {versionCount > 0 && (
            <>
              {" "}·{" "}
              <Link href="/voice/privacy/versions" className="text-[var(--accent-1)] underline">
                {versionCount === 1 ? "1 version" : `${versionCount} versions`}
              </Link>
            </>
          )}
        </dd>
        {view.changesWaiting && (
          <>
            <dt className="text-[var(--text-muted)]">Draft</dt>
            <dd className="text-[var(--text)]">
              <Tag tone="warning">changes waiting</Tag>
              {view.updatedBy && view.updatedAt && (
                <span className="text-[var(--text-muted)]">
                  {" "}· last changed by {view.updatedBy}, {clock.dateTime(view.updatedAt)}
                </span>
              )}
            </dd>
          </>
        )}
        <dt className="text-[var(--text-muted)]">Publishing</dt>
        <dd className="text-[var(--text)]">{view.mayPublish ? "you can publish, as an admin" : "admins"}</dd>
      </dl>
      <ul className="mt-4 flex flex-col">
        {NOTICE_SECTIONS.map((s) => {
          const blanks = blanksIn(view.draft[s.key]).length;
          return (
            <li key={s.key} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[var(--border)] py-3">
              <p className="min-w-0 flex-1 basis-40 text-[length:var(--text-body)] font-medium text-[var(--text)]">{s.label}</p>
              {outdated.includes(s.key) && <Tag tone="warning">may be out of date</Tag>}
              {blanks > 0 && <Tag tone="warning">{blanks === 1 ? "1 blank to fill in" : `${blanks} blanks to fill in`}</Tag>}
              {view.mayDraft && (
                <Link
                  href={`/voice/privacy/${s.key}`}
                  aria-label={`Edit “${s.label}”`}
                  className="text-[length:var(--text-meta)] text-[var(--accent-1)] underline"
                >
                  Edit
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

function PublicSiteSection({ data, clock }: { data: SiteData; clock: ViewerClock }) {
  if (!data.moduleOn) {
    return (
      <Section id="public-site" title="Public site" description="A website for the community, at its own address, to present itself before people apply.">
        <p className="text-[length:var(--text-body)] text-[var(--text)]">
          The Public site module is off. An admin can turn it on under{" "}
          <Link href="/settings?tab=operations" className="text-[var(--accent-1)] underline">
            Operations
          </Link>
          ; any member can then draft the site here.
        </p>
      </Section>
    );
  }

  const { view, versionCount, publishers, live, prefix } = data;
  const draft = view.draft;

  return (
    <>
      <Section
        id="public-site"
        title="Public site"
        description="Any member can change the draft. Nothing reaches the site until somebody who can publish publishes it."
        action={
          <>
            <Link href="/public-site/preview" className={BUTTON_SECONDARY}>
              Preview
            </Link>
            {view.mayPublish && view.changesWaiting && (
              <Link href="/public-site/publish" className={BUTTON_SECONDARY}>
                Publish
              </Link>
            )}
          </>
        }
      >
        <dl className="grid gap-x-6 gap-y-2 text-[length:var(--text-body)] sm:grid-cols-[max-content_1fr]">
          <dt className="text-[var(--text-muted)]">Draft</dt>
          <dd className="text-[var(--text)]">
            {view.changesWaiting ? <Tag tone="warning">changes waiting</Tag> : <span>the same as what is published</span>}
            {view.updatedBy && view.updatedAt && (
              <span className="text-[var(--text-muted)]">
                {" "}· last changed by {view.updatedBy}, {clock.dateTime(view.updatedAt)}
              </span>
            )}
          </dd>
          <dt className="text-[var(--text-muted)]">Published</dt>
          <dd className="text-[var(--text)]">
            {view.live ? (
              <>
                version {view.live.number}, by {view.live.publishedBy}, {clock.dateTime(view.live.publishedAt)}
              </>
            ) : (
              "nothing yet"
            )}
            {versionCount > 0 && (
              <>
                {" "}·{" "}
                <Link href="/public-site/versions" className="text-[var(--accent-1)] underline">
                  {versionCount === 1 ? "1 version" : `${versionCount} versions`}
                </Link>
              </>
            )}
          </dd>
          <dt className="text-[var(--text-muted)]">Publishing</dt>
          <dd className="text-[var(--text)]">
            <PublishersLine publishers={publishers} mayPublish={view.mayPublish} />
          </dd>
          <dt className="text-[var(--text-muted)]">On the internet</dt>
          <dd className="text-[var(--text)]">
            {live.isLive ? (
              <>
                <Tag tone="success">live</Tag> anyone opening the community&apos;s address sees the published version
              </>
            ) : view.live ? (
              "no: the address still shows the app's own front page"
            ) : (
              "no: publish the site first, then it can go live"
            )}
            {live.changedBy && live.changedAt && (
              <span className="text-[var(--text-muted)]">
                {" "}· {live.isLive ? "taken live" : "taken offline"} by {live.changedBy}, {clock.dateTime(live.changedAt)}
              </span>
            )}
          </dd>
          <dt className="text-[var(--text-muted)]">Extra pages&apos; address</dt>
          <dd className="text-[var(--text)]">
            <code>/{prefix.prefix}/…</code>
            {prefix.conflicting && (
              <>
                {" "}
                <Tag tone="warning">now the app&apos;s: choose another</Tag>
              </>
            )}
            {view.mayPublish && (
              <>
                {" "}·{" "}
                <Link href="/public-site/prefix" className="text-[var(--accent-1)] underline">
                  Change
                </Link>
              </>
            )}
          </dd>
        </dl>
        {view.mayPublish && (live.isLive || view.live) && (
          <div className="mt-4">
            {live.isLive ? (
              <ConfirmDialog
                trigger="Take the site offline"
                triggerClassName={BUTTON_SECONDARY}
                title="Take the public site offline?"
                confirmLabel="Take it offline"
                action={setSiteLiveAction}
                fields={{ live: "0" }}
              >
                Visitors will see the app&apos;s own front page with a Log in button instead. The draft and every version stay as
                they are, and the site can go live again at any time.
              </ConfirmDialog>
            ) : (
              <ConfirmDialog
                trigger="Go live"
                triggerClassName={BUTTON_SECONDARY}
                title="Put the public site on the internet?"
                confirmLabel="Go live"
                action={setSiteLiveAction}
                fields={{ live: "1" }}
              >
                Version {view.live!.number} will be visible to anyone on the internet, at the community&apos;s own address, and
                search engines may list it. Its photos become public. After this, each publish updates the site straight away.
              </ConfirmDialog>
            )}
          </div>
        )}
      </Section>

      <Section id="site-home" title="Home page" description="The sections, in the order the page shows them.">
        <ul className="flex flex-col">
          {SITE_SECTIONS.map((s) => (
            <li key={s.key} className="flex items-center gap-4 border-t border-[var(--border)] py-3 first:border-t-0">
              <div className="min-w-0 flex-1">
                <Link href={`/public-site/sections/${s.key}`} className="text-[length:var(--text-body)] font-medium text-[var(--text)] hover:underline">
                  {s.label}
                </Link>{" "}
                {draft[s.key].hidden && <Tag>hidden</Tag>}
                <p className="truncate text-[length:var(--text-meta)] text-[var(--text-muted)]">{summary(s.key, draft)}</p>
              </div>
              {view.mayDraft && (
                <Link href={`/public-site/sections/${s.key}`} className="text-[length:var(--text-meta)] text-[var(--accent-1)] underline">
                  Edit
                </Link>
              )}
            </li>
          ))}
        </ul>
      </Section>

      <Section
        id="site-pages"
        title="Extra pages"
        description={`Pages of their own, listed at the foot of the site. Up to ${LIMITS.pages}.`}
        action={
          view.mayDraft && draft.pages.length < LIMITS.pages ? (
            <Link href="/public-site/pages/new" className={BUTTON_SECONDARY}>
              New page
            </Link>
          ) : undefined
        }
      >
        {draft.pages.length === 0 ? (
          <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">None yet.</p>
        ) : (
          <ul className="flex flex-col">
            {draft.pages.map((p) => (
              <li key={p.id} className="flex items-center gap-4 border-t border-[var(--border)] py-3 first:border-t-0">
                <div className="min-w-0 flex-1">
                  <Link href={`/public-site/pages/${p.id}`} className="text-[length:var(--text-body)] font-medium text-[var(--text)] hover:underline">
                    {p.title}
                  </Link>
                  <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
                    /{prefix.prefix}/{p.slug}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}

function PublishersLine({
  publishers,
  mayPublish,
  adminsToo = false,
  permissionHint = "Public site",
}: {
  publishers: Publishers;
  mayPublish: boolean;
  /** The voice: administrators can always publish it, whoever holds the permission. */
  adminsToo?: boolean;
  /** The permission's label, for saying which one a task would need. */
  permissionHint?: string;
}) {
  const you = mayPublish ? "you can publish. " : "";
  if (publishers.open) return <>every member can publish</>;
  if (publishers.tasks.length === 0) {
    if (adminsToo) {
      return (
        <span>
          {you}Admins. A task carrying the {permissionHint} permission would let its holder do it too.
        </span>
      );
    }
    return (
      <span>
        <strong>nobody can publish yet.</strong> No task carries the {permissionHint} permission; an admin can add it to one under{" "}
        <Link href="/settings?tab=permissions" className="text-[var(--accent-1)] underline">
          Access &amp; permissions
        </Link>
        .
      </span>
    );
  }
  const held = publishers.tasks.flatMap((t) => t.holders);
  return (
    <span>
      {you}
      {adminsToo ? "Admins, and " : ""}
      {publishers.tasks.map((t) => `“${t.title}”`).join(", ")}
      {held.length > 0 ? `, held by ${[...new Set(held)].join(", ")}` : ", which nobody holds at the moment"}
    </span>
  );
}

function summary(key: SiteSectionKey, draft: SiteContent): string {
  const firstLine = (text: string) => text.split("\n").find((l) => l.trim())?.trim() ?? "";
  switch (key) {
    case "intro":
      return [draft.intro.title || "The community's name", draft.intro.tagline].filter(Boolean).join(" · ") + (draft.intro.coverImageId ? " · cover photo" : "");
    case "about":
      return firstLine(draft.about.text) || "Empty";
    case "photos":
      return draft.photos.items.length === 0 ? "No photos" : `${draft.photos.items.length} photo${draft.photos.items.length === 1 ? "" : "s"}`;
    case "faq":
      return draft.faq.items.length === 0 ? "No questions" : `${draft.faq.items.length} question${draft.faq.items.length === 1 ? "" : "s"}`;
    case "getInvolved":
      return firstLine(draft.getInvolved.text) || "Only the open ways to apply";
    case "contact":
      return firstLine(draft.contact.text) || (draft.contact.links.length ? `${draft.contact.links.length} links` : "Empty");
  }
}
