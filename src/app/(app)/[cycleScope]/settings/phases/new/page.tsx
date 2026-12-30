import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { addPhaseAction } from "../../../participation/actions";
import { loadEventToConfigure } from "../../load";
import PhaseForm from "../PhaseForm";

export const dynamic = "force-dynamic";

export default async function NewPhasePage({ params }: { params: Promise<{ cycleScope: string }> }) {
  const { cycleScope } = await params;
  const { event, settingsHref } = await loadEventToConfigure(cycleScope);

  return (
    <Page
      width="form"
      header={
        <PageHeader
          title="Add a phase"
          description="Its dates are set outright, or placed against the event's own so that they move with it."
          back={{ href: settingsHref, label: event.name }}
        />
      }
    >
      <PhaseForm
        action={addPhaseAction}
        hidden={{ cycleId: event.id, cycleScope }}
        modules={[]}
        relativeAllowed={Boolean(event.startDate || event.endDate)}
        cancelHref={settingsHref}
        submitLabel="Add phase"
      />
    </Page>
  );
}
