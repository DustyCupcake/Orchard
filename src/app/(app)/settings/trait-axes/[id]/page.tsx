import { notFound } from "next/navigation";
import { listTraitAxes } from "@/lib/trait-axes";
import Section from "@/components/ui/Section";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { BUTTON_SECONDARY } from "@/components/ui/kit";
import { archiveTraitAxisAction, unarchiveTraitAxisAction, updateTraitAxisAction } from "../../actions";
import ScreenForm from "@/components/ui/ScreenForm";
import { loadSettingsScreen, settingsHref, SettingsScreen } from "../../screen";
import { TextField } from "../../ui";
import AxisFields from "../AxisFields";

export const dynamic = "force-dynamic";

export default async function EditTraitAxisPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { viewing, authorized } = await loadSettingsScreen();
  const axis = (await listTraitAxes(viewing, { includeArchived: true })).find((a) => a.id === id);
  if (!axis) notFound();
  return (
    <SettingsScreen
      title={`${axis.highLabel} ↔ ${axis.lowLabel}`}
      description={
        <>
          {axis.archivedAt && "Archived. "}Answers are stored under the key <code>{axis.key}</code>, which can&rsquo;t change.
        </>
      }
      tab="profile-privacy"
      anchor="trait-axes"
      authorized={authorized}
    >
      <ScreenForm
        action={updateTraitAxisAction}
        submitLabel="Save axis"
        cancelHref={settingsHref("profile-privacy", "trait-axes")}
        readOnly={!authorized}
      >
        <input type="hidden" name="axisId" value={axis.id} />
        <AxisFields axis={axis} />
        <TextField label="Order" name="sortOrder" type="number" defaultValue={axis.sortOrder} hint="Lower numbers come first." />
      </ScreenForm>
      {authorized && (
        <Section
          title={axis.archivedAt ? "Bring it back" : "Archive"}
          description={axis.archivedAt ? undefined : "It stops being asked. You can bring it back."}
        >
          <form action={axis.archivedAt ? unarchiveTraitAxisAction : archiveTraitAxisAction}>
            <input type="hidden" name="axisId" value={axis.id} />
            <SubmitButton className={BUTTON_SECONDARY}>{axis.archivedAt ? "Unarchive" : "Archive"}</SubmitButton>
          </form>
        </Section>
      )}
    </SettingsScreen>
  );
}
