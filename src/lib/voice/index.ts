import { and, eq, inArray } from "drizzle-orm";
import { cache } from "react";
import { db } from "@/db";
import { community, contentDocument, contentVersion, storedFile, type member } from "@/db/schema";
import { getDocument, getPublishedContent, saveDraft, type DocumentView } from "../content-documents";
import { AppError } from "../errors";
import { getSiteDocument } from "../public-site";
import { chosenPageId, emptyVoice, storedLogoIds, VOICE_DOCUMENT, type VoiceContent } from "./document";

type Member = typeof member.$inferSelect;

// The look and voice (docs/plans/community-voice-plan.md, step F3), on the
// shared content-document mechanism. What this adds to it: a logo must be this
// community's own upload, and the readers below, which every email and page
// that speaks for the community goes through.

export { VOICE_DOCUMENT } from "./document";

export type VoiceEditorView = DocumentView & { draft: VoiceContent };

export async function getVoiceDocument(actor: Member): Promise<VoiceEditorView> {
  return (await getDocument(actor, VOICE_DOCUMENT)) as VoiceEditorView;
}

/** Save some of the voice's settings. `baseRevision` is the draft revision the form opened. */
export async function saveVoiceSettings(actor: Member, changes: Partial<VoiceContent>, baseRevision: number) {
  if (changes.logos) await requireOwnLogos(actor, storedLogoIds({ logos: changes.logos }));
  if (changes.interviewInfoLink) await requireOwnPage(actor, changes.interviewInfoLink);
  return saveDraft(actor, VOICE_DOCUMENT, { baseRevision, changes: changes as Record<string, unknown> });
}

async function requireOwnLogos(actor: Member, ids: string[]) {
  if (ids.length === 0) return;
  const unique = [...new Set(ids)];
  const rows = await db
    .select({ id: storedFile.id })
    .from(storedFile)
    .where(and(inArray(storedFile.id, unique), eq(storedFile.communityId, actor.communityId), eq(storedFile.purpose, "voice")));
  if (rows.length !== unique.length) throw new AppError("One of the logos isn't an image uploaded here. Upload it again.");
}

/** An extra page must be one the site has. One already chosen stays, or deleting it would block the form's other settings. */
async function requireOwnPage(actor: Member, link: string) {
  const pageId = chosenPageId(link);
  if (!pageId) return;
  if ((await getSiteDocument(actor)).draft.pages.some((p) => p.id === pageId)) return;
  if ((await getVoiceDocument(actor)).draft.interviewInfoLink === link) return;
  throw new AppError("The page for before an interview isn't one of the site's pages any more. Choose another.");
}

/** Every logo the voice's draft or any version names, so the clean-up job keeps them. */
export async function referencedVoiceFileIds(communityId: string): Promise<Set<string>> {
  const [doc] = await db
    .select({ id: contentDocument.id, draft: contentDocument.draft })
    .from(contentDocument)
    .where(and(eq(contentDocument.communityId, communityId), eq(contentDocument.key, VOICE_DOCUMENT.key)));
  if (!doc) return new Set();
  const versions = await db.select({ content: contentVersion.content }).from(contentVersion).where(eq(contentVersion.documentId, doc.id));
  const ids = new Set<string>();
  for (const content of [doc.draft, ...versions.map((v) => v.content)]) {
    const logos = (content as Partial<VoiceContent>).logos;
    if (logos) for (const id of storedLogoIds({ logos })) ids.add(id);
  }
  return ids;
}

/**
 * The voice as it is in effect: what is published, or before the first publish
 * what was set elsewhere, with the community's name where a setting is left
 * empty. This is what emails, the push fallback and the public site read.
 */
export type LiveVoice = VoiceContent & { communityName: string; sender: string };

export const getLiveVoice = cache(async (communityId: string): Promise<LiveVoice> => {
  const [row] = await db.select({ name: community.name }).from(community).where(eq(community.id, communityId));
  const published = (await getPublishedContent(communityId, VOICE_DOCUMENT)) as VoiceContent | null;
  const voice = published ?? ((await VOICE_DOCUMENT.inEffect!(communityId)) as unknown as VoiceContent);
  const communityName = row?.name ?? "";
  return {
    ...emptyVoice(),
    ...voice,
    words: { ...emptyVoice().words, ...voice.words },
    communityName,
    sender: voice.senderName.trim() || communityName,
  };
});

/** The community's own words for `{term.…}`, for rendering anything written. */
export async function getCommunityTerms(communityId: string): Promise<Record<string, string>> {
  return (await getLiveVoice(communityId)).words;
}
