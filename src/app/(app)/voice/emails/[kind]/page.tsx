import Link from "next/link";
import FlashBanner from "@/components/ui/FlashBanner";
import { Banner, BUTTON_SECONDARY, Tag } from "@/components/ui/kit";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { defaultChangesSincePublished } from "@/lib/content-documents";
import { defaultEmailWording, getEmailKind } from "@/lib/email/kinds";
import { getCategory } from "@/lib/notifications/catalogue";
import { EMAILS_HREF, getOwnEmailWording } from "@/lib/voice/emails";
import { keepEmailWordingAction } from "../actions";
import { loadEmailEditor } from "../context";
import { EmailWordingForm } from "../EmailWordingForm";

export const dynamic = "force-dynamic";

// One email's wording (community-voice plan §4.2, step E3). Saving changes the
// draft; nobody is sent it until it is published.
export default async function EmailWordingScreen({
  params,
  searchParams,
}: {
  params: Promise<{ kind: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { kind: kindId } = await params;
  const { error } = await searchParams;
  const { id, spec, viewing, view, draft, envelope } = await loadEmailEditor(kindId);
  const kind = getEmailKind(id);
  const [own, moved] = await Promise.all([
    getOwnEmailWording(viewing.communityId, id),
    defaultChangesSincePublished(viewing.communityId, spec),
  ]);
  const broken = view.live?.kind === "published" && !own;
  const category = typeof kind.delivery === "string" && kind.delivery !== "transactional" ? getCategory(kind.delivery) : undefined;

  return (
    <Page width="form">
      <PageHeader
        title={kind.label}
        description={
          category
            ? `Sent to people who get emails about: ${category.label}.`
            : "Sent to someone joining, whatever their settings say."
        }
        back={{ href: EMAILS_HREF, label: "Voice" }}
        actions={
          <>
            {view.live && (
              <Link href={`/voice/emails/${id}/versions`} className={BUTTON_SECONDARY}>
                Versions
              </Link>
            )}
            {view.mayPublish && view.changesWaiting && (
              <Link href={`/voice/emails/${id}/publish`} className={BUTTON_SECONDARY}>
                Publish
              </Link>
            )}
          </>
        }
      />
      <FlashBanner error={error} />
      <p className="mb-5 flex flex-wrap items-center gap-2 text-[length:var(--text-body)] text-[var(--text)]">
        {own && view.live?.kind === "published" ? `Emails use the community's own wording, version ${view.live.number}.` : "Emails use the standard wording."}
        {view.changesWaiting && <Tag tone="warning">changes waiting</Tag>}
      </p>
      {broken && (
        <div className="mb-5">
          <Banner tone="danger">
            Version {view.live!.number} no longer works with this email, so the standard wording is sent instead. Fix what is listed below,
            save, and publish it again.
          </Banner>
        </div>
      )}
      {moved.length > 0 && (
        <div className="mb-5">
          <Banner tone="warning">
            <p>The standard wording has changed since the community published its own. Yours still goes out.</p>
            {moved.map((m) => (
              <details key={m.field} className="mt-2">
                <summary className="cursor-pointer underline underline-offset-2">{m.label}: before and now</summary>
                <div className="mt-2 grid gap-3 sm:grid-cols-2">
                  <Wording title="The standard before" text={String(m.was)} />
                  <Wording title="The standard now" text={String(m.is)} />
                </div>
              </details>
            ))}
            {view.mayPublish && !view.changesWaiting && !broken && (
              <form action={keepEmailWordingAction.bind(null, id)} className="mt-3">
                <input type="hidden" name="revision" value={view.revision} />
                <SubmitButton className={BUTTON_SECONDARY} pendingLabel="Saving…">
                  Keep ours
                </SubmitButton>
              </form>
            )}
          </Banner>
        </div>
      )}
      <EmailWordingForm
        id={id}
        draft={draft}
        standard={defaultEmailWording(id)}
        revision={view.revision}
        envelope={envelope}
        pushHidden={category?.lockScreen === "generic"}
        cancelHref={EMAILS_HREF}
      />
    </Page>
  );
}

function Wording({ title, text }: { title: string; text: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[length:var(--text-meta)] font-medium">{title}</p>
      <p className="mt-1 whitespace-pre-wrap break-words text-[length:var(--text-meta)]">{text}</p>
    </div>
  );
}
