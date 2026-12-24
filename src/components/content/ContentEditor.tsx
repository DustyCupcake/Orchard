"use client";

import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import { INPUT } from "@/components/ui/kit";
import { getField, placeholdersFor, sampleValuesFor, type FieldKey } from "@/lib/content/fields";
import { parseContent } from "@/lib/content/parse";
import { defaultTerms, TERMS } from "@/lib/content/placeholders";
import { PROFILES, type Profile } from "@/lib/content/profiles";
import { renderBlocksText } from "@/lib/content/render-text";
import type { FieldSpec } from "@/lib/content/fields";
import { ContentView } from "./ContentView";

// The one editor for everything written in Orchard (docs/plans/community-voice-plan.md
// §3.9): a plain text box, with the field's cheat-sheet, the placeholders it
// offers, the problems the parser finds as the person types, and a live preview.
// It is deliberately not a rich-text editor: what is typed is exactly what is
// stored, and a contenteditable surface is where markup gets in.
//
// The parser is the same code the server runs, so what this shows as a problem
// is what a save would refuse. The server still checks: this is a courtesy.

export type PreviewFace = "text" | "web";

const FACE_LABEL: Record<PreviewFace, string> = { text: "As an email", web: "On a page" };

type Props = {
  field: FieldKey;
  // The form field's name and the control's id.
  name: string;
  id?: string;
  label: ReactNode;
  hint?: ReactNode;
  defaultValue?: string;
  rows?: number;
  required?: boolean;
  // Which faces the preview offers, first one shown first. An email is plain
  // text until HTML mail exists, so that is the honest face for one today.
  faces?: PreviewFace[];
  // Overrides for the registry's sample values, e.g. the community's real name.
  sampleValues?: Record<string, string>;
  // Show the live preview under the field. A subject has none.
  preview?: boolean;
  // The site's public address, so the email face shows "/apply" as the full
  // link an email will carry.
  baseUrl?: string;
  // The community's own words for `{term.…}`; the platform's defaults if not given.
  terms?: Record<string, string>;
  // Told each time the text changes, for a preview drawn outside the editor (the composer's).
  onValueChange?: (value: string) => void;
};

export function ContentEditor({
  field,
  name,
  id,
  label,
  hint,
  defaultValue = "",
  rows = 6,
  required,
  faces = ["text"],
  sampleValues,
  preview,
  baseUrl,
  terms,
  onValueChange,
}: Props) {
  const spec = getField(field);
  const profile = PROFILES[spec.profile];
  const generatedId = useId();
  const controlId = id ?? `${generatedId}-${name}`;
  const [value, setValue] = useState(defaultValue);
  const [face, setFace] = useState<PreviewFace>(faces[0] ?? "text");
  const ref = useRef<HTMLTextAreaElement & HTMLInputElement>(null);

  const parsed = useMemo(() => parseContent(value, spec), [value, spec]);
  const placeholders = placeholdersFor(spec);
  const values = useMemo(() => ({ ...sampleValuesFor(spec), ...sampleValues }), [spec, sampleValues]);
  const showPreview = preview ?? !profile.singleLine;

  function insert(text: string) {
    const el = ref.current;
    if (!el) {
      setValue(value + text);
      onValueChange?.(value + text);
      return;
    }
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const next = value.slice(0, start) + text + value.slice(end);
    setValue(next);
    onValueChange?.(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + text.length, start + text.length);
    });
  }

  const hintId = `${controlId}-hint`;
  const problemsId = `${controlId}-problems`;
  const describedBy = [hint ? hintId : null, parsed.problems.length > 0 ? problemsId : null].filter(Boolean).join(" ");
  const controlProps = {
    ref,
    id: controlId,
    name,
    required,
    value,
    onChange: (e: { target: { value: string } }) => {
      setValue(e.target.value);
      onValueChange?.(e.target.value);
    },
    className: INPUT,
    "aria-describedby": describedBy || undefined,
    "aria-invalid": parsed.problems.length > 0 || undefined,
  };

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={controlId} className="text-[length:var(--text-body)] font-medium text-[var(--text)]">
        {label}
      </label>
      {hint && (
        <p id={hintId} className="-mt-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
          {hint}
        </p>
      )}
      {profile.singleLine ? <input type="text" {...controlProps} /> : <textarea rows={rows} {...controlProps} />}

      {(placeholders.length > 0 || !profile.singleLine) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
          {placeholders.length > 0 && (
            <span className="flex flex-wrap items-center gap-1">
              <span>Insert:</span>
              {placeholders.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  title={p.meaning}
                  aria-label={`Insert {${p.key}}: ${p.meaning}`}
                  onClick={() => insert(`{${p.key}}`)}
                  className="rounded-[var(--radius-sm)] border border-[var(--border)] px-1.5 py-0.5 font-mono text-[var(--text)] hover:bg-[var(--surface-sunken)]"
                >
                  {`{${p.key}}`}
                </button>
              ))}
            </span>
          )}
          {!profile.singleLine && <CheatSheet profile={profile} spec={spec} />}
        </div>
      )}

      {parsed.problems.length > 0 && (
        <ul id={problemsId} aria-live="polite" className="flex flex-col gap-0.5 text-[length:var(--text-meta)] text-[var(--danger)]">
          {parsed.problems.map((p, i) => (
            <li key={i}>
              {p.line > 0 && !profile.singleLine ? `Line ${p.line}: ` : ""}
              {p.message}
            </li>
          ))}
        </ul>
      )}

      {showPreview && (
        <div className="mt-1 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[length:var(--text-meta)] font-medium text-[var(--text-muted)]">
              Preview, with sample details
            </span>
            {faces.length > 1 && (
              <span role="group" aria-label="Preview as" className="flex gap-1">
                {faces.map((f) => (
                  <button
                    key={f}
                    type="button"
                    aria-pressed={face === f}
                    onClick={() => setFace(f)}
                    className={`rounded-[var(--radius-sm)] px-2 py-0.5 text-[length:var(--text-meta)] ${
                      face === f ? "bg-[var(--surface-sunken)] text-[var(--text)]" : "text-[var(--text-muted)]"
                    }`}
                  >
                    {FACE_LABEL[f]}
                  </button>
                ))}
              </span>
            )}
          </div>
          <PreviewBody blocks={parsed.blocks} face={face} values={values} baseUrl={baseUrl} terms={terms} />
        </div>
      )}
    </div>
  );
}

