import Link from "next/link";
import FlashBanner from "@/components/ui/FlashBanner";
import { BUTTON_PRIMARY, BUTTON_SECONDARY, Tag } from "@/components/ui/kit";
import Section from "@/components/ui/Section";
import type { DocumentView } from "@/lib/content-documents";
import { LIMITS, SITE_SECTIONS, type SiteContent, type SiteSectionKey } from "@/lib/public-site/document";
import type { ViewerClock } from "@/lib/view-clock";

// Settings → Voice: how the community presents itself (community-voice plan
// §3.11). For now it holds the public site (public-site plan §9); the look,
// the sender name and the emails join it in the voice plan's F3 and E3.
//
// Unlike the other tabs, this one is not read-only for non-admins: any member
// drafts the site, and publishing is for whoever holds `public_site`. The
// settings page renders it outside the admins-only fieldset for that reason.

export type VoiceTabData =
  | { moduleOn: false }
  | {
      moduleOn: true;
      view: DocumentView & { draft: SiteContent };
      versionCount: number;
      publishers: { open: boolean; tasks: { id: string; title: string; holders: string[] }[] };
      clock: ViewerClock;
    };

export default function VoiceTab({ data, notice }: { data: VoiceTabData; notice?: string }) {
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

  const { view, versionCount, publishers, clock } = data;
  const draft = view.draft;

  return (
    <>
      <FlashBanner notice={notice} />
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
              <Link href="/public-site/publish" className={BUTTON_PRIMARY}>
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
          <dd className="text-[var(--text-muted)]">not yet: the public pages come in a later update, and going live will be its own step</dd>
        </dl>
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
                  <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">/{p.slug}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}

function PublishersLine({ publishers, mayPublish }: { publishers: { open: boolean; tasks: { title: string; holders: string[] }[] }; mayPublish: boolean }) {
  if (publishers.open) return <>every member can publish</>;
  if (publishers.tasks.length === 0) {
    return (
      <span>
        <strong>nobody can publish yet.</strong> No task carries the Public site permission; an admin can add it to one under{" "}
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
      {mayPublish ? "you can publish. " : ""}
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
