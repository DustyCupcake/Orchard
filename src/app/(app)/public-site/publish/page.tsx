import Link from "next/link";
import { redirect } from "next/navigation";
import FlashBanner from "@/components/ui/FlashBanner";
import { Field, FormActions } from "@/components/ui/Form";
import { Banner, BUTTON_PRIMARY, INPUT } from "@/components/ui/kit";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { changedParts } from "@/lib/public-site/document";
import { getViewerClock } from "@/lib/view-clock";
import { publishAction } from "../actions";
import { loadPublishedSite, loadSiteEditor, VOICE_HREF } from "../context";

export const dynamic = "force-dynamic";

// Publishing the draft (docs/plans/public-site-plan.md §6): for holders of
// `public_site`. It publishes the revision shown here, so an edit made while
// this page was open is refused rather than published unseen.
export default async function PublishSitePage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const { viewing, view, draft } = await loadSiteEditor();
  if (!view.mayPublish) redirect(VOICE_HREF);
  const [live, clock] = await Promise.all([loadPublishedSite(viewing.communityId), getViewerClock()]);
  const parts = changedParts(draft, live);

  return (
    <Page width="form">
      <PageHeader
        title="Publish the site"
        description={view.live ? `Version ${view.live.number} is published now.` : "Nothing has been published yet."}
        back={{ href: VOICE_HREF, label: "Public site" }}
      />
      <FlashBanner error={error} />

      {!view.changesWaiting ? (
        <Banner tone="success">The draft is what is published. There is nothing new to publish.</Banner>
      ) : (
        <>
          <p className="text-[length:var(--text-body)] text-[var(--text)]">
            Changed since {view.live ? `version ${view.live.number}` : "the empty site"}: <strong>{parts.join(", ") || "nothing visible"}</strong>.
            {view.updatedBy && view.updatedAt && (
              <span className="text-[var(--text-muted)]">
                {" "}Last changed by {view.updatedBy}, {clock.dateTime(view.updatedAt)}.
              </span>
            )}
          </p>
          <p className="mt-2 text-[length:var(--text-body)]">
            <Link href="/public-site/preview" className="text-[var(--accent-1)] underline">
              Look at the draft as visitors will see it
            </Link>{" "}
            before publishing.
          </p>

          {view.problems.length > 0 ? (
            <div className="mt-6">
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
            </div>
          ) : (
            <form action={publishAction} className="mt-6 flex flex-col gap-5">
              <input type="hidden" name="revision" value={view.revision} />
              <Field id="note" label="What changed" hint="For the versions list and the settings history." optional>
                <input name="note" className={INPUT} maxLength={500} />
              </Field>
              <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
                The site isn&apos;t visible to the public yet: switching it on comes with the public pages themselves.
              </p>
              <FormActions cancelHref={VOICE_HREF}>
                <SubmitButton className={BUTTON_PRIMARY} pendingLabel="Publishing…">Publish</SubmitButton>
              </FormActions>
            </form>
          )}
        </>
      )}
    </Page>
  );
}
