"use client";

import { useState } from "react";
import { ContentEditor } from "@/components/content/ContentEditor";
import { BUTTON_GHOST, BUTTON_SECONDARY, INPUT } from "@/components/ui/kit";

// The public site's two text lists, questions and contact links
// (docs/plans/public-site-plan.md §4.1). Each row's inputs share a name, so the
// form posts them in order and the server zips them back together.

type Keyed<T> = T & { key: string };

function useRows<T>(initial: T[], blank: () => T) {
  const [rows, setRows] = useState<Keyed<T>[]>(initial.map((r, i) => ({ ...r, key: `r${i}` })));
  return {
    rows,
    add: () => setRows((rs) => [...rs, { ...blank(), key: `n${Date.now()}` }]),
    remove: (key: string) => setRows((rs) => rs.filter((r) => r.key !== key)),
    move: (index: number, by: number) =>
      setRows((rs) => {
        const next = [...rs];
        const [row] = next.splice(index, 1);
        next.splice(index + by, 0, row);
        return next;
      }),
  };
}

function RowButtons({ index, count, noun, onMove, onRemove }: { index: number; count: number; noun: string; onMove: (by: number) => void; onRemove: () => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      <button type="button" className={BUTTON_GHOST} disabled={index === 0} onClick={() => onMove(-1)} aria-label={`Move ${noun} ${index + 1} up`}>
        Up
      </button>
      <button type="button" className={BUTTON_GHOST} disabled={index === count - 1} onClick={() => onMove(1)} aria-label={`Move ${noun} ${index + 1} down`}>
        Down
      </button>
      <button type="button" className={BUTTON_GHOST} onClick={onRemove} aria-label={`Remove ${noun} ${index + 1}`}>
        Remove
      </button>
    </div>
  );
}

export function FaqList({
  initial,
  max,
  communityName,
  terms,
}: {
  initial: { question: string; answer: string }[];
  max: number;
  communityName: string;
  terms?: Record<string, string>;
}) {
  const { rows, add, remove, move } = useRows(initial, () => ({ question: "", answer: "" }));
  return (
    <div className="flex flex-col gap-4">
      {rows.length === 0 && <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">No questions yet.</p>}
      <ol className="flex flex-col gap-4">
        {rows.map((row, i) => (
          <li key={row.key} className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-[var(--border)] p-3">
            <label className="flex flex-col gap-1 text-[length:var(--text-body)] font-medium text-[var(--text)]">
              Question {i + 1}
              <input name="faq.question" defaultValue={row.question} className={INPUT} required />
            </label>
            <ContentEditor
              field="site.section"
              name="faq.answer"
              label="Answer"
              defaultValue={row.answer}
              rows={4}
              faces={["web"]}
              sampleValues={{ community: communityName }}
              terms={terms}
            />
            <RowButtons index={i} count={rows.length} noun="question" onMove={(by) => move(i, by)} onRemove={() => remove(row.key)} />
          </li>
        ))}
      </ol>
      {rows.length < max && (
        <button type="button" className={`${BUTTON_SECONDARY} w-fit`} onClick={add}>
          Add a question
        </button>
      )}
    </div>
  );
}

export function LinkList({ initial, max }: { initial: { label: string; url: string }[]; max: number }) {
  const { rows, add, remove, move } = useRows(initial, () => ({ label: "", url: "" }));
  return (
    <div className="flex flex-col gap-3">
      <ol className="flex flex-col gap-3">
        {rows.map((row, i) => (
          <li key={row.key} className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[var(--border)] p-3">
            <div className="grid gap-2 sm:grid-cols-[1fr_2fr]">
              <label className="flex flex-col gap-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                Name
                <input name="link.label" defaultValue={row.label} placeholder="Instagram" className={INPUT} />
              </label>
              <label className="flex flex-col gap-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                Address
                <input name="link.url" defaultValue={row.url} placeholder="https://…" inputMode="url" className={INPUT} />
              </label>
            </div>
            <RowButtons index={i} count={rows.length} noun="link" onMove={(by) => move(i, by)} onRemove={() => remove(row.key)} />
          </li>
        ))}
      </ol>
      {rows.length < max ? (
        <button type="button" className={`${BUTTON_SECONDARY} w-fit`} onClick={add}>
          Add a link
        </button>
      ) : (
        <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">That is the most there can be: {max}.</p>
      )}
    </div>
  );
}
