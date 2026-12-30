import { notFound } from "next/navigation";
import { listForms, type FormField } from "@/lib/forms";
import { listProfileQuestions } from "@/lib/profile-questions";
import { toEditableFieldShape } from "@/lib/field-shape";
import Section from "@/components/ui/Section";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { BUTTON_SECONDARY } from "@/components/ui/kit";
import { archiveFormAction, unarchiveFormAction, updateFormAction } from "../../actions";
import FormBuilder from "../../FormBuilder";
import { linkableQuestions } from "../../linkable-questions";
import { loadSettingsScreen, settingsHref, SettingsScreen } from "../../screen";

export const dynamic = "force-dynamic";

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

export default async function EditFormPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { viewing, authorized } = await loadSettingsScreen();
  const [forms, questions] = await Promise.all([
    listForms(viewing, { includeArchived: true }),
    listProfileQuestions(viewing),
  ]);
  const form = forms.find((f) => f.id === id);
  if (!form) notFound();
  return (
    <SettingsScreen
      title={form.title}
      description={form.archivedAt ? "Archived. Its past answers are kept." : "Changing a question keeps the answers already given."}
      tab="forms"
      width="content"
      authorized={authorized}
    >
      <FormBuilder
        action={updateFormAction}
        formId={form.id}
        initialTitle={form.title}
        initialDescription={form.description ?? ""}
        initialAudience={form.audience}
        initialAllowAnonymous={form.allowAnonymous}
        initialFields={toBuilderFields(form.fields as FormField[])}
        profileQuestions={linkableQuestions(questions)}
        submitLabel="Save form"
        cancelHref={settingsHref("forms")}
        readOnly={!authorized}
      />
      {authorized && (
        <Section
          title={form.archivedAt ? "Bring it back" : "Archive"}
          description={form.archivedAt ? undefined : "It stops being offered. Its answers are kept, and you can bring it back."}
        >
          <form action={form.archivedAt ? unarchiveFormAction : archiveFormAction}>
            <input type="hidden" name="formId" value={form.id} />
            <SubmitButton className={BUTTON_SECONDARY}>{form.archivedAt ? "Unarchive" : "Archive"}</SubmitButton>
          </form>
        </Section>
      )}
    </SettingsScreen>
  );
}