function PreviewBody({
  blocks,
  face,
  values,
  baseUrl,
  terms,
}: {
  blocks: ReturnType<typeof parseContent>["blocks"];
  face: PreviewFace;
  values: Record<string, string>;
  baseUrl?: string;
  terms?: Record<string, string>;
}) {
  const opts = { values, terms: terms ?? defaultTerms() };
  if (blocks.length === 0) {
    return <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">Nothing written yet.</p>;
  }
  if (face === "text") {
    return (
      <p className="whitespace-pre-wrap text-[length:var(--text-body)] text-[var(--text)]">
        {renderBlocksText(blocks, { ...opts, baseUrl })}
      </p>
    );
  }
  return <ContentView blocks={blocks} {...opts} />;
}

// What this field accepts, made from its profile, so it never lists something
// the field would refuse.
function CheatSheet({ profile, spec }: { profile: Profile; spec: FieldSpec }) {
  const rows: [string, string][] = [
    ["A blank line", "starts a new paragraph"],
    ["**bold**, _italic_", "emphasis"],
  ];
  if (profile.links) rows.push(["[words](https://…)", "a link"]);
  if (profile.buttons) rows.push(["[button: Words](https://…)", "a button, on a line of its own"]);
  if (profile.headings.includes(2)) rows.push(["## Heading", "a heading"]);
  if (profile.headings.includes(3)) rows.push(["### Smaller heading", "a smaller heading"]);
  if (profile.lists) rows.push(["- item, or 1. item", "a list"]);
  if (profile.note) rows.push(["> note", "a quieter line, such as “if this wasn’t you, ignore it”"]);
  if (spec.placeholders.length > 0) rows.push(["{name}", "filled in for each person; the buttons above list them"]);
  rows.push([`{term.${[...TERMS.keys()][0]}}`, "one of the community’s own words"]);
  if (profile.sections && (spec.sections?.length ?? 0) > 0) {
    rows.push([`{#section ${spec.sections![0]}} … {/section}`, "a part that is only sent when it applies"]);
  }
  rows.push(["\\{", "a brace, when you mean one"]);

  return (
    <details className="relative">
      <summary className="cursor-pointer underline underline-offset-2">Formatting</summary>
      <table className="mt-1 text-[length:var(--text-meta)]">
        <tbody>
          {rows.map(([syntax, meaning]) => (
            <tr key={syntax}>
              <td className="py-0.5 pr-3 align-top font-mono whitespace-nowrap text-[var(--text)]">{syntax}</td>
              <td className="py-0.5 align-top">{meaning}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
