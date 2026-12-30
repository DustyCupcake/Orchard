import { notFound } from "next/navigation";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { submitBudgetProposalAction } from "./actions";
import { BudgetNotice, budgetGate, type BudgetSearchParams } from "./chrome";
import { loadBudget } from "./load";
import ProposalForm from "./ProposalForm";

export const dynamic = "force-dynamic";

// Propose a project (an event's budget) or spending (the community's own):
// was the overview's ?compose=proposal mode. ?from=kitchen prefills the line
// items' labels from the kitchen shopping list.
export default async function ProposalFormScreen({ cycleScope, searchParams }: { cycleScope: string; searchParams: BudgetSearchParams }) {
  const b = await loadBudget(cycleScope);
  const gate = budgetGate(b, "Propose a project", "form");
  if (gate || b.kind !== "ok") return gate;
  if (!b.canPropose) notFound();

  const title = b.isCommunityBudget ? "Propose spending" : "Propose a project";
  const fromKitchen = searchParams.from === "kitchen" && b.kitchenLineItems.length > 0;
  const projects = `${b.backHref}/projects`;

  return (
    <Page
      width="form"
      header={
        <PageHeader
          title={title}
          back={{ href: projects, label: b.isCommunityBudget ? "Proposals" : "Projects" }}
          description={
            <>
              You&rsquo;re proposing this as {b.viewing.name}, so you&rsquo;re the first person behind it.{" "}
              {b.currentCycle?.proposalDeadline
                ? `Proposals close ${b.clock.deadline(b.currentCycle.proposalDeadline)}.`
                : b.isCommunityBudget
                  ? ""
                  : "Proposals stay open until the owner finishes the budget."}
            </>
          }
        />
      }
    >
      <BudgetNotice searchParams={searchParams} />
      <ProposalForm
        action={submitBudgetProposalAction}
        hidden={{ budgetCycleId: b.currentCycle?.id ?? "", cycleScope }}
        items={fromKitchen ? b.kitchenLineItems : []}
        itemsNote={
          fromKitchen
            ? "These labels came from the kitchen shopping list. Kitchen records quantities, not prices, so each line starts at 1. Replace it with what you expect to pay."
            : undefined
        }
        branches={b.branches}
        allowPerAttendee={!b.isCommunityBudget}
        attendeeCount={b.attendeeCount}
        cancelHref={projects}
        submitLabel="Submit proposal"
      />
    </Page>
  );
}
