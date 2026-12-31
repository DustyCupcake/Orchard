import { notFound, redirect } from "next/navigation";
import { ContentEditor } from "@/components/content/ContentEditor";
import { SiteForm } from "@/components/public-site/SiteForm";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import FlashBanner from "@/components/ui/FlashBanner";
import { BUTTON_SECONDARY } from "@/components/ui/kit";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import Section from "@/components/ui/Section";
import { NOTICE_SECTIONS, noticeChangesSincePublished, suggestedNoticeFor } from "@/lib/privacy";
import { savePrivacySectionAction, replaceWithSuggestedAction } from "../actions";
import { ChangedLines } from "../ChangedLines";
import { loadPrivacyEditor, PRIVACY_HREF } from "../context";

export const dynamic = "force-dynamic";

// One section of the privacy notice (docs/plans/data-privacy-plan.md §4), in
// the shared editor. Saving changes the draft; an admin publishes the whole.
export default async function PrivacySectionScreen({
  params,
  searchParams,
}: {
  params: Promise<{ section: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { section: key } = await params;
  const { error } = await searchParams;
  const section = NOTICE_SECTIONS.find((s) => s.key === key);
  if (!section) notFound();
  const { viewing, community, view, terms } = await loadPrivacyEditor();
  if (!view.mayDraft) redirect(PRIVACY_HREF);
  const [suggested, changes] = await Promise.all([
    suggestedNoticeFor(viewing.communityId),
    noticeChangesSincePublished(viewing.communityId),
  ]);
  const change = changes.find((c) => c.field === section.key);

  return (
    <Page width="form">
      <PageHeader title={section.label} description={section.hint} back={{ href: PRIVACY_HREF, label: "Voice" }} />
      <FlashBanner error={error} />
      {change && (
        <Section
          title="Check this section"
          description="How Orchard is set up has changed since the notice was published, and it would write this section differently now. Change yours if it is affected."
        >
          <ChangedLines was={change.was} is={change.is} />
        </Section>
      )}
      <SiteForm
        action={savePrivacySectionAction.bind(null, section.key)}
        revision={view.revision}
        cancelHref={PRIVACY_HREF}
        submitLabel="Save to the draft"
        savedMessage="Saved to the draft. People see it when an admin publishes the notice."
      >
        <ContentEditor
          field="privacy.section"
          name={section.key}
          label="Text"
          hint="Replace each part in [fill in: …] with the answer. The notice can't be published while any are left."
          defaultValue={view.draft[section.key]}
          rows={18}
          faces={["web"]}
          sampleValues={{ community: community.name }}
          terms={terms}
        />
      </SiteForm>
      {view.draft[section.key] !== suggested[section.key] && (
        <Section
          title="Orchard's own text"
          description="What Orchard would write here, from how it is set up now."
          action={
            <ConfirmDialog
              trigger="Use this instead"
              triggerClassName={BUTTON_SECONDARY}
              title="Replace the draft of this section?"
              confirmLabel="Replace it"
              action={replaceWithSuggestedAction}
              fields={{ section: section.key, revision: String(view.revision) }}
            >
              What is written in this section&apos;s draft is replaced with Orchard&apos;s text, blanks included. What is
              published stays as it is until the draft is published.
            </ConfirmDialog>
          }
        >
          <p className="whitespace-pre-wrap break-words rounded-[var(--radius-md)] border border-[var(--border)] p-3 text-[length:var(--text-meta)] text-[var(--text-muted)]">
            {suggested[section.key]}
          </p>
        </Section>
      )}
    </Page>
  );
}
