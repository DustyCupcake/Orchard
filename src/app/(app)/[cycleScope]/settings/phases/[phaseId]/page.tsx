import { notFound } from "next/navigation";
import { HIGHLIGHTABLE_MODULES } from "@/lib/nav";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { updatePhaseAction } from "../../../participation/actions";
import { loadEventToConfigure } from "../../load";
import PhaseForm from "../PhaseForm";

export const dynamic = "force-dynamic";

export default async function EditPhasePage({ params }: { params: Promise<{ cycleScope: string; phaseId: string }> }) {
  const { cycleScope, phaseId } = await params;
  const { event, settingsHref } = await loadEventToConfigure(cycleScope);
  const phase = event.phases.find((p) => p.id === phaseId);
  if (!phase) notFound();

  return (
    <Page
      width="form"
      header={<PageHeader title={`Edit ${phase.name}`} back={{ href: settingsHref, label: event.name }} />}
    >
      <PhaseForm
        action={updatePhaseAction}
        hidden={{ phaseId: phase.id, cycleScope }}
        phase={{
          start: { type: phase.startDateType, date: phase.startDate },
          end: { type: phase.endDateType, date: phase.endDate },
          highlightModuleKey: phase.highlightModuleKey,
        }}
        modules={HIGHLIGHTABLE_MODULES.map((m) => ({ key: m.key, label: m.label }))}
        relativeAllowed={Boolean(event.startDate || event.endDate)}
        cancelHref={settingsHref}
        submitLabel="Save phase"
      />
    </Page>
  );
}
