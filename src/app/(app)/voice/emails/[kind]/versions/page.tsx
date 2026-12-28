import ConfirmDialog from "@/components/ui/ConfirmDialog";
import EmptyState from "@/components/ui/EmptyState";
import FlashBanner from "@/components/ui/FlashBanner";
import { BUTTON_SECONDARY, Tag } from "@/components/ui/kit";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { getVersionContent, listVersions } from "@/lib/content-documents";
import { getEmailKind } from "@/lib/email/kinds";
import { getViewerClock } from "@/lib/view-clock";
import { resetEmailWordingAction, restoreEmailWordingAction } from "../../actions";
import { loadEmailEditor } from "../../context";

export const dynamic = "force-dynamic";

// Every published wording of one email, newest first, each readable, with
// restore and the way back to the standard wording (community-voice plan §3.10).
export default async function EmailVersionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ kind: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { kind: kindId } = await params;
  const { error } = await searchParams;
  const { id, spec, viewing, view } = await loadEmailEditor(kindId);
  const [versions, clock] = await Promise.all([listVersions(viewing, spec), getViewerClock()]);
  const contents = await Promise.all(versions.map((v) => getVersionContent(viewing, spec, v.id)));

  return (
    <Page width="content">
      <PageHeader
        title={`Versions of “${getEmailKind(id).label}”`}
        back={{ href: `/voice/emails/${id}`, label: "The email" }}
        actions={
          view.mayPublish && view.live?.kind === "published" ? (
            <ConfirmDialog
              trigger="Go back to the standard wording"
              triggerClassName={BUTTON_SECONDARY}
              title="Go back to the standard wording?"
              confirmLabel="Use the standard wording"
              action={resetEmailWordingAction.bind(null, id)}
            >
              This email says what the platform wrote, straight away, and follows it if that changes later. Anything drafted is replaced. The
              versions here stay and can be restored.
            </ConfirmDialog>
          ) : undefined
        }
      />
      <FlashBanner error={error} />
      {versions.length === 0 ? (
        <EmptyState>Nothing has been published yet: this email uses the standard wording.</EmptyState>
      ) : (
        <ol className="flex flex-col">
          {versions.map((v, i) => (
            <li key={v.id} className="border-t border-[var(--border)] py-3 first:border-t-0">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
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
                    action={restoreEmailWordingAction.bind(null, id)}
                    fields={{ versionId: v.id }}
                  >
                    The draft becomes version {v.number}, replacing what has been drafted since. Nothing is sent until it is published.
                  </ConfirmDialog>
                )}
              </div>
              <details className="mt-2 text-[length:var(--text-body)] text-[var(--text)]">
                <summary className="cursor-pointer text-[length:var(--text-meta)] text-[var(--text-muted)] underline underline-offset-2">What it says</summary>
                <dl className="mt-2 flex flex-col gap-2">
                  {Object.entries(spec.fields).map(([f, field]) => (
                    <div key={f}>
                      <dt className="text-[length:var(--text-meta)] text-[var(--text-muted)]">{field.label}</dt>
                      <dd className="whitespace-pre-wrap break-words">{String(contents[i]?.content[f] ?? "")}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            </li>
          ))}
        </ol>
      )}
    </Page>
  );
}
