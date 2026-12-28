"use client";

import { useMemo, useState, useTransition } from "react";
import { ContentEditor } from "@/components/content/ContentEditor";
import { EmailPreview } from "@/components/EmailPreview";
import { SiteForm } from "@/components/public-site/SiteForm";
import { Banner, BUTTON_SECONDARY, CARD } from "@/components/ui/kit";
import { emailFieldKeys, getEmailKind, type EmailKindId, type EmailWording } from "@/lib/email/kinds";
import { renderSample, sampleSections, type SampleEnvelope } from "@/lib/email/sample";
import { saveEmailWordingAction, testEmailWordingAction, type TestResult } from "./actions";

// Rewording one email (docs/plans/community-voice-plan.md §3.9, step E3): its
// subject and text, the notification beside it where that has words of its own,
// and the whole email as it will arrive, drawn as the person types with the
// code that sends it.

export function EmailWordingForm({
  id,
  draft,
  standard,
  revision,
  envelope,
  pushHidden,
  cancelHref,
}: {
  id: EmailKindId;
  draft: EmailWording;
  standard: EmailWording;
  revision: number;
  envelope: SampleEnvelope;
  /** The notification never shows its text on a phone, whatever it says. */
  pushHidden: boolean;
  cancelHref: string;
}) {
  const kind = getEmailKind(id);
  const keys = emailFieldKeys(id);
  const [wording, setWording] = useState(draft);
  // The editors keep their own text; a new key starts them again from `wording`.
  const [startedFrom, setStartedFrom] = useState({ n: 0, wording: draft });
  const [sections, setSections] = useState<string[]>(() => sampleSections(id));
  const [test, setTest] = useState<TestResult | null>(null);
  const [testing, startTest] = useTransition();

  const sample = useMemo(() => {
    try {
      return renderSample(id, wording, envelope, sections);
    } catch {
      // The editors say what is wrong.
      return null;
    }
  }, [id, wording, envelope, sections]);

  const editor = (field: keyof EmailWording, label: string, extra: { hint?: string; rows?: number } = {}) => (
    <ContentEditor
      key={`${field}-${startedFrom.n}`}
      id={`email-${field}`}
      name={field}
      field={keys[field]}
      label={label}
      defaultValue={startedFrom.wording[field]}
      terms={envelope.terms}
      preview={false}
      onValueChange={(value) => setWording((w) => ({ ...w, [field]: value }))}
      required
      {...extra}
    />
  );
  const isStandard = (Object.keys(standard) as (keyof EmailWording)[]).every((f) => wording[f]?.trim() === standard[f]);

  return (
    <SiteForm
      action={saveEmailWordingAction.bind(null, id)}
      revision={revision}
      cancelHref={cancelHref}
      submitLabel="Save to the draft"
      savedMessage="Saved to the draft. Emails say it when someone publishes it."
    >
      {editor("subject", "Subject")}
      {editor("body", "Message", {
        rows: 14,
        hint: kind.greets
          ? "The greeting, the sign-off and the footer are added around it."
          : "The sign-off and the footer are added after it.",
      })}
      {typeof kind.push === "object" && (
        <fieldset className="flex min-w-0 flex-col gap-5">
          <legend className="mb-3 text-[length:var(--text-heading)] font-medium text-[var(--text)]">The notification</legend>
          {editor("pushTitle", "Title", { hint: "For people who turned notifications on. It can show on a locked phone, so keep it short." })}
          {editor("pushBody", "Text")}
        </fieldset>
      )}
      {!isStandard && (
        <div>
          <button
            type="button"
            className="text-[length:var(--text-meta)] text-[var(--accent-1)] underline"
            onClick={() => {
              setWording(standard);
              setStartedFrom((s) => ({ n: s.n + 1, wording: standard }));
            }}
          >
            Fill in the standard wording
          </button>
        </div>
      )}

      <section aria-labelledby="email-arrives" className="flex flex-col gap-2">
        <h2 id="email-arrives" className="text-[length:var(--text-heading)] font-medium text-[var(--text)]">
          How it will arrive
        </h2>
        {(kind.sections ?? []).length > 0 && (
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">Show the parts that are only sent:</legend>
            {kind.sections!.map((s) => (
              <label key={s.name} className="flex items-start gap-2 text-[length:var(--text-body)] text-[var(--text)]">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={sections.includes(s.name)}
                  onChange={(e) => setSections((all) => (e.target.checked ? [...all, s.name] : all.filter((n) => n !== s.name)))}
                />
                <span>
                  {s.when} <code className="text-[length:var(--text-meta)] text-[var(--text-muted)]">{s.name}</code>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <div className={CARD}>
          <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
            From {envelope.sender}, to Dana, for example. The details are samples.
          </p>
          {sample ? (
            <>
              <p className="mt-0.5 text-[length:var(--text-body)] font-medium text-[var(--text)]">{sample.subject}</p>
              <div className="mt-3">
                <EmailPreview html={sample.html} text={sample.text} />
              </div>
            </>
          ) : (
            <p className="mt-2 text-[length:var(--text-body)] text-[var(--text-muted)]">Fix what is listed under the text to see it here.</p>
          )}
        </div>
        {kind.push !== "none" && (
          <div className={CARD}>
            <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
              {pushHidden
                ? "As a notification, this email only says that something needs their attention, never what."
                : "As a notification, for people who turned them on"}
            </p>
            {!pushHidden && sample?.push && (
              <>
                <p className="mt-1 text-[length:var(--text-body)] font-medium text-[var(--text)]">{sample.push.title}</p>
                <p className="text-[length:var(--text-body)] text-[var(--text)]">{sample.push.body}</p>
              </>
            )}
          </div>
        )}
        <div className="flex flex-col items-start gap-2">
          <button
            type="button"
            className={BUTTON_SECONDARY}
            disabled={testing || !sample}
            onClick={(e) => {
              const form = new FormData(e.currentTarget.form!);
              startTest(async () => setTest(await testEmailWordingAction(id, sections, form)));
            }}
          >
            {testing ? "Sending…" : "Send me a test"}
          </button>
          <div aria-live="polite" className="w-full">
            {test && "error" in test && <Banner tone="danger">{test.error}</Banner>}
            {test && "tested" in test && (
              <Banner tone={test.logged ? "warning" : "success"}>
                {test.logged
                  ? "Mail isn't set up on this installation, so the test wasn't sent."
                  : `Sent to ${test.tested}, with sample details. Its links go to your dashboard.`}
              </Banner>
            )}
          </div>
        </div>
      </section>
    </SiteForm>
  );
}
