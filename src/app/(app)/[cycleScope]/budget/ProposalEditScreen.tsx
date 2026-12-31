import { notFound, redirect } from "next/navigation";
import type { BudgetLineItem } from "@/lib/budget";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { updateBudgetProposalAction } from "./actions";
import { budgetGate } from "./chrome";
import { loadBudget } from "./load";
import ProposalForm from "./ProposalForm";

// Changing your own proposal while it is still open. A request for funding is
// made from the event's budget and can only be withdrawn, so it has no edit.
export default async function ProposalEditScreen({ cycleScope, proposalId }: { cycleScope: string; proposalId: string }) {
  const b = await loadBudget(cycleScope);
  const gate = budgetGate(b, "Edit your proposal", "form");
  if (gate || b.kind !== "ok") return gate;

  const proposal = b.proposalViews.find((v) => v.proposal.id === proposalId)?.proposal;
  if (!proposal || proposal.submittedBy !== b.viewing.id || proposal.kind !== "spending") notFound();
  const projects = `${b.backHref}/projects`;
  if (proposal.status !== "open" || !b.takingPart) {
    redirect(`${projects}?error=${encodeURIComponent("That proposal can't be changed any more.")}`);
  }

  return (
    <Page
      width="form"
      header={
        <PageHeader title="Edit your proposal" back={{ href: projects, label: b.isCommunityBudget ? "Proposals" : "Projects" }} />
      }
    >
      <ProposalForm
        action={updateBudgetProposalAction}
        hidden={{ proposalId: proposal.id, cycleScope }}
        initial={proposal}
        items={proposal.lineItems as BudgetLineItem[]}
        branches={b.branches}
        allowPerAttendee={!b.isCommunityBudget}
        attendeeCount={b.attendeeCount}
        cancelHref={projects}
        submitLabel="Save changes"
      />
    </Page>
  );
}
