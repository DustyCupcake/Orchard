"use client";

import type { ReactNode } from "react";
import {
  ANSWER_TYPES,
  ANSWER_TYPE_LABELS,
  TEXT_VALIDATION_LABELS,
  TEXT_VALIDATIONS,
  answerTypeOf,
  describeShape,
  isChoiceType,
  shapeForAnswerType,
  toFieldShape,
  type AnswerType,
  type EditableFieldShape,
  type ResponseType,
  type TextValidation,
} from "@/lib/field-shape";

// The one reusable "edit a question" card — docs/plans/archive/development-plan.full-archive.md's
// Phase 58: "the exact same field shape" Form.fields and ProfileQuestion
// already share. Pure controlled component: value in, onChange out —
// FormBuilder.tsx (an N-row list) and ProfileQuestionEditor.tsx (a single
// row) each own how their own surrounding <form> serializes the result.
//
// The card reads top to bottom the way an author thinks about a question:
// what is asked, the line of clarification under it, whether it comes from
// the profile (FormBuilder passes that control in as `linkSlot`), and only
// then how it is answered. A linked question shows its answer shape as one
// line instead of the controls, because the shape is copied from what it
// is linked to and isn't the author's to change here
// (docs/plans/forms-builder-redesign-plan.md D2).
//
// The EditableFieldShape type and the helpers that build one live in
// src/lib/field-shape.ts rather than here, and that's not tidiness: this
// file is "use client", so anything exported from it becomes a client
// reference that a Server Component cannot *call*.
export type { EditableFieldShape };

const FIELD =
  "rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[length:var(--text-body)] text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-1)] focus:outline-none";
const SMALL_FIELD =
  "rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[length:var(--text-meta)] text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-1)] focus:outline-none";
const META = "text-[length:var(--text-meta)] text-[var(--text)]";
const ROW_BUTTON =
  "inline-flex h-7 min-w-7 items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border)] px-1.5 text-[var(--text-muted)] hover:bg-[var(--neutral-100)] hover:text-[var(--text)]";

