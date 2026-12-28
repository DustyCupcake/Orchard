import { redirect } from "next/navigation";
import { MessagePreview } from "@/components/Composer";
import FlashBanner from "@/components/ui/FlashBanner";
import { Field, FormActions } from "@/components/ui/Form";
import { Banner, BUTTON_PRIMARY, INPUT } from "@/components/ui/kit";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { getPublishedContent, sameContent } from "@/lib/content-documents";
import { getEmailKind } from "@/lib/email/kinds";
import { renderSample } from "@/lib/email/sample";
import { publishEmailWordingAction } from "../../actions";
import { loadEmailEditor } from "../../context";

export const dynamic = "force-dynamic";

// Publishing one email's wording (community-voice plan §3.10): what changes,
// before and after, and the email as it will arrive. It publishes the revision
// shown here, so a change made meanwhile is refused rather than published unseen.
export default async function PublishEmailWordingPage({
  params,
  searchParams,
}: {
  params: Promise<{ kind: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { kind: kindId } = await params;
  const { error } = await searchParams;
  const { id, spec, viewing, view, draft, envelope } = await loadEmailEditor(kindId);
  const back = `/voice/emails/${id}`;
  if (!view.mayPublish) redirect(back);
  const live = (await getPublishedContent(viewing.communityId, spec)) ?? spec.defaultContent();
  const changed = Object.entries(spec.fields)
    .filter(([f]) => !sameContent(view.draft[f], live[f]))
    .map(([f, field]) => ({ field: f, label: field.label, now: String(live[f]), next: String(view.draft[f]) }));
  const sample = view.problems.length === 0 ? renderSample(id, draft, envelope) : null;

  return (
    <Page width="form">
      <PageHeader
        title={`Publish “${getEmailKind(id).label}”`}
        description={view.live ? `Version ${view.live.number} is in effect now.` : "The standard wording is in effect now."}
        back={{ href: back, label: "The email" }}
      />
      <FlashBanner error={error} />
      {!view.changesWaiting ? (
        <Banner tone="success">The draft is what is in effect. There is nothing new to publish.</Banner>
      ) : !sample ? (
        <Banner tone="danger">
          <p>The draft can&apos;t be published until these are fixed:</p>
          <ul className="mt-2 list-disc pl-5">
            {view.problems.map((p, i) => (
              <li key={i}>
                {p.label}: {p.message}
              </li>
            ))}
          </ul>
        </Banner>
      ) : (
        <>
          <div className="flex flex-col gap-5">
            {changed.map((c) => (
              <section key={c.field}>
                <h2 className="text-[length:var(--text-heading)] font-medium text-[var(--text)]">{c.label}</h2>
                <div className="mt-2 grid gap-3 sm:grid-cols-2">
                  {[["Now", c.now], ["After publishing", c.next]].map(([title, text]) => (
                    <div key={title} className="min-w-0 rounded-[var(--radius-md)] border border-[var(--border)] p-3">
                      <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">{title}</p>
                      <p className="mt-1 whitespace-pre-wrap break-words text-[length:var(--text-body)] text-[var(--text)]">{text}</p>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
          <h2 className="mt-6 mb-2 text-[length:var(--text-heading)] font-medium text-[var(--text)]">How it will arrive</h2>
          <MessagePreview to="Dana, for example" subject={sample.subject} text={sample.text} html={sample.html} />
          <p className="mt-3 text-[length:var(--text-body)] text-[var(--text-muted)]">Every one of these emails sent from now on says this.</p>
          <form action={publishEmailWordingAction.bind(null, id)} className="mt-6 flex flex-col gap-5">
            <input type="hidden" name="revision" value={view.revision} />
            <Field id="note" label="What changed" hint="For the versions list and the settings history." optional>
              <input name="note" className={INPUT} maxLength={500} />
            </Field>
            <FormActions cancelHref={back}>
              <SubmitButton className={BUTTON_PRIMARY} pendingLabel="Publishing…">
                Publish
              </SubmitButton>
            </FormActions>
          </form>
        </>
      )}
    </Page>
  );
}
