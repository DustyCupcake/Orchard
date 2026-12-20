import ConfirmDialog from "@/components/ui/ConfirmDialog";
import EmptyState from "@/components/ui/EmptyState";
import FlashBanner from "@/components/ui/FlashBanner";
import { BUTTON_SECONDARY, Tag } from "@/components/ui/kit";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { listVersions } from "@/lib/content-documents";
import { getViewerClock } from "@/lib/view-clock";
import { PAGES_DOCUMENT } from "@/lib/voice/pages";
import { resetPagesAction, restorePagesAction } from "../actions";
import { loadWordingEditor, PAGES_HREF } from "../context";

export const dynamic = "force-dynamic";

// Every published version of the joining pages' wording, newest first, with
// restore and the way back to the standard wording (community-voice plan §3.12).
export default async function WordingVersionsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const { viewing, view } = await loadWordingEditor();
  const [versions, clock] = await Promise.all([listVersions(viewing, PAGES_DOCUMENT), getViewerClock()]);

  return (
    <Page width="content">
      <PageHeader
        title="Versions of the joining pages' wording"
        back={{ href: PAGES_HREF, label: "Voice" }}
        actions={
          view.mayPublish && view.live ? (
            <ConfirmDialog
              trigger="Go back to the standard wording"
              triggerClassName={BUTTON_SECONDARY}
              title="Go back to the standard wording?"
              confirmLabel="Publish the standard wording"
              action={resetPagesAction}
            >
              Every piece goes back to the platform&apos;s own wording, published as a new version straight away. This version
              and the earlier ones stay here and can be restored.
            </ConfirmDialog>
          ) : undefined
        }
      />
      <FlashBanner error={error} />
      {versions.length === 0 ? (
        <EmptyState>Nothing has been published yet: the pages use the standard wording.</EmptyState>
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
                  action={restorePagesAction}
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
