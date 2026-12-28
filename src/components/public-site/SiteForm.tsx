"use client";

import { useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Banner } from "@/components/ui/kit";
import { BUTTON_PRIMARY } from "@/components/ui/kit";
import type { SiteFormResult } from "@/app/(app)/public-site/actions";
import type { ExtraPage } from "@/lib/public-site/document";

// The public site's edit forms (docs/plans/public-site-plan.md §9). Submitted by
// hand rather than through `<form action>`, because React resets a form once
// its action returns, and a long text lost to a refused save is the one thing
// this screen must not do. The answer comes back here: problems at their
// lines, or the other person's version on a conflict, with the revision (or
// the page as it now is) to save from next.

export function SiteForm({
  action,
  revision: initialRevision,
  original: initialOriginal,
  submitLabel = "Save",
  cancelHref,
  savedMessage = "Saved to the draft. It goes on the site when someone publishes it.",
  children,
}: {
  action: (form: FormData) => Promise<SiteFormResult>;
  revision?: number;
  /** For a page: the page as it was opened, or null for a new one. */
  original?: ExtraPage | null;
  submitLabel?: string;
  cancelHref: string;
  /** What a save says, where the thing drafted isn't the site. */
  savedMessage?: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<SiteFormResult | null>(null);
  const [revision, setRevision] = useState(initialRevision);
  const [original, setOriginal] = useState(initialOriginal);
  const statusRef = useRef<HTMLDivElement>(null);

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    start(async () => {
      const answer = await action(data);
      setResult(answer);
      if (answer.revision !== undefined) setRevision(answer.revision);
      if (answer.original !== undefined) setOriginal(answer.original);
      if (answer.saved) router.refresh();
      statusRef.current?.focus();
    });
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5">
      {revision !== undefined && <input type="hidden" name="revision" value={revision} />}
      {original !== undefined && <input type="hidden" name="original" value={original ? JSON.stringify(original) : ""} />}

      <div ref={statusRef} tabIndex={-1} className="outline-none" aria-live="polite">
        {result?.saved && <Banner tone="success">{savedMessage}</Banner>}
        {result?.error && (
          <Banner tone="danger">
            <p>{result.conflict ? result.conflict.message : result.error}</p>
            {result.problems && result.problems.length > 0 && (
              <ul className="mt-2 list-disc pl-5">
                {result.problems.map((p, i) => (
                  <li key={i}>
                    {p.label}
                    {p.line > 0 ? `, line ${p.line}` : ""}: {p.message}
                  </li>
                ))}
              </ul>
            )}
          </Banner>
        )}
        {result?.conflict && result.conflict.theirs.length > 0 && (
          <div className="mt-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-sunken)] p-4">
            <p className="text-[length:var(--text-meta)] font-medium text-[var(--text-muted)]">Their version, as it is in the draft now</p>
            <dl className="mt-2 flex flex-col gap-2">
              {result.conflict.theirs.map((t, i) => (
                <div key={i}>
                  <dt className="text-[length:var(--text-meta)] text-[var(--text-muted)]">{t.label}</dt>
                  <dd className="whitespace-pre-wrap text-[length:var(--text-body)] text-[var(--text)]">{t.text}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
      </div>

      {children}

      <div className="flex items-center gap-4">
        <button type="submit" className={BUTTON_PRIMARY} disabled={pending}>
          {pending ? "Saving…" : result?.conflict ? `${submitLabel} mine instead` : submitLabel}
        </button>
        <a href={cancelHref} className="text-[length:var(--text-body)] text-[var(--text-muted)] underline">
          Back
        </a>
      </div>
    </form>
  );
}
