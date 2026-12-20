import { redirect } from "next/navigation";
import { getDocument, type DocumentView } from "@/lib/content-documents";
import { loginUrl } from "@/lib/login-destination";
import { getCommunity } from "@/lib/settings";
import { getViewingContext } from "@/lib/view-as";
import { getCommunityTerms } from "@/lib/voice";
import { PAGES_DOCUMENT, type PagesWording } from "@/lib/voice/pages";

export const PAGES_HREF = "/settings?tab=voice#pages";

/** What every wording screen starts from: the draft, and what this member may do with it. Any member drafts. */
export async function loadWordingEditor() {
  const ctx = await getViewingContext();
  if (!ctx.real || !ctx.viewing) redirect(await loginUrl());
  const viewing = ctx.viewing;
  const [community, view, terms] = await Promise.all([
    getCommunity(viewing),
    getDocument(viewing, PAGES_DOCUMENT) as Promise<DocumentView & { draft: PagesWording }>,
    getCommunityTerms(viewing.communityId),
  ]);
  return { viewing, community, view, draft: view.draft as PagesWording, terms };
}
