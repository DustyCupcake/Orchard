import { notFound } from "next/navigation";
import { listBranches } from "@/lib/settings";
import { updateBranchAction } from "../../actions";
import ScreenForm from "@/components/ui/ScreenForm";
import { loadSettingsScreen, settingsHref, SettingsScreen } from "../../screen";
import { SelectField, TextAreaField, TextField } from "../../ui";

export const dynamic = "force-dynamic";

const CALL_OPTIONS = [
  { value: "inherit", label: "Use the community's default" },
  { value: "on", label: "Always required here" },
  { value: "off", label: "Never required here" },
];
const callSetting = (value: boolean | null) => (value === null ? "inherit" : value ? "on" : "off");

export default async function EditBranchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { viewing, authorized } = await loadSettingsScreen();
  const branch = (await listBranches(viewing)).find((b) => b.id === id && b.status === "confirmed");
  if (!branch) notFound();
  return (
    <SettingsScreen title={branch.name} description="A branch of the community." tab="general" anchor="branches" authorized={authorized}>
      <ScreenForm
        action={updateBranchAction}
        submitLabel="Save branch"
        cancelHref={settingsHref("general", "branches")}
        readOnly={!authorized}
      >
        <input type="hidden" name="branchId" value={branch.id} />
        <TextField label="Name" name="name" defaultValue={branch.name} required />
        <TextAreaField label="What this branch is for" name="description" defaultValue={branch.description ?? ""} rows={3} />
        <SelectField
          label="Calls need an agenda"
          name="defaultCallHasAgenda"
          defaultValue={callSetting(branch.defaultCallHasAgenda)}
          options={CALL_OPTIONS}
        />
        <SelectField
          label="Calls need a summary"
          name="defaultCallNeedsSummary"
          defaultValue={callSetting(branch.defaultCallNeedsSummary)}
          options={CALL_OPTIONS}
        />
        <SelectField
          label="Summaries need reading"
          name="defaultCallRequireRead"
          defaultValue={callSetting(branch.defaultCallRequireRead)}
          options={CALL_OPTIONS}
        />
      </ScreenForm>
    </SettingsScreen>
  );
}
