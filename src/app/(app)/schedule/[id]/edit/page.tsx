import { notFound, redirect } from "next/navigation";
import { listCycles } from "@/lib/cycles";
import { NotFoundError } from "@/lib/errors";
import { getEventProposal, type EventSlot } from "@/lib/event-scheduling";
import { loginUrl } from "@/lib/login-destination";
import { isModuleEnabled } from "@/lib/modules";
import { getCommunity } from "@/lib/settings";
import { getViewingContext } from "@/lib/view-as";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { updateEventProposalAction } from "../../actions";
import { loadPaintGrid } from "../../paint-grid";
import ProposalForm from "../../ProposalForm";
import { isProposalEditable } from "../../status";

export const dynamic = "force-dynamic";

export default async function EditSessionPage({ params }: { params: Promise<{ id: string }> }) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());
  const { id } = await params;
  const community = await getCommunity(viewing);
  if (!isModuleEnabled(community, "event_scheduling") || !/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const proposal = await getEventProposal(viewing, id).catch((err) => {
    if (err instanceof NotFoundError) return null;
    throw err;
  });
  if (!proposal || proposal.submittedBy !== viewing.id) notFound();
  if (!isProposalEditable(proposal)) {
    redirect(`/schedule?error=${encodeURIComponent("That proposal has been decided, so it can't be edited any more.")}`);
  }
  // The proposal's own event, whichever one the viewer is looking at now.
  const cycle = (await listCycles(viewing)).find((c) => c.id === proposal.cycleId) ?? null;

  return (
    <Page
      width="form"
      header={<PageHeader title="Edit your proposal" back={{ href: "/schedule", label: "Programme" }} />}
    >
      <ProposalForm
        action={updateEventProposalAction}
        hidden={{ proposalId: proposal.id }}
        grid={await loadPaintGrid(cycle, community)}
        initial={{ ...proposal, windows: proposal.preferredSlots as EventSlot[] }}
        submitLabel="Save changes"
      />
    </Page>
  );
}
