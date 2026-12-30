"use client";

import { startTransition, useActionState, useState } from "react";
import FieldPreview, { toPreviewShape } from "@/components/FieldPreview";
import SegmentedControl from "@/components/ui/SegmentedControl";
import { FormActions } from "@/components/ui/Form";
import { Banner, BUTTON_PRIMARY, BUTTON_SECONDARY, INPUT } from "@/components/ui/kit";
import FieldShapeEditor from "./FieldShapeEditor";
import type { ScreenFormState } from "@/components/ui/ScreenForm";
import LinkCombobox, { type LinkOption } from "./LinkCombobox";
import {
  PERSON_FIELDS,
  RESPONSE_TYPES,
  emptyFieldShape,
  type EditableFieldShape,
  type LinkableQuestion,
  type PersonTag,
} from "@/lib/field-shape";
import type { FormAudience } from "@/db/schema/form";

type BuilderField = EditableFieldShape & { key: string };

// A field's key is generated once, here, when it's added — and never
// touched again for the life of the field, even as its label/type/
// options are edited afterward. This is what lets "fully edit" an
// existing Form's fields (docs/plans/development-plan.md's Phase 58) stay
// safe: an existing FormResponse.values lookup is keyed on this same
// string, so silently regenerating it from the (now-different) label
// would orphan every past answer under the old key.
function generateFieldKey(): string {
  return `field_${Math.random().toString(36).slice(2, 10)}`;
}

function emptyField(): BuilderField {
  return { key: generateFieldKey(), ...emptyFieldShape(), helpText: "" };
}

const PERSON_TAGS = PERSON_FIELDS.map((p) => p.tag);

// What a field is linked to, as the combobox's one value: a person field
// ("person:isEmailField") or a profile question ("pq:<id>"). The stored
// field keeps the separate flags it always had, so admission and past
// responses read it exactly as before; this is only how the builder
// shows them.
function linkOf(f: EditableFieldShape): string | null {
  const tag = PERSON_TAGS.find((t) => f[t]);
  if (tag) return `person:${tag}`;
  if (f.mapsToProfileQuestionId) return `pq:${f.mapsToProfileQuestionId}`;
  return null;
}

function withoutLink(f: BuilderField): BuilderField {
  return {
    ...f,
    isNameField: undefined,
    isEmailField: undefined,
    isLanguageField: undefined,
    mapsToProfileQuestionId: undefined,
  };
}

const AUDIENCE_HINT: Record<FormAudience, string> = {
  members:
    "Filled in by signed-in members — post-event feedback, a survey. Each response is attached to the member who sent it, unless you let them leave their name off.",
  public:
    "Filled in by people who aren't members yet — an application. Link one question to Name and one to Email so an accepted applicant can become a member.",
};