export default function FieldShapeEditor({
  value,
  onChange,
  allowedResponseTypes,
  linkSlot,
  linkedShapeNote,
  onRemove,
  onMoveUp,
  onMoveDown,
}: {
  value: EditableFieldShape;
  onChange: (next: EditableFieldShape) => void;
  allowedResponseTypes: ResponseType[];
  /** Rendered under the help text: FormBuilder's "link to profile" box. */
  linkSlot?: ReactNode;
  /** Set when the question is linked: where its shape comes from. Hides
   *  the answer-type controls in favour of a one-line summary. */
  linkedShapeNote?: string;
  onRemove?: () => void;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
}) {
  const optionsError = isChoiceType(value.responseType) && value.options.filter((o) => o.trim()).length === 0;
  const answerTypes = ANSWER_TYPES.filter((t) => allowedResponseTypes.includes(shapeForAnswerType(t).responseType));
  const answerType = answerTypeOf(value);

  function setAnswerType(next: AnswerType) {
    // Re-derive every flag against the new type here rather than only on
    // save: switching to a single choice and seeing a format check still
    // set underneath would be the builder lying about what it just did.
    // toFieldShape is what zeroes them, so the editor and the saved row
    // agree by construction. A format check only means something on one
    // line, so long answer drops it too.
    const shape = toFieldShape({ ...value, ...shapeForAnswerType(next) });
    onChange({ ...value, ...shape, validation: next === "long_text" ? "none" : shape.validation });
  }

  return (
    <div className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[var(--border)] p-3">
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <input
            type="text"
            value={value.label}
            onChange={(e) => onChange({ ...value, label: e.target.value })}
            placeholder="Question"
            aria-label="Question"
            className={`${FIELD} w-full font-medium`}
          />
          <input
            type="text"
            value={value.helpText ?? ""}
            onChange={(e) => onChange({ ...value, helpText: e.target.value })}
            placeholder="Help text (optional) — a line shown under the question"
            aria-label="Help text"
            maxLength={500}
            className={`${SMALL_FIELD} w-full`}
          />
        </div>
        {(onMoveUp || onMoveDown || onRemove) && (
          <span className="flex shrink-0 gap-1">
            {onMoveUp && (
              <button type="button" onClick={onMoveUp} title="Move up" aria-label="Move up" className={ROW_BUTTON}>
                ↑
              </button>
            )}
            {onMoveDown && (
              <button type="button" onClick={onMoveDown} title="Move down" aria-label="Move down" className={ROW_BUTTON}>
                ↓
              </button>
            )}
            {onRemove && (
              <button
                type="button"
                onClick={onRemove}
                title="Remove question"
                aria-label="Remove question"
                className={`${ROW_BUTTON} hover:text-[var(--danger)]`}
              >
                ✕
              </button>
            )}
          </span>
        )}
      </div>

      {linkSlot}

      <div className="flex flex-wrap items-center gap-3">
        {linkedShapeNote ? (
          <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
            <span className="text-[var(--text)]">{describeShape(value)}</span> — {linkedShapeNote}
          </p>
        ) : (
          <select
            value={answerType}
            onChange={(e) => setAnswerType(e.target.value as AnswerType)}
            aria-label="Answer type"
            className={FIELD}
          >
            {answerTypes.map((t) => (
              <option key={t} value={t}>
                {ANSWER_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
        )}
        <label className={`flex items-center gap-1.5 ${META}`}>
          <input type="checkbox" checked={value.required} onChange={(e) => onChange({ ...value, required: e.target.checked })} />
          Required
        </label>
        {!linkedShapeNote && answerType === "short_text" && (
          <label className={`flex items-center gap-1.5 ${META}`}>
            Check the format
            <select
              value={value.validation}
              onChange={(e) => onChange({ ...value, validation: e.target.value as TextValidation })}
              className={SMALL_FIELD}
            >
              {TEXT_VALIDATIONS.map((v) => (
                <option key={v} value={v}>
                  {TEXT_VALIDATION_LABELS[v]}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {!linkedShapeNote && isChoiceType(value.responseType) && (
        <div className="flex flex-col gap-1.5 pl-1">
          {value.options.map((o, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <input
                type="text"
                value={o}
                onChange={(e) => {
                  const next = [...value.options];
                  next[i] = e.target.value;
                  onChange({ ...value, options: next });
                }}
                placeholder={`Option ${i + 1}`}
                className={`${FIELD} min-w-0 flex-1`}
              />
              <button
                type="button"
                onClick={() => onChange({ ...value, options: value.options.filter((_, j) => j !== i) })}
                title="Remove option"
                aria-label="Remove option"
                className={`${ROW_BUTTON} hover:text-[var(--danger)]`}
              >
                ✕
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => onChange({ ...value, options: [...value.options, ""] })}
            className="mt-0.5 w-fit text-[length:var(--text-meta)] font-medium text-[var(--accent-1)] hover:underline"
          >
            + Add option
          </button>
          {optionsError && !value.allowOther && (
            <p className="mt-0.5 text-[length:var(--text-meta)] text-[var(--danger)]">
              A {ANSWER_TYPE_LABELS[answerType].toLowerCase()} question needs at least one option.
            </p>
          )}
          {/* The escape hatch, and the reason this is worth having at
              all: a closed list is the only kind you can count, but a
              closed list with no way out either excludes people or
              forces them into a wrong answer. This keeps the vocabulary
              aggregatable while capturing the tail as text. */}
          <label className={`mt-1 flex items-center gap-1.5 ${META}`}>
            <input
              type="checkbox"
              checked={value.allowOther}
              onChange={(e) => onChange({ ...value, allowOther: e.target.checked })}
            />
            Let people write their own answer instead
          </label>
        </div>
      )}

      {!linkedShapeNote && value.responseType === "number" && (
        <div className="flex flex-wrap items-center gap-3 pl-1">
          {(
            [
              ["min", "At least"],
              ["max", "At most"],
              ["step", "In steps of"],
            ] as const
          ).map(([key, labelText]) => (
            <label key={key} className={`flex items-center gap-1.5 ${META}`}>
              {labelText}
              <input
                type="number"
                value={value[key] ?? ""}
                onChange={(e) => onChange({ ...value, [key]: e.target.value === "" ? null : Number(e.target.value) })}
                className={`${SMALL_FIELD} w-24`}
              />
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
