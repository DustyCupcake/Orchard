import Link from "next/link";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import EmptyState from "@/components/ui/EmptyState";
import FlashBanner from "@/components/ui/FlashBanner";
import { BUTTON_SECONDARY, Tag } from "@/components/ui/kit";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { listVersions } from "@/lib/content-documents";
import { SITE_DOCUMENT } from "@/lib/public-site/document";
import { getViewerClock } from "@/lib/view-clock";
import { restoreAction } from "../actions";
import { loadSiteEditor, VOICE_HREF } from "../context";

export const dynamic = "force-dynamic";

// Every published version of the site, newest first (docs/plans/public-site-plan.md
// §9). Any member can read the list; holders restore a version into the
// draft, where it waits to be published like any other change.
export default async function SiteVersionsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const { viewing, view } = await loadSiteEditor();
  const [versions, clock] = await Promise.all([listVersions(viewing, SITE_DOCUMENT), getViewerClock()]);

  return (
    <Page width="content">
      <PageHeader title="Versions of the site" back={{ href: VOICE_HREF, label: "Public site" }} />
      <FlashBanner error={error} />
      {versions.length === 0 ? (
        <EmptyState>Nothing has been published yet. Each time the site is published, that version is kept here.</EmptyState>
      ) : (
        <ol className="flex flex-col">
          {versions.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-[var(--border)] py-3 first:border-t-0">
              <div className="min-w-0 flex-1">
                <p className="text-[length:var(--text-body)] font-medium text-[var(--text)]">
                  Version {v.number} {v.isLive && <Tag tone="success">published</Tag>}
                </p>
                <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
                  {v.publishedBy}, {clock.dateTime(v.publishedAt)}
                  {v.note ? ` · “${v.note}”` : ""}
                </p>
              </div>
              <Link href={`/public-site/preview?version=${v.id}`} className="text-[length:var(--text-meta)] text-[var(--accent-1)] underline">
                Look at it
              </Link>
              {view.mayPublish && !v.isLive && (
                <ConfirmDialog
                  trigger="Restore into the draft"
                  triggerClassName={BUTTON_SECONDARY}
                  title={`Restore version ${v.number}?`}
                  confirmLabel="Restore into the draft"
                  action={restoreAction}
                  fields={{ versionId: v.id }}
                >
                  The draft becomes version {v.number}, replacing what has been drafted since. Nothing on the site changes until it is
                  published.
                </ConfirmDialog>
              )}
            </li>
          ))}
        </ol>
      )}
    </Page>
  );
}
