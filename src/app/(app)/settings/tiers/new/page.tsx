import { listCycleTypes } from "@/lib/settings";
import { createTierAction } from "../../actions";
import ScreenForm from "@/components/ui/ScreenForm";
import { loadSettingsScreen, settingsHref, SettingsScreen } from "../../screen";
import { SelectField, TextField } from "../../ui";

export const dynamic = "force-dynamic";

export default async function NewTierPage() {
  const { viewing, authorized } = await loadSettingsScreen({ adminOnly: true });
  const cycleTypes = await listCycleTypes(viewing);
  return (
    <SettingsScreen
      title="Add a tier"
      description="How it is counted can't be changed later."
      tab="permissions"
      anchor="tiers"
      authorized={authorized}
    >
      <ScreenForm action={createTierAction} submitLabel="Create tier" cancelHref={settingsHref("permissions", "tiers")}>
        <TextField label="Name" name="name" required />
        <SelectField
          label="How is it counted?"
          name="criterionType"
          defaultValue="manual"
          options={[
            { value: "manual", label: "Counted by hand" },
            { value: "cycle_type_count", label: "From a number of events of one type" },
          ]}
        />
        <SelectField
          label="Event type"
          name="cycleTypeId"
          options={[{ value: "", label: "— pick a type —" }, ...cycleTypes.map((c) => ({ value: c.id, label: c.name }))]}
          hint="Only when it is counted from events."
        />
        <TextField label="How many of them" name="minCount" type="number" hint="Only when it is counted from events." />
      </ScreenForm>
    </SettingsScreen>
  );
}
