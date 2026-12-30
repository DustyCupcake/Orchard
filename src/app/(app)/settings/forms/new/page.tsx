import { listProfileQuestions } from "@/lib/profile-questions";
import { createFormAction } from "../../actions";
import FormBuilder from "../../FormBuilder";
import { linkableQuestions } from "../../linkable-questions";
import { loadSettingsScreen, settingsHref, SettingsScreen } from "../../screen";

export const dynamic = "force-dynamic";

export default async function NewFormPage() {
  const { viewing, authorized } = await loadSettingsScreen({ adminOnly: true });
  return (
    <SettingsScreen
      title="New form"
      description="Say who fills it in, then add the questions. You can change it later without losing answers."
      tab="forms"
      width="content"
      authorized={authorized}
    >
      <FormBuilder
        action={createFormAction}
        initialTitle=""
        initialDescription=""
        initialAudience="members"
        initialAllowAnonymous={false}
        initialFields={[]}
        profileQuestions={linkableQuestions(await listProfileQuestions(viewing))}
        submitLabel="Create form"
        cancelHref={settingsHref("forms")}
      />
    </SettingsScreen>
  );
}
