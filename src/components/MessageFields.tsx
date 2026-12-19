import type { ReactNode } from "react";
import { Field } from "@/components/ui/Form";
import { CARD, INPUT } from "@/components/ui/kit";

// The two fields every message in this app is written in: a subject line and a
// body. They were a pair of bare inputs repeated five times on /messages; the
// invite screen needed the same pair plus a list of the merge fields it fills
// in, so they live here once and both screens use them. It only draws the
// fields. Each screen keeps its own send path, because who a message goes to and
// where it is logged differ (docs/plans/archive/existing-member-invites-plan.md §1).
//
// No hooks, so it works in a Server Component and inside a client form alike.
// `idPrefix` is what keeps the ids unique when a page holds several forms.

export type MergeField = { token: string; meaning: string };

export function MessageFields({
  idPrefix,
  subjectDefault = "",
  bodyDefault = "",
  bodyRows = 3,
  mergeFields,
}: {
  idPrefix: string;
  subjectDefault?: string;
  bodyDefault?: string;
  bodyRows?: number;
  /** The `{placeholders}` the sender can use, listed under the body. */
  mergeFields?: MergeField[];
}) {
  return (
    <>
      <Field id={`${idPrefix}-subject`} label="Subject">
        <input type="text" name="subject" required defaultValue={subjectDefault} className={INPUT} />
      </Field>
      <Field
        id={`${idPrefix}-body`}
        label="Message"
        hint={
          mergeFields && mergeFields.length > 0 ? (
            <>
              Each person&rsquo;s own details are filled in where you write{" "}
              {mergeFields.map((f, i) => (
                <span key={f.token}>
                  {i > 0 && (i === mergeFields.length - 1 ? " or " : ", ")}
                  <code title={f.meaning}>{f.token}</code>
                </span>
              ))}
              .
            </>
          ) : undefined
        }
      >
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
