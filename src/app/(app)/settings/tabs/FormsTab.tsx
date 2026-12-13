import type { form as formTable } from "@/db/schema";
import { BUTTON_SECONDARY, Tag } from "@/components/ui/kit";
import { SettingsSection } from "../ui";
import { archiveFormAction, createFormAction, unarchiveFormAction, updateFormAction } from "../actions";
import FormBuilder from "../FormBuilder";
import { toEditableFieldShape, type LinkableQuestion } from "@/lib/field-shape";
import type { FormField } from "@/lib/forms";

function toBuilderFields(fields: FormField[]) {
  return fields.map((field) => ({
    key: field.key,
    ...toEditableFieldShape({
      label: field.label,
      helpText: field.helpText,
      responseType: field.responseType,
      options: field.options,
      required: field.required,
      multiline: field.multiline,
      validation: field.validation,
      allowOther: field.allowOther,
      min: field.min,
      max: field.max,
      step: field.step,
      isNameField: field.isNameField,
      isEmailField: field.isEmailField,
      isLanguageField: field.isLanguageField,
      mapsToProfileQuestionId: field.mapsToProfileQuestionId,
    }),
  }));
}

export default function FormsTab({
  forms,
  profileQuestions,
}: {
  forms: (typeof formTable.$inferSelect)[];
  profileQuestions: LinkableQuestion[];
}) {
  return (
    <SettingsSection
      id="forms-list"
      title="Forms"
      description="Every set of questions in the app is a form. Public forms are for people who aren't members yet, like the application; members forms are for everyone signed in, like post-event feedback. A question can be linked to the profile, so an applicant's answer fills in their profile instead of being asked twice."
    >
      {forms.length === 0 && (
        <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
          No forms yet. The application needs one before any lane that asks for a form has anything
          to ask with.
        </p>
      )}

      {forms.map((f) => (
        <div
          key={f.id}
          className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-4"
          style={f.archivedAt ? { opacity: 0.6 } : undefined}
        >
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[length:var(--text-heading)] font-medium text-[var(--text)]">{f.title}</h3>
            <Tag tone={f.audience === "public" ? "accent2" : "neutral"}>
              {f.audience === "public" ? "public" : "members"}
            </Tag>
            {f.allowAnonymous && <Tag>name optional</Tag>}
            {f.archivedAt && <Tag tone="warning">archived</Tag>}
          </div>
          {f.description && (
            <p className="mt-1 max-w-[560px] text-[length:var(--text-meta)] text-[var(--text-muted)]">{f.description}</p>
          )}
          <p className="mt-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
            {(f.fields as FormField[]).map((field) => field.label).join(" · ") || "No fields yet"}
          </p>

          <details className="mt-3">
            <summary className="cursor-pointer text-[length:var(--text-body)] font-medium text-[var(--accent-1)]">
              Edit this form
            </summary>
            <div className="mt-3">
              <FormBuilder
                action={updateFormAction}
                formId={f.id}
                initialTitle={f.title}
                initialDescription={f.description ?? ""}
                initialAudience={f.audience}
                initialAllowAnonymous={f.allowAnonymous}
                initialFields={toBuilderFields(f.fields as FormField[])}
                profileQuestions={profileQuestions}
                submitLabel="Save form"
              />
            </div>
          </details>

          <form action={f.archivedAt ? unarchiveFormAction : archiveFormAction} className="mt-3">
            <input type="hidden" name="formId" value={f.id} />
            <button type="submit" className={BUTTON_SECONDARY}>
              {f.archivedAt ? "Unarchive" : "Archive"}
            </button>
          </form>
        </div>
      ))}

      {/* Not a SettingsCard: that wraps its children in a <form> of its own,
          and the builder is a form, so the two nested and the page showed
          two "Create form" buttons. Same disclosure look, one form. */}
      <details className="scroll-mt-6 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-4">
        <summary className="flex cursor-pointer flex-wrap items-center gap-x-2 gap-y-1">
          <h3 className="text-[length:var(--text-heading)] font-medium text-[var(--text)]">New form</h3>
          <span className="ml-auto text-[length:var(--text-meta)] text-[var(--accent-1)]">Create</span>
        </summary>
        <p className="mt-2 max-w-[560px] text-[length:var(--text-meta)] leading-relaxed text-[var(--text-muted)]">
          Say who fills it in, then add the questions. You can reorder, rewrite and archive afterwards without
          losing anything that has already been answered.
        </p>
        <div className="mt-3">
          <FormBuilder
            action={createFormAction}
            initialTitle=""
            initialDescription=""
            initialAudience="members"
            initialAllowAnonymous={false}
            initialFields={[]}
            profileQuestions={profileQuestions}
            submitLabel="Create form"
          />
        </div>
      </details>
    </SettingsSection>
  );
}
