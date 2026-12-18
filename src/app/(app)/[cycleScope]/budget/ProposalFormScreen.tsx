import { notFound } from "next/navigation";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { Field, FormActions } from "@/components/ui/Form";
import { SubmitButton } from "@/components/ui/SubmitButton";
import SelectField from "@/components/ui/SelectField";
import { BUTTON_PRIMARY, INPUT, LABEL } from "@/components/ui/kit";
import { submitBudgetProposalAction } from "./actions";
import { BudgetNotice, budgetGate, type BudgetSearchParams } from "./chrome";
import LineItemsEditor from "./LineItemsEditor";
import { loadBudget } from "./load";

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
      <form action={submitBudgetProposalAction} className="flex flex-col gap-5">
        <input type="hidden" name="budgetCycleId" value={b.currentCycle?.id ?? ""} />
        <input type="hidden" name="cycleScope" value={cycleScope} />
        <Field id="proposal-title" label="Title">
          <input type="text" name="title" required className={INPUT} />
        </Field>
        <Field id="proposal-description" label="Description" optional>
          <textarea name="description" rows={3} className={INPUT} />
        </Field>
        <Field id="proposal-branch" label="Branch" optional hint="The default for the whole proposal — a line item below can pick a different one.">
          <SelectField name="branchId" defaultValue="" className={INPUT}>
            <option value="">No branch</option>
            {b.branches.map((br) => (
              <option key={br.id} value={br.id}>
                {br.name}
              </option>
            ))}
          </SelectField>
        </Field>
        <div className="flex flex-col gap-1">
          <span className={LABEL}>What would the money go on?</span>
          {fromKitchen && (
            <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
              These labels came from the kitchen shopping list. Kitchen records quantities, not prices, so each line starts at{" "}
              <span className="font-medium">1</span> — replace it with what you expect to pay.
            </p>
          )}
          <LineItemsEditor
            name="lineItemsJson"
            initialItems={fromKitchen ? b.kitchenLineItems : []}
            branches={b.branches}
            minItems={1}
            allowPerAttendee={!b.isCommunityBudget}
            attendeeCount={b.attendeeCount}
          />
        </div>
        <FormActions cancelHref={projects}>
          <SubmitButton className={BUTTON_PRIMARY} pendingLabel="Submitting…">
            Submit proposal
          </SubmitButton>
        </FormActions>
      </form>
    </Page>
  );
}
