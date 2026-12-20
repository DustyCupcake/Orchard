import { cache } from "react";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { community } from "@/db/schema";
import { getPublishedContent } from "../content-documents";
import { getOrCreateCommunity } from "../community";
import { isModuleEnabled } from "../modules";
import { getLiveVoice } from "../voice";
import { SITE_DOCUMENT } from "./document";
import { getSiteLiveState } from "./live";

// How the community shows itself on the pages a person sees before they are a
// member (community-voice plan §3.12): its name, its published look and
// voice, its words, and whether there is a live site for its logo to lead
// back to. Read once per request.

export type CommunityFace = {
  communityId: string;
  name: string;
  voice: Awaited<ReturnType<typeof getLiveVoice>>;
  terms: Record<string, string>;
  siteLive: boolean;
};

/** Whether the public site is on the internet: module on, switched live, something published. */
export async function isSiteLive(communityId: string): Promise<boolean> {
  const [row] = await db.select({ modulesEnabled: community.modulesEnabled }).from(community).where(eq(community.id, communityId));
  if (!row || !isModuleEnabled(row, "public_site")) return false;
  if (!(await getSiteLiveState(communityId)).isLive) return false;
  return (await getPublishedContent(communityId, SITE_DOCUMENT)) !== null;
}

export const getCommunityFace = cache(async (): Promise<CommunityFace> => {
  const row = await getOrCreateCommunity();
  const [voice, siteLive] = await Promise.all([getLiveVoice(row.id), isSiteLive(row.id)]);
  return { communityId: row.id, name: row.name, voice, terms: voice.words, siteLive };
});

/** "An interview", "A conversation": the community's word with its article, for a list. */
export function withArticle(word: string): string {
  const text = `${/^[aeiou]/i.test(word) ? "an" : "a"} ${word}`;
  return text[0].toUpperCase() + text.slice(1);
}

/** The word with a capital, for a heading. */
export function capitalised(word: string): string {
  return word ? word[0].toUpperCase() + word.slice(1) : word;
}
