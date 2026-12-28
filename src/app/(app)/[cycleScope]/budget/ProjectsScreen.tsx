import Link from "next/link";
import { recordDutyLook } from "@/lib/attention";
import { BUTTON_PRIMARY } from "@/components/ui/kit";
import EmptyState from "@/components/ui/EmptyState";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import Section from "@/components/ui/Section";
import { BudgetNotice, budgetBack, budgetGate, type BudgetSearchParams } from "./chrome";
import { loadBudget, type LoadedBudget } from "./load";
import ProposalCard from "./ProposalCard";

export const dynamic = "force-dynamic";

function cards(b: LoadedBudget, views: LoadedBudget["proposalViews"]) {
  return (
    <div className="flex flex-col gap-2">
      {views.map((v) => (
        <ProposalCard
          key={v.proposal.id}
          view={v}
          proposerName={b.memberNameById.get(v.proposal.submittedBy) ?? "—"}
          fromEarlierRound={b.isCommunityBudget && v.proposal.budgetCycleId !== null}
          spent={v.proposal.status === "approved" || v.proposal.status === "closed" ? (b.spentByProposal.get(v.proposal.id) ?? 0) : undefined}
          fundAvailable={b.isCommunityBudget ? b.money?.available : undefined}
          cycleScope={b.cycleScope}
          branches={b.branches}
          attendeeCount={b.attendeeCount}
          viewerId={b.viewing.id}
          isHolder={b.isHolder}
          takingPart={b.takingPart}
          inEvent={!b.isCommunityBudget}
        />
      ))}
    </div>
  );
}

// An event's projects, or the community budget's proposals: what's waiting
// for a decision, what's approved, and what's done with (was the overview's
// Projects tab).
export default async function ProjectsScreen({ cycleScope, searchParams }: { cycleScope: string; searchParams: BudgetSearchParams }) {
  const b = await loadBudget(cycleScope);
  const title = cycleScope === "fund" ? "Proposals" : "Projects";
  const gate = budgetGate(b, title);
  if (gate || b.kind !== "ok") return gate;
  if (b.isHolder) await recordDutyLook(b.visitor, "budget_proposals", b.cycleId);
  const word = b.isCommunityBudget ? "proposals" : "projects";

  return (
    <Page
      width="content"
      header={
        <PageHeader
          title={b.isCommunityBudget ? "Proposals" : "Projects"}
          back={budgetBack(b)}
          description={
            b.isCommunityBudget
              ? "Anyone can propose spending from the community's budget; others say they'd like it, and the budget's owner approves or declines it."
              : `Anyone can propose a project for ${b.budgetName}; others say they'd like it, and the budget's owner approves or declines it.`
          }
          actions={
            b.canPropose && (
              <Link href={`${b.backHref}/projects/new`} className={BUTTON_PRIMARY}>
                {b.isCommunityBudget ? "Propose spending" : "Propose a project"}
              </Link>
            )
          }
        />
      }
    >
      <BudgetNotice searchParams={searchParams} />

      <Section
        title={`Waiting for a decision (${b.open.length})`}
        description={
          b.currentCycle?.proposalDeadline
            ? `Proposals close ${b.clock.deadline(b.currentCycle.proposalDeadline)}${b.deadlinePassed ? " — closed to new ones" : ""}.`
            : b.isCommunityBudget
              ? undefined
              : "Proposals stay open until the owner finishes the budget."
        }
      >
        {b.open.length === 0 ? <EmptyState>Nothing is waiting.</EmptyState> : cards(b, b.open)}
      </Section>

      {b.approved.length > 0 && <Section title={`Approved (${b.approved.length})`}>{cards(b, b.approved)}</Section>}

      {b.settled.length > 0 && (
        <Section title={`Closed, declined and withdrawn (${b.settled.length})`}>
          <details>
            <summary className="cursor-pointer text-[length:var(--text-body)] text-[var(--accent-1)]">Show the {b.settled.length} older {word}</summary>
            <div className="mt-2">{cards(b, b.settled)}</div>
          </details>
        </Section>
      )}
    </Page>
  );
}
