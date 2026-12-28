"use client";

import { useMemo, useState, type ReactNode } from "react";
import { ContentEditor } from "@/components/content/ContentEditor";
import { EmailPreview } from "@/components/EmailPreview";
import { CARD } from "@/components/ui/kit";
import { getField, sampleValuesFor, type FieldKey } from "@/lib/content/fields";
import { parseContent } from "@/lib/content/parse";
import { PROFILES } from "@/lib/content/profiles";
import { renderBlocksText } from "@/lib/content/render-text";
import type { EmailKindId } from "@/lib/email/kinds";
import { renderEmailHtml, type EmailLook } from "@/lib/email/html";
import { frameEmail } from "@/lib/email/render";
import type { CategoryKey } from "@/lib/notifications/catalogue";

// The one composer (docs/plans/community-voice-plan.md §5.1): every screen where
// a person writes to others draws its subject and body with this. Around the
// shared editor it adds what a person writing to others needs to see before
// sending: the email exactly as one recipient will get it, inside the
// community's frame (sender, footer), the push where the audience gets one, and
// a line saying how it will arrive.
//
// It only draws and checks. Each screen keeps its own audience controls, its own
// buttons and its own send path, because who a message goes to and who may see
// that it went differ between an announcement and an invitation (§5.1).
//
// The preview is rendered here with the same code the server sends with
// (src/lib/email/render.ts and html.ts), so what it shows is what arrives.

export type ComposerEnvelope = {
  // Which kind of email carries the text (src/lib/email/kinds.ts).
  kind: Extract<EmailKindId, "member_message" | "member_invite" | "admission_declined">;
  // The name the email comes from: the community's sender name.
  sender: string;
  communityName: string;
  signature?: string;
  contactLine?: string;
  // The community's colours, font, buttons and logo, resolved for an email.
  look: EmailLook;
  // For a member's message, who wrote it, and which notification category it goes under.
  writer?: string;
  category?: CategoryKey;
  // Who the preview is addressed to: "Dana, for example".
  toLabel: string;
};

type Props = {
  idPrefix: string;
  fields: { subject: FieldKey; body: FieldKey };
  subjectDefault?: string;
  bodyDefault?: string;
  bodyRows?: number;
  bodyHint?: ReactNode;
  // Real values for the preview where the screen knows them: the community, the writer.
  sampleValues: Record<string, string>;
  // The site's public address, so a link to one of its pages shows as the email will carry it.
  baseUrl: string;
  terms: Record<string, string>;
  envelope: ComposerEnvelope;
  // The push the audience gets, if any: its title. Its text is the subject.
  pushTitle?: string | null;
  // The "how it will arrive" line (§5.1), drawn above the screen's send button.
  arrival: ReactNode;
};

function render(field: FieldKey, source: string, values: Record<string, string>, terms: Record<string, string>, baseUrl: string) {
  const spec = getField(field);
  const parsed = parseContent(source, spec);
  if (parsed.problems.length > 0) return null;
  try {
    return renderBlocksText(parsed.blocks, { values, terms, baseUrl, singleLine: PROFILES[spec.profile].singleLine });
  } catch {
    // A placeholder with no sample value: the editor already shows it as a problem.
    return null;
  }
}

export function Composer(props: Props) {
  const { fields, envelope, terms, baseUrl } = props;
  const [subject, setSubject] = useState(props.subjectDefault ?? "");
  const [body, setBody] = useState(props.bodyDefault ?? "");

  const values = useMemo(
    () => ({ ...sampleValuesFor(getField(fields.subject)), ...sampleValuesFor(getField(fields.body)), ...props.sampleValues }),
    [fields, props.sampleValues],
  );
  const subjectText = render(fields.subject, subject, values, terms, baseUrl);
  const bodyText = render(fields.body, body, values, terms, baseUrl);
  const email = useMemo(() => {
    if (bodyText === null || body.trim() === "") return null;
    const frame = {
      communityName: envelope.communityName,
      signature: envelope.signature,
      contactLine: envelope.contactLine,
      writer: envelope.writer,
      category: envelope.category,
      baseUrl,
    };
    const written = { blocks: parseContent(body, getField(fields.body)).blocks, values };
    return {
      text: frameEmail(envelope.kind, bodyText, frame),
      html: renderEmailHtml(envelope.kind, { subject: subjectText ?? "", values, written, frame, look: envelope.look, terms, baseUrl }),
    };
  }, [body, bodyText, subjectText, envelope, values, fields.body, terms, baseUrl]);

  return (
    <>
      <ContentEditor
        id={`${props.idPrefix}-subject`}
        name="subject"
        label="Subject"
        field={fields.subject}
        defaultValue={props.subjectDefault}
        sampleValues={props.sampleValues}
        terms={terms}
        onValueChange={setSubject}
        required
      />
      <ContentEditor
        id={`${props.idPrefix}-body`}
        name="body"
        label="Message"
        hint={props.bodyHint}
        field={fields.body}
        defaultValue={props.bodyDefault}
        rows={props.bodyRows ?? 8}
        sampleValues={props.sampleValues}
        baseUrl={baseUrl}
        terms={terms}
        onValueChange={setBody}
        preview={false}
        required
      />

      <section aria-labelledby={`${props.idPrefix}-arrives`} className="flex flex-col gap-2">
        <h2 id={`${props.idPrefix}-arrives`} className="text-[length:var(--text-heading)] font-medium text-[var(--text)]">
          How it will arrive
        </h2>
        <div className={CARD}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[length:var(--text-meta)] text-[var(--text-muted)]">
            <dt>From</dt>
            <dd className="text-[var(--text)]">{envelope.sender}</dd>
            <dt>To</dt>
            <dd className="text-[var(--text)]">{envelope.toLabel}</dd>
            <dt>Subject</dt>
            <dd className="font-medium text-[var(--text)]">{subjectText || <span className="text-[var(--text-muted)]">(no subject yet)</span>}</dd>
          </dl>
          <div className="mt-3">
            {email ? (
              <EmailPreview {...email} />
            ) : (
              <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
                {body.trim() === "" ? "Write the message to see it here." : "Fix what is listed under the message to see it here."}
              </p>
            )}
          </div>
        </div>
        {props.pushTitle && (
          <div className={CARD}>
            <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">In the app, for people who turned notifications on</p>
            <p className="mt-1 text-[length:var(--text-body)] font-medium text-[var(--text)]">{props.pushTitle}</p>
            <p className="text-[length:var(--text-body)] text-[var(--text)]">{subjectText || "…"}</p>
          </div>
        )}
        <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">{props.arrival}</p>
      </section>
    </>
  );
}

/** An email as one person will read it, already rendered: the subject, then the whole of it. */
export function MessagePreview({
  to,
  subject,
  text,
  html,
  footer,
}: {
  to?: string;
  subject: string;
  text: string;
  html: string;
  footer?: ReactNode;
}) {
  return (
    <div className={CARD}>
      {to && <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">To {to}</p>}
      <p className="mt-0.5 text-[length:var(--text-body)] font-medium text-[var(--text)]">{subject}</p>
      <div className="mt-2">
        <EmailPreview text={text} html={html} />
      </div>
      {footer && <p className="mt-3 text-[length:var(--text-meta)] text-[var(--text-muted)]">{footer}</p>}
    </div>
  );
}
