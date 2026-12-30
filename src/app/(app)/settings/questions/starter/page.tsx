import { redirect } from "next/navigation";
import { PERMISSION_MODULE_KEYS, PERMISSION_MODULE_LABELS } from "@/lib/permissions";
import { listProfileQuestions } from "@/lib/profile-questions";
import { listTiers } from "@/lib/settings";
import { seedDefaultProfileQuestionsAction } from "../../actions";
import ScreenForm from "@/components/ui/ScreenForm";
import StarterQuestionPicker from "../../StarterQuestionPicker";
import { loadSettingsScreen, settingsHref, SettingsScreen } from "../../screen";

export const dynamic = "force-dynamic";

// The starter set is reviewed rather than added with one button: every
// question kept by mistake would have to be archived by hand, and this is
// the one place an audience can be picked for several at once.
export default async function StarterQuestionsPage() {
  const { viewing, authorized } = await loadSettingsScreen({ adminOnly: true });
  const [questions, tiers] = await Promise.all([
    listProfileQuestions(viewing, { includeArchived: true }),
    listTiers(viewing),
  ]);
  const back = settingsHref("profile-privacy", "profile-questions");
  // A second run would double every question; the action refuses it too.
  if (questions.length > 0) redirect(back);
  return (
    <SettingsScreen
      title="Review the starter set"
      description="Untick anything you don't want, reword anything you'd phrase differently, and pick who may read each restricted answer. Everything you keep stays editable."
      tab="profile-privacy"
      anchor="profile-questions"
      width="content"
      authorized={authorized}
    >
      <ScreenForm action={seedDefaultProfileQuestionsAction} submitLabel="Add the selected questions" cancelHref={back}>
        <StarterQuestionPicker
          tiers={tiers.map((t) => ({ id: t.id, name: t.name }))}
          permissionModuleKeys={[...PERMISSION_MODULE_KEYS]}
          permissionModuleLabels={PERMISSION_MODULE_LABELS}
        />
      </ScreenForm>
    </SettingsScreen>
  );
}
