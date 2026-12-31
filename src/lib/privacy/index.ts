import { and, eq, ne } from "drizzle-orm";
import { cache } from "react";
import { db } from "@/db";
import { admission, contentDocument, contentVersion, inquiry, member } from "@/db/schema";
import {
  defaultChangesSincePublished,
  getDocument,
  getPublishedContent,
  type ContentDocumentNeedsAction,
  type DocumentView,
} from "../content-documents";
import { isAdminHolder } from "../settings/admins";
import { blanksIn, NOTICE_SECTIONS, PRIVACY_DOCUMENT, PRIVACY_KEY, type PrivacyNotice } from "./document";
import { publicSuggestionFor } from "./facts";

type Member = typeof member.$inferSelect;

export { NOTICE_SECTIONS, PRIVACY_DOCUMENT, type NoticeSectionKey, type PrivacyNotice } from "./document";
export { suggestedNoticeFor } from "./facts";

export type PublicNotice = { notice: PrivacyNotice; published: { number: number; at: Date } | null };

/**
 * What /privacy shows anyone: the published notice, or, while there is none,
 * the one Orchard suggests. Never the draft, which any member can change and
 * nobody has answered for.
 */
export const getPublicNotice = cache(async (communityId: string): Promise<PublicNotice> => {
  const [live] = await db
    .select({ number: contentVersion.number, at: contentVersion.publishedAt })
    .from(contentDocument)
    .innerJoin(contentVersion, eq(contentVersion.id, contentDocument.liveVersionId))
    .where(and(eq(contentDocument.communityId, communityId), eq(contentDocument.key, PRIVACY_KEY)));
  const content = live ? await getPublishedContent(communityId, PRIVACY_DOCUMENT) : null;
  if (!live || !content) return { notice: await publicSuggestionFor(communityId), published: null };
  return { notice: content as PrivacyNotice, published: live };
});

export type PrivacyEditorView = DocumentView & { draft: PrivacyNotice };

export async function getPrivacyDocument(actor: Member): Promise<PrivacyEditorView> {
  return (await getDocument(actor, PRIVACY_DOCUMENT)) as PrivacyEditorView;
}

/** The sections Orchard would now write differently than when the notice was published. */
export async function noticeChangesSincePublished(communityId: string) {
  return (await defaultChangesSincePublished(communityId, PRIVACY_DOCUMENT)).map((c) => ({
    ...c,
    was: String(c.was),
    is: String(c.is),
  }));
}

/**
 * What Orchard would write now that the draft doesn't say. For a first publish,
 * when there is no earlier one to compare with: a draft may have been started
 * before the kitchen was turned on. Lines with a blank are left out, since
 * filling them in changes them.
 */
export function missingFromDraft(draft: PrivacyNotice, suggested: PrivacyNotice) {
  return NOTICE_SECTIONS.map((s) => {
    const said = new Set(draft[s.key].split("\n").map((l) => l.trim()));
    const lines = suggested[s.key].split("\n").filter((l) => l.trim() && !said.has(l.trim()) && blanksIn(l).length === 0);
    return { field: s.key, label: s.label, lines };
  }).filter((s) => s.lines.length > 0);
}

/** Whether the community holds anybody's data but `memberId`'s: a founder trying Orchard out owes nobody a notice yet. */
async function holdsOthersData(communityId: string, memberId: string): Promise<boolean> {
  const [others, applicants, inquiries] = await Promise.all([
    db.select({ id: member.id }).from(member).where(and(eq(member.communityId, communityId), ne(member.id, memberId))).limit(1),
    db.select({ id: admission.id }).from(admission).where(eq(admission.communityId, communityId)).limit(1),
    db.select({ id: inquiry.id }).from(inquiry).where(eq(inquiry.communityId, communityId)).limit(1),
  ]);
  return others.length + applicants.length + inquiries.length > 0;
}

/**
 * What the administrators have to do about the notice beyond a waiting draft
 * (§4.2, §4.5): publish a first one once there are people to tell, and look at
 * it again when how the install works has changed under it.
 */
export async function listPrivacyNeedsAction(actor: Member): Promise<ContentDocumentNeedsAction[]> {
  // Holders, not everyone who may act: until somebody is an admin, that is every member.
  if (!(await isAdminHolder(actor))) return [];
  const item = { key: PRIVACY_KEY, label: PRIVACY_DOCUMENT.label, href: PRIVACY_DOCUMENT.href };
  if ((await getPublishedContent(actor.communityId, PRIVACY_DOCUMENT)) === null) {
    if (!(await holdsOthersData(actor.communityId, actor.id))) return [];
    return [{ ...item, title: "Publish a privacy notice, so people know what happens to their data", tag: "none published" }];
  }
  const changes = await noticeChangesSincePublished(actor.communityId);
  if (changes.length === 0) return [];
  return [{ ...item, title: "The privacy notice may be out of date: how Orchard is set up has changed", tag: "check it" }];
}
