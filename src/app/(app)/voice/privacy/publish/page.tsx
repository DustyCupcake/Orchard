import { redirect } from "next/navigation";
import { NoticeView } from "@/components/privacy/NoticeView";
import FlashBanner from "@/components/ui/FlashBanner";
import { Field, FormActions } from "@/components/ui/Form";
import { Banner, BUTTON_PRIMARY, CARD, INPUT } from "@/components/ui/kit";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import Section from "@/components/ui/Section";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { missingFromDraft, noticeChangesSincePublished, suggestedNoticeFor } from "@/lib/privacy";
import { publishPrivacyAction } from "../actions";
import { ChangedLines } from "../ChangedLines";
import { loadPrivacyEditor, PRIVACY_HREF } from "../context";

export const dynamic = "force-dynamic";

// Publishing the privacy notice (docs/plans/data-privacy-plan.md §4): the whole
// text as people will read it, since an admin answers for all of it and not
// only for what changed. Also where a notice that may be out of date is
// confirmed as still right, which publishes it again.
export default async function PublishPrivacyPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const { viewing, community, view, terms } = await loadPrivacyEditor();
  if (!view.mayPublish) redirect(PRIVACY_HREF);
  const changes = await noticeChangesSincePublished(viewing.communityId);
  const missing = view.live ? [] : missingFromDraft(view.draft, await suggestedNoticeFor(viewing.communityId));
  const checking = Boolean(view.live) && !view.changesWaiting && changes.length > 0;
  const nothingToDo = Boolean(view.live) && !view.changesWaiting && !checking;

  return (
    <Page width="form">
      <PageHeader
        title={checking ? "Check the privacy notice" : "Publish the privacy notice"}
        description={view.live ? `Version ${view.live.number} is in effect now.` : "Nothing has been published yet."}
        back={{ href: PRIVACY_HREF, label: "Voice" }}
      />
      <FlashBanner error={error} />
      {nothingToDo ? (
        <Banner tone="success">The draft is what is in effect. There is nothing new to publish.</Banner>
      ) : (
        <>
          {changes.length > 0 && (
            <Section
              title="What has changed in Orchard"
              description="Since the notice was published, how Orchard is set up has changed. It would now write these sections differently. If yours are affected, edit them first."
            >
              <div className="flex flex-col gap-5">
                {changes.map((c) => (
                  <div key={c.field}>
                    <h3 className="mb-2 text-[length:var(--text-heading)] font-medium text-[var(--text)]">{c.label}</h3>
                    <ChangedLines was={c.was} is={c.is} />
                  </div>
                ))}
              </div>
            </Section>
          )}
          {missing.length > 0 && (
            <Section
              title="What the draft leaves out"
              description="Orchard would write this from how it is set up now, and the draft doesn't say it. That is fine if you changed it on purpose."
            >
              <div className="flex flex-col gap-5">
                {missing.map((m) => (
                  <div key={m.field}>
                    <h3 className="mb-2 text-[length:var(--text-heading)] font-medium text-[var(--text)]">{m.label}</h3>
                    <ChangedLines was="" is={m.lines.join("\n")} />
                  </div>
                ))}
              </div>
            </Section>
          )}
          {view.problems.length > 0 && (
            <Banner tone="danger">
              <p>The notice can&apos;t be published until these are done:</p>
              <ul className="mt-2 list-disc pl-5">
                {view.problems.map((p, i) => (
                  <li key={i}>
                    {p.label}: {p.message}
                  </li>
                ))}
              </ul>
            </Banner>
          )}
          <Section
            title={checking ? "The notice as it is" : "How it will read"}
            description="Read all of it. The community answers for what it says, and Orchard's text is a starting point, not legal advice."
          >
            <div className={CARD}>
              <NoticeView notice={view.draft} community={community.name} terms={terms} />
            </div>
          </Section>
          {view.problems.length === 0 && (
            <form action={publishPrivacyAction} className="flex flex-col gap-5">
              <input type="hidden" name="revision" value={view.revision} />
              {checking && <input type="hidden" name="unchanged" value="1" />}
              <Field id="note" label={checking ? "Note" : "What changed"} hint="For the versions list and the settings history." optional>
                <input name="note" className={INPUT} maxLength={500} />
              </Field>
              <FormActions cancelHref={PRIVACY_HREF}>
                <SubmitButton className={BUTTON_PRIMARY} pendingLabel="Publishing…">
                  {checking ? "It is still right" : "Publish"}
                </SubmitButton>
              </FormActions>
            </form>
          )}
        </>
      )}
    </Page>
  );
}
