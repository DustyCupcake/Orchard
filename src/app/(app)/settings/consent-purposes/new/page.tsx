import { listProfileQuestions } from "@/lib/profile-questions";
import { createConsentPurposeAction } from "../../actions";
import ScreenForm from "@/components/ui/ScreenForm";
import { loadSettingsScreen, settingsHref, SettingsScreen } from "../../screen";
import { SelectField, TextAreaField, TextField, ToggleField } from "../../ui";

export const dynamic = "force-dynamic";

export default async function NewConsentPurposePage() {
  const { viewing, authorized } = await loadSettingsScreen({ adminOnly: true });
  const questions = await listProfileQuestions(viewing);
  return (
    <SettingsScreen
      title="Add a consent purpose"
      description="Something a member has to agree to before their answer is used."
      tab="profile-privacy"
      anchor="consent-purposes"
      authorized={authorized}
    >
      <ScreenForm
        action={createConsentPurposeAction}
        submitLabel="Add purpose"
        cancelHref={settingsHref("profile-privacy", "consent-purposes")}
      >
        <TextField label="Key" name="key" placeholder="e.g. kitchen_dietary" required hint="A short name agreements are stored under." />
        <TextField label="Label" name="label" required />
        <TextAreaField label="The notice a member reads" name="noticeText" rows={3} required />
        <SelectField
          label="Gates a profile question (optional)"
          name="gatesQuestionId"
          options={[{ value: "", label: "— none —" }, ...questions.map((q) => ({ value: q.id, label: q.label }))]}
          hint="Nobody can answer that question without agreeing."
        />
        <ToggleField
          label="Requires explicit consent"
          name="requiresExplicit"
          hint="Required when gating a question: a member can't be assumed to have agreed to it."
        />
      </ScreenForm>
    </SettingsScreen>
  );
}
