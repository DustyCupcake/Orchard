import { redirect } from "next/navigation";
import FlashBanner from "@/components/ui/FlashBanner";
import { Field, FormActions } from "@/components/ui/Form";
import { Banner, BUTTON_PRIMARY, INPUT } from "@/components/ui/kit";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { getPublishedContent, sameContent } from "@/lib/content-documents";
import { defaultWording, PAGES_DOCUMENT, WORDING_PAGES, type PagesWording } from "@/lib/voice/pages";
import { publishPagesAction } from "../actions";
import { loadWordingEditor, PAGES_HREF } from "../context";

export const dynamic = "force-dynamic";

// Publishing the joining pages' wording (community-voice plan §3.12). It
// publishes the revision shown here, so a change made meanwhile is refused
// rather than published unseen.
export default async function PublishWordingPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const { viewing, view, draft } = await loadWordingEditor();
  if (!view.mayPublish) redirect(PAGES_HREF);
  const live = ((await getPublishedContent(viewing.communityId, PAGES_DOCUMENT)) ?? defaultWording()) as PagesWording;
  const changed = WORDING_PAGES.flatMap((p) =>
    p.pieces.filter((x) => !sameContent(draft[x.key], live[x.key])).map((x) => `${p.label}: ${x.label.toLowerCase()}`),
  );

  return (
    <Page width="form">
      <PageHeader
        title="Publish the joining pages' wording"
        description={view.live ? `Version ${view.live.number} is in effect now.` : "Nothing has been published yet: the standard wording is in effect."}
        back={{ href: PAGES_HREF, label: "Voice" }}
      />
      <FlashBanner error={error} />
      {!view.changesWaiting ? (
        <Banner tone="success">The draft is what is in effect. There is nothing new to publish.</Banner>
      ) : view.problems.length > 0 ? (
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
          <p className="text-[length:var(--text-body)] text-[var(--text)]">Changed:</p>
          <ul className="mt-2 list-disc pl-5 text-[length:var(--text-body)] text-[var(--text)]">
            {changed.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <p className="mt-3 text-[length:var(--text-body)] text-[var(--text-muted)]">Anyone opening those pages sees the new wording straight away.</p>
          <form action={publishPagesAction} className="mt-6 flex flex-col gap-5">
            <input type="hidden" name="revision" value={view.revision} />
            <Field id="note" label="What changed" hint="For the versions list and the settings history." optional>
              <input name="note" className={INPUT} maxLength={500} />
            </Field>
            <FormActions cancelHref={PAGES_HREF}>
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
