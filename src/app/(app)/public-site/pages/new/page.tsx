import { getSitePrefix } from "@/lib/public-site/prefix";
import { redirect } from "next/navigation";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { LIMITS } from "@/lib/public-site/document";
import { loadSiteEditor, VOICE_HREF } from "../../context";
import { PageForm } from "../PageForm";

export const dynamic = "force-dynamic";

export default async function NewSitePage() {
  const { community, communityName, terms, view, draft } = await loadSiteEditor();
  if (draft.pages.length >= LIMITS.pages || !view.mayDraft) redirect(VOICE_HREF);
  return (
    <Page width="form">
      <PageHeader title="New page" description="A page of its own, listed at the foot of the site." back={{ href: VOICE_HREF, label: "Public site" }} />
      <PageForm page={null} communityName={communityName} terms={terms} editable prefix={(await getSitePrefix(community.id)).prefix} />
    </Page>
  );
}