export default function FormBuilder({
  action,
  formId,
  initialTitle,
  initialDescription,
  initialAudience,
  initialAllowAnonymous,
  initialFields,
  profileQuestions,
  submitLabel,
  cancelHref,
  readOnly,
}: {
  action: (prev: ScreenFormState, formData: FormData) => Promise<ScreenFormState>;
  formId?: string;
  initialTitle: string;
  initialDescription: string;
  initialAudience: FormAudience;
  initialAllowAnonymous: boolean;
  initialFields: BuilderField[];
  // Once-ever, non-sensitive ProfileQuestions this community has defined,
  // with their shapes — the profile half of the "link to the profile" box
  // (src/lib/forms.ts's resolveLinkedFields is the server's half).
  profileQuestions: LinkableQuestion[];
  submitLabel: string;
  cancelHref: string;
  /** Someone who can read this but not change it gets no buttons. */
  readOnly?: boolean;
}) {
  const [state, submit, pending] = useActionState(action, {});
  const [title, setTitle] = useState(initialTitle);
  const [description, setDescription] = useState(initialDescription);
  const [audience, setAudience] = useState<FormAudience>(initialAudience);
  const [allowAnonymous, setAllowAnonymous] = useState(initialAllowAnonymous);
  const [fields, setFields] = useState<BuilderField[]>(initialFields.length > 0 ? initialFields : [emptyField()]);

  const questionsById = new Map(profileQuestions.map((q) => [q.id, q]));
  const takenAt = new Map<string, number>();
  fields.forEach((f, i) => {
    const link = linkOf(f);
    if (link) takenAt.set(link, i);
  });

  // Each thing can be linked once per form. Already-linked entries stay in
  // the list, greyed and saying where, rather than silently moving the link
  // off another question.
  function optionsFor(index: number): LinkOption[] {
    const taken = (value: string) => {
      const at = takenAt.get(value);
      return at !== undefined && at !== index ? `already question ${at + 1}` : undefined;
    };
    return [
      // A members form knows who is answering, so it never asks for them.
      ...(audience === "public"
        ? PERSON_FIELDS.map((p) => ({
            value: `person:${p.tag}`,
            label: p.label,
            group: "Person",
            disabledReason: taken(`person:${p.tag}`),
          }))
        : []),
      ...profileQuestions.map((q) => ({
        value: `pq:${q.id}`,
        label: q.label,
        group: "Profile question",
        disabledReason: taken(`pq:${q.id}`),
      })),
    ];
  }

  function updateFieldAt(index: number, next: EditableFieldShape) {
    setFields((prev) => prev.map((f, i) => (i === index ? { ...next, key: f.key } : f)));
  }

  // Linking copies what the field is linked to: its answer shape always
  // (the server copies it again on save, which is the copy that counts),
  // and its wording and help text when the author hasn't written their
  // own yet — a form often asks the same thing in different words, so an
  // existing question text is kept. Unlinking keeps the copied shape, now
  // editable, so nothing on screen jumps.
  function linkFieldAt(index: number, value: string | null) {
    setFields((prev) =>
      prev.map((f, i) => {
        if (i !== index) return f;
        const bare = withoutLink(f);
        if (!value) return bare;
        const [kind, id] = value.split(":") as ["person" | "pq", string];
        const source = kind === "person" ? PERSON_FIELDS.find((p) => p.tag === id) : questionsById.get(id);
        if (!source) return bare;
        return {
          ...bare,
          ...source.shape,
          options: [...source.shape.options],
          label: f.label.trim() ? f.label : source.label,
          helpText: f.helpText?.trim() ? f.helpText : source.helpText,
          ...(kind === "person" ? { [id as PersonTag]: true } : { mapsToProfileQuestionId: id }),
        };
      }),
    );
  }

  function changeAudience(next: FormAudience) {
    setAudience(next);
    // A members form can't carry person fields; unlinking them keeps their
    // wording and shape, so nothing typed is lost.
    if (next === "members") {
      setFields((prev) => prev.map((f) => (PERSON_TAGS.some((t) => f[t]) ? withoutLink(f) : f)));
    }
  }

  function removeFieldAt(index: number) {
    setFields((prev) => prev.filter((_, i) => i !== index));
  }

  function moveField(index: number, direction: -1 | 1) {
    setFields((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  const missingPerson =
    audience === "public" ? (["isNameField", "isEmailField"] as const).filter((t) => !fields.some((f) => f[t])) : [];

  return (
    // Submitted by hand, as in ScreenForm, so a refusal keeps what was typed.
    <form
      className="flex flex-wrap items-start gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => submit(data));
      }}
    >
      {formId && <input type="hidden" name="formId" value={formId} />}
      <input type="hidden" name="fieldsJson" value={JSON.stringify(fields)} />
      <input type="hidden" name="audience" value={audience} />

      <div className="flex min-w-[20rem] flex-1 flex-col gap-4">
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 text-[length:var(--text-meta)] font-medium text-[var(--text-muted)]">
            Who fills this in?
          </legend>
          <SegmentedControl
            value={audience}
            onChange={changeAudience}
            options={[
              { value: "members", label: "Members" },
              { value: "public", label: "The public" },
            ]}
          />
          <p className="max-w-[560px] text-[length:var(--text-meta)] text-[var(--text-muted)]">{AUDIENCE_HINT[audience]}</p>
          {audience === "members" && (
            <label className="flex items-start gap-1.5 text-[length:var(--text-meta)] text-[var(--text)]">
              <input
                type="checkbox"
                name="allowAnonymous"
                checked={allowAnonymous}
                onChange={(e) => setAllowAnonymous(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                Members can choose to leave their name off
                <span className="block text-[var(--text-muted)]">
                  They get a tick-box when sending it; a response sent that way is stored with no member attached.
                </span>
              </span>
            </label>
          )}
        </fieldset>

        <div className="flex flex-col gap-1.5">
          <input
            type="text"
            name="title"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Form title"
            aria-label="Form title"
            className={`${INPUT} font-medium`}
          />
          <textarea
            name="description"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Description (optional) — shown above the questions"
            aria-label="Form description"
            className={INPUT}
          />
        </div>

        <div className="flex flex-col gap-2">
          {fields.map((f, i) => {
            const link = linkOf(f);
            const person = PERSON_FIELDS.find((p) => f[p.tag]);
            const linkedQuestion = f.mapsToProfileQuestionId ? questionsById.get(f.mapsToProfileQuestionId) : undefined;
            const note = person
              ? `becomes the new member's ${person.label.toLowerCase()}`
              : f.mapsToProfileQuestionId
                ? linkedQuestion
                  ? "as the profile asks it; the answer fills in the new member's profile"
                  : "kept from a profile question that was archived; unlink it to save"
                : undefined;
            return (
              <FieldShapeEditor
                key={f.key}
                value={f}
                onChange={(next) => updateFieldAt(i, next)}
                allowedResponseTypes={[...RESPONSE_TYPES]}
                linkSlot={<LinkCombobox options={optionsFor(i)} value={link} onChange={(v) => linkFieldAt(i, v)} />}
                linkedShapeNote={note}
                onRemove={fields.length > 1 ? () => removeFieldAt(i) : undefined}
                onMoveUp={i > 0 ? () => moveField(i, -1) : undefined}
                onMoveDown={i < fields.length - 1 ? () => moveField(i, 1) : undefined}
              />
            );
          })}
          <button
            type="button"
            onClick={() => setFields((prev) => [...prev, emptyField()])}
            className={`${BUTTON_SECONDARY} w-fit`}
          >
            + Add question
          </button>
        </div>

        {missingPerson.length > 0 && (
          <p className="max-w-[560px] rounded-[var(--radius-md)] border border-[var(--warning-border)] bg-[var(--warning-soft)] px-3 py-2 text-[length:var(--text-meta)] text-[var(--text)]">
            Link a question to {missingPerson.map((t) => (t === "isNameField" ? "Name" : "Email")).join(" and ")} before
            using this as an application form — without both, an accepted applicant can&rsquo;t become a member.
          </p>
        )}

        {state.error && (
          <div role="alert">
            <Banner tone="danger">{state.error}</Banner>
          </div>
        )}
        {!readOnly && (
          <FormActions cancelHref={cancelHref}>
            <button type="submit" disabled={pending} className={BUTTON_PRIMARY}>
              {pending ? "Saving…" : submitLabel}
            </button>
          </FormActions>
        )}
      </div>

      <div className="min-w-[18rem] flex-1 rounded-[var(--radius-md)] border border-dashed border-[var(--border)] p-4">
        <p className="mb-2 text-[length:var(--text-micro)] uppercase tracking-wide text-[var(--text-muted)]">
          Preview — not submittable
        </p>
        <h3 className="mb-1 text-[length:var(--text-heading)] font-medium text-[var(--text)]">{title || "(untitled form)"}</h3>
        {description && <p className="mb-3 text-[length:var(--text-body)] text-[var(--text-muted)]">{description}</p>}
        <div className="flex flex-col gap-3">
          {fields.map((f) => (
            <FieldPreview key={f.key} field={toPreviewShape(f)} disabled />
          ))}
          {audience === "members" && allowAnonymous && (
            <label className="flex items-center gap-1.5 text-[length:var(--text-body)] text-[var(--text)]">
              <input type="checkbox" disabled /> Send without my name
            </label>
          )}
        </div>
      </div>
    </form>
  );
}
