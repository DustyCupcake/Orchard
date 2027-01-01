import ConfirmDialog from "@/components/ui/ConfirmDialog";
import EmptyState from "@/components/ui/EmptyState";
import FlashBanner from "@/components/ui/FlashBanner";
import { BUTTON_SECONDARY, Tag } from "@/components/ui/kit";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { listVersions } from "@/lib/content-documents";
import { getViewerClock } from "@/lib/view-clock";
import { PRIVACY_DOCUMENT } from "@/lib/privacy";
import { restorePrivacyAction } from "../actions";
import { loadPrivacyEditor, PRIVACY_HREF } from "../context";

export const dynamic = "force-dynamic";

// Every published version of the privacy notice, newest first: together with
// their dates, what anyone was told on a given day (data-privacy plan §4.3).
export default async function PrivacyVersionsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const { viewing, view } = await loadPrivacyEditor();
  const [versions, clock] = await Promise.all([listVersions(viewing, PRIVACY_DOCUMENT), getViewerClock()]);

  return (
    <Page width="content">
      <PageHeader
        title="Versions of the privacy notice"
        back={{ href: PRIVACY_HREF, label: "Voice" }}
      />
      <FlashBanner error={error} />
      {versions.length === 0 ? (
        <EmptyState>Nothing has been published yet.</EmptyState>
      ) : (
        <ol className="flex flex-col">
          {versions.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-[var(--border)] py-3 first:border-t-0">
              <div className="min-w-0 flex-1">
                <p className="text-[length:var(--text-body)] font-medium text-[var(--text)]">
                  Version {v.number} {v.isLive && <Tag tone="success">in effect</Tag>}
                </p>
                <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
                  {v.publishedBy}, {clock.dateTime(v.publishedAt)}
                  {v.note ? ` · “${v.note}”` : ""}
                </p>
              </div>
              {view.mayPublish && !v.isLive && (
                <ConfirmDialog
                  trigger="Restore into the draft"
                  triggerClassName={BUTTON_SECONDARY}
                  title={`Restore version ${v.number}?`}
                  confirmLabel="Restore into the draft"
                  action={restorePrivacyAction}
                  fields={{ versionId: v.id }}
                >
                  The draft becomes version {v.number}, replacing what has been drafted since. Nothing changes until it is published.
                </ConfirmDialog>
              )}
            </li>
          ))}
        </ol>
      )}
    </Page>
  );
}
