import type { ReactNode } from "react";
import { ContentEditor } from "@/components/content/ContentEditor";
import { Field } from "@/components/ui/Form";
import { CARD, INPUT } from "@/components/ui/kit";
import type { FieldKey } from "@/lib/content/fields";

// The two fields every message in this app is written in: a subject line and a
// body. They were a pair of bare inputs repeated five times on /messages; the
// invite screen needed the same pair with placeholders, so they live here once
// and both screens use them. It only draws the fields. Each screen keeps its
// own send path, because who a message goes to and where it is logged differ
// (docs/plans/archive/existing-member-invites-plan.md §1).
//
// Given `content`, both fields are the shared editor in the content format
// (docs/plans/community-voice-plan.md §3.9): placeholders to insert, the
// formatting cheat-sheet, problems as they are typed, and a preview. /messages
// still uses the plain pair until it moves onto the composer (step C1).
//
// No hooks of its own, so it works in a Server Component and inside a client
// form alike. `idPrefix` is what keeps the ids unique when a page holds several forms.

export function MessageFields({
  idPrefix,
  subjectDefault = "",
  bodyDefault = "",
  bodyRows = 3,
  content,
}: {
  idPrefix: string;
  subjectDefault?: string;
  bodyDefault?: string;
  bodyRows?: number;
  /** The fields this message is declared as, in src/lib/content/fields.ts. */
  content?: {
    subject: FieldKey;
    body: FieldKey;
    sampleValues?: Record<string, string>;
    baseUrl?: string;
    terms?: Record<string, string>;
  };
}) {
  if (content) {
    return (
      <>
        <ContentEditor
          id={`${idPrefix}-subject`}
          name="subject"
          label="Subject"
          field={content.subject}
          defaultValue={subjectDefault}
          sampleValues={content.sampleValues}
          terms={content.terms}
          required
        />
        <ContentEditor
          id={`${idPrefix}-body`}
          name="body"
          label="Message"
          hint="Each person’s own details are filled in where you write a placeholder."
          field={content.body}
          defaultValue={bodyDefault}
          rows={bodyRows}
          sampleValues={content.sampleValues}
          baseUrl={content.baseUrl}
          terms={content.terms}
          required
        />
      </>
    );
  }
  return (
    <>
      <Field id={`${idPrefix}-subject`} label="Subject">
        <input type="text" name="subject" required defaultValue={subjectDefault} className={INPUT} />
      </Field>
      <Field id={`${idPrefix}-body`} label="Message">
        <textarea name="body" required rows={bodyRows} defaultValue={bodyDefault} className={INPUT} />
      </Field>
    </>
  );
}

/** A message as one person will read it: the subject, then the body with its line breaks. */
export function MessagePreview({
  to,
  subject,
  body,
  footer,
}: {
  to?: string;
  subject: string;
  body: string;
  footer?: ReactNode;
}) {
  return (
    <div className={CARD}>
      {to && <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">To {to}</p>}
      <p className="mt-0.5 text-[length:var(--text-body)] font-medium text-[var(--text)]">{subject}</p>
      <p className="mt-2 whitespace-pre-wrap text-[length:var(--text-body)] text-[var(--text)]">{body}</p>
      {footer && <p className="mt-3 text-[length:var(--text-meta)] text-[var(--text-muted)]">{footer}</p>}
    </div>
  );
}
