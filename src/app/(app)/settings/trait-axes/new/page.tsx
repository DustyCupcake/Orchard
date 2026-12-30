import { createTraitAxisAction } from "../../actions";
import SettingsForm from "../../SettingsForm";
import { loadSettingsScreen, settingsHref, SettingsScreen } from "../../screen";
import { TextField } from "../../ui";
import AxisFields from "../AxisFields";

export const dynamic = "force-dynamic";

export default async function NewTraitAxisPage() {
  const { authorized } = await loadSettingsScreen({ adminOnly: true });
  return (
    <SettingsScreen title="Add a trait axis" tab="profile-privacy" anchor="trait-axes" authorized={authorized}>
      <SettingsForm
        action={createTraitAxisAction}
        submitLabel="Add trait axis"
        cancelHref={settingsHref("profile-privacy", "trait-axes")}
      >
        <TextField
          label="Key"
          name="key"
          placeholder="e.g. autonomy"
          required
          hint="A short name answers are stored under. It can't be changed later."
        />
        <AxisFields />
      </SettingsForm>
    </SettingsScreen>
  );
}
