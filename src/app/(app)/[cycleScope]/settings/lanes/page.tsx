import { laneRuleOf, listLanes, listOpenLanes } from "@/lib/recruitment/admission-lanes";
import { describeLaneConsequence } from "@/lib/recruitment/lane-rules";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { loadEventToConfigure } from "../load";
import LanesForm from "./LanesForm";

export const dynamic = "force-dynamic";

export default async function EventLanesPage({ params }: { params: Promise<{ cycleScope: string }> }) {
  const { cycleScope } = await params;
  const { viewing, event, settingsHref } = await loadEventToConfigure(cycleScope);
  const [lanes, open] = await Promise.all([
    listLanes(viewing.communityId).then((rows) => rows.map(laneRuleOf)),
    listOpenLanes(viewing.communityId, event.id).then((rows) => new Set(rows.map((l) => l.id))),
  ]);

  return (
    <Page
      width="form"
      header={
        <PageHeader
          title="How people can join"
          description="A lane is what somebody goes through to join. The community sets what each lane asks for."
          back={{ href: settingsHref, label: event.name }}
        />
      }
    >
      <LanesForm
        cycleId={event.id}
        cycleScope={cycleScope}
        ownLanes={event.ownAdmissionLanes}
        lanes={lanes.flatMap((l) =>
          l.id ? [{ id: l.id, name: l.name, consequence: describeLaneConsequence(l), open: open.has(l.id) }] : [],
        )}
        cancelHref={settingsHref}
      />
    </Page>
  );
}
