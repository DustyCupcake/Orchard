import { notFound, redirect } from "next/navigation";
import { getDocument } from "@/lib/content-documents";
import type { EmailKindId, EmailWording } from "@/lib/email/kinds";
import type { SampleEnvelope } from "@/lib/email/sample";
import { loginUrl } from "@/lib/login-destination";
import { publicAppUrl } from "@/lib/public-url";
import { getViewingContext } from "@/lib/view-as";
import { getLiveVoice } from "@/lib/voice";
import { emailDocument } from "@/lib/voice/emails";
import { emailLook } from "@/lib/voice/theme";

/** What every screen about one email's wording starts from. Any member drafts; the login link's kinds aren't here to find. */
export async function loadEmailEditor(kind: string) {
  const spec = emailDocument(kind);
  if (!spec) notFound();
  const ctx = await getViewingContext();
  if (!ctx.real || !ctx.viewing) redirect(await loginUrl());
  const viewing = ctx.viewing;
  const [view, voice] = await Promise.all([getDocument(viewing, spec), getLiveVoice(viewing.communityId)]);
  const baseUrl = publicAppUrl();
  const envelope: SampleEnvelope = {
    communityName: voice.communityName,
    sender: voice.sender,
    signature: voice.signature,
    contactLine: voice.contactLine,
    terms: voice.words,
    look: emailLook(voice, baseUrl),
    baseUrl,
  };
  return { id: kind as EmailKindId, spec, viewing, view, draft: view.draft as unknown as EmailWording, envelope };
}
