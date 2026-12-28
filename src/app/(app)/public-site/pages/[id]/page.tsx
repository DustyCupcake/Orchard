import { getSitePrefix } from "@/lib/public-site/prefix";
import Link from "next/link";
import { notFound } from "next/navigation";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import FlashBanner from "@/components/ui/FlashBanner";
import { BUTTON_DESTRUCTIVE } from "@/components/ui/kit";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { getLiveVoice, getVoiceDocument } from "@/lib/voice";
import { pageChoice } from "@/lib/voice/document";
import { deletePageAction } from "../../actions";
import { loadSiteEditor, VOICE_HREF } from "../../context";
import { PageForm } from "../PageForm";

export const dynamic = "force-dynamic";

export default async function EditSitePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const { id } = await params;
  const { error, notice } = await searchParams;
  const { viewing, community, communityName, terms, view, draft } = await loadSiteEditor();
  const page = draft.pages.find((p) => p.id === id);
  if (!page) notFound();
  const [liveVoice, voice] = await Promise.all([getLiveVoice(community.id), getVoiceDocument(viewing)]);
  const forInterviews = [liveVoice.interviewInfoLink, voice.draft.interviewInfoLink].includes(pageChoice(page.id));

  return (
    <Page width="form">
      <PageHeader
        title={page.title || "Untitled page"}
        back={{ href: VOICE_HREF, label: "Public site" }}
        actions={
          view.mayDraft ? (
            <ConfirmDialog
              trigger="Delete"
              triggerClassName={BUTTON_DESTRUCTIVE}
              title={`Delete “${page.title}”?`}
              confirmLabel="Delete the page"
              action={deletePageAction}
              fields={{ original: JSON.stringify(page) }}
            >
              It leaves the draft. Versions already published keep it, so restoring one brings it back.
              {forInterviews && " Interview invitations are set to link to this page: they will go without it once the site is published."}
            </ConfirmDialog>
          ) : undefined
        }
      />
      <FlashBanner error={error} notice={notice} />
      <PageForm page={page} communityName={communityName} terms={terms} editable={view.mayDraft} prefix={(await getSitePrefix(community.id)).prefix} />
      <p className="mt-6 text-[length:var(--text-meta)] text-[var(--text-muted)]">
        <Link href={`/public-site/preview/${page.slug}`} className="text-[var(--accent-1)] underline">
          See the page as it is drafted
        </Link>{" "}
        (after saving).
      </p>
    </Page>
  );
}
