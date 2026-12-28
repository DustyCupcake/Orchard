import { getField, sampleValuesFor } from "../content/fields";
import { PLACEHOLDERS } from "../content/placeholders";
import { renderEmailHtml, type EmailLook } from "./html";
import { emailFieldKeys, getEmailKind, type EmailKindId, type EmailWording } from "./kinds";
import { frameEmail, renderEmail, renderPush, type RenderedPush } from "./render";

// An email drawn with sample details, for whoever is rewording it
// (docs/plans/community-voice-plan.md §3.7, step E3). The same code the mailer
// sends with, and free of the database, so the editor redraws it as they type.

/** What a sample needs from the community: its names, words and look. */
export type SampleEnvelope = {
  communityName: string;
  sender: string;
  signature: string;
  contactLine: string;
  terms: Record<string, string>;
  look: EmailLook;
  baseUrl: string;
};

export type SampleEmail = { subject: string; text: string; html: string; push: RenderedPush | null };

export function sampleValues(id: EmailKindId, env: Pick<SampleEnvelope, "communityName" | "baseUrl">): Record<string, string> {
  const samples = sampleValuesFor(getField(emailFieldKeys(id).body));
  const base = env.baseUrl.replace(/\/+$/, "");
  return Object.fromEntries(
    Object.entries({ ...samples, community: env.communityName }).map(([key, value]) => [
      key,
      PLACEHOLDERS.get(key)?.type === "link" ? value.replace("https://example.org", base) : value,
    ]),
  );
}

/** The optional sections a preview starts with: every one, but for those that stand in for another. */
export function sampleSections(id: EmailKindId): string[] {
  return (getEmailKind(id).sections ?? []).filter((s) => !s.offInPreview).map((s) => s.name);
}

/** Throws a ContentError for a wording that couldn't be saved. */
export function renderSample(id: EmailKindId, wording: EmailWording, env: SampleEnvelope, sections: Iterable<string> = sampleSections(id)): SampleEmail {
  const values = sampleValues(id, env);
  const opts = { wording, sections, terms: env.terms, baseUrl: env.baseUrl };
  const frame = {
    communityName: env.communityName,
    name: "Dana",
    signature: env.signature.trim() || `— ${env.sender}`,
    contactLine: env.contactLine,
    baseUrl: env.baseUrl,
  };
  const { subject, text } = renderEmail(id, values, opts);
  return {
    subject,
    text: frameEmail(id, text, frame),
    html: renderEmailHtml(id, { ...opts, subject, values, frame, look: env.look }),
    push: renderPush(id, values, opts),
  };
}
