import { redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { getCommunity } from "@/lib/settings";
import { getViewingContext } from "@/lib/view-as";
import { getVoiceDocument } from "@/lib/voice";

export const VOICE_HREF = "/settings?tab=voice";

/**
 * What every look-and-voice screen starts from. Only the people who may draft
 * it (holders of `voice`, and administrators) get past here to an edit
 * screen; everyone else reads it on the Voice tab.
 */
export async function loadVoiceEditor({ editing = true }: { editing?: boolean } = {}) {
  const ctx = await getViewingContext();
  if (!ctx.real || !ctx.viewing) redirect(await loginUrl());
  const viewing = ctx.viewing;
  const [community, view] = await Promise.all([getCommunity(viewing), getVoiceDocument(viewing)]);
  if (editing && !view.mayDraft) redirect(VOICE_HREF);
  return { viewing, community, view, draft: view.draft };
}
