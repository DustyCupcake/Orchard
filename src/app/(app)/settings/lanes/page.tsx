import { laneRuleOf, listEventLaneSets, listLanes } from "@/lib/recruitment/admission-lanes";
import { saveAdmissionLanesAction } from "../actions";
import AdmissionLaneEditor from "../AdmissionLaneEditor";
import ScreenForm from "@/components/ui/ScreenForm";
import { loadSettingsScreen, settingsHref, SettingsScreen } from "../screen";

export const dynamic = "force-dynamic";

// One screen for the whole list rather than one per lane: every kind of
// invitation has to belong to exactly one lane, so a change to one is often
// only valid together with a change to another, and they are saved as a set.
export default async function LanesPage() {
  const { viewing, authorized } = await loadSettingsScreen({ adminOnly: true });
  const [lanes, eventSets] = await Promise.all([listLanes(viewing.communityId), listEventLaneSets(viewing.communityId)]);
  return (
    <SettingsScreen
      title="Edit admission lanes"
      description="Who arrives each way, and what they go through. They are saved together, and anyone already in the process keeps the path they entered on."
      tab="recruitment"
      anchor="admission-lanes"
      width="content"
      authorized={authorized}
    >
      <ScreenForm
        action={saveAdmissionLanesAction}
        submitLabel="Save lanes"
        cancelHref={settingsHref("recruitment", "admission-lanes")}
      >
        <AdmissionLaneEditor
          initial={lanes.map(laneRuleOf)}
          eventSets={eventSets.map((e) => ({ id: e.id, label: e.name, laneIds: e.laneIds }))}
        />
      </ScreenForm>
    </SettingsScreen>
  );
}
