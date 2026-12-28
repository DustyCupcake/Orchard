import { eq } from "drizzle-orm";
import { db } from "@/db";
import { community } from "@/db/schema";
import { getLiveVoice } from "../voice";
import { getOwnEmailWording } from "../voice/emails";
import type { EmailKindId } from "./kinds";
import { renderPush, type RenderedPush } from "./render";

/**
 * What a kind's push says for this community (community-voice plan §4.1, step
 * E3): its published wording, else the default, with the community's words. Used
 * by whoever calls notify(), before it. It never throws: a notification is told
 * after the change it is about has been saved, so a wording that can't be read
 * costs the community its own words, not the member the news.
 */
export async function pushOfKind(communityId: string, id: EmailKindId, values: Readonly<Record<string, string>>): Promise<RenderedPush> {
  try {
    const [voice, wording] = await Promise.all([getLiveVoice(communityId), getOwnEmailWording(communityId, id)]);
    const push = renderPush(id, { community: voice.communityName, ...values }, { terms: voice.words, wording: wording ?? undefined });
    if (push) return push;
  } catch (err) {
    console.error(`[push] couldn't use the community's wording for ${id}`, err);
  }
  const [row] = await db
    .select({ name: community.name })
    .from(community)
    .where(eq(community.id, communityId))
    .catch(() => []);
  const push = renderPush(id, { community: row?.name ?? "the community", ...values });
  if (!push) throw new Error(`The kind ${id} has no push of its own`);
  return push;
}
