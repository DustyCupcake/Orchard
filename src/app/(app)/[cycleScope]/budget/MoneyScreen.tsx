import Link from "next/link";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import Section from "@/components/ui/Section";
import { BUTTON_PRIMARY } from "@/components/ui/kit";
import { BudgetNotice, budgetBack, budgetGate, type BudgetSearchParams } from "./chrome";
import { ContributionsCard, EntryList, FundingCard, LoansCard, MoneyCard, OwedCard, SettlementCard } from "./LedgerSection";
import { loadBudget } from "./load";

export const dynamic = "force-dynamic";

const LINK = "text-[var(--accent-1)] underline";

// The budget's money: totals, contributions, what's owed back, loans,
// funding, the ledger and settling up (was the overview's Money tab). The
// holder sees everything and decides entries here; anyone else sees their own
// entries and the totals.
export default async function MoneyScreen({ cycleScope, searchParams }: { cycleScope: string; searchParams: BudgetSearchParams }) {
  const b = await loadBudget(cycleScope);
  const gate = budgetGate(b, "Money", "wide");
  if (gate || b.kind !== "ok") return gate;
  const { currentCycle, money, ledger, contributions, plan } = b;
  const today = new Date().toISOString().slice(0, 10);
  const primary = b.canAddExpense
    ? { href: `${b.backHref}/expenses/new`, label: "Add an expense" }
    : b.canRecord
      ? { href: `${b.backHref}/entries/new?kind=contribution`, label: "Record a contribution" }
      : null;

  return (
    <Page
      width="wide"
      header={
        <PageHeader
          title="Money"
          back={budgetBack(b)}
          description={b.ledgerHolder ? `Everything that came in and went out of ${b.budgetName}.` : `The totals for ${b.budgetName}, and your own entries.`}
          actions={
            primary && (
              <Link href={primary.href} className={BUTTON_PRIMARY}>
                {primary.label}
              </Link>
            )
          }
        />
      }
    >
      <BudgetNotice searchParams={searchParams} />

      {/* The cards bring their own top margin; this keeps the first flush. */}
      <div className="[&>*:first-child]:mt-0">
        {money && <MoneyCard money={money} isCommunityBudget={b.isCommunityBudget} />}

        {contributions && !b.isShared && (
          <ContributionsCard
            summary={contributions}
            isCommunityBudget={b.isCommunityBudget}
            ledgerHolder={b.ledgerHolder}
            canEditAsk={Boolean(currentCycle) && b.isHolder && !b.finished}
            editHref={currentCycle && b.isHolder && !b.finished ? b.backHref : undefined}
            canRecord={b.canRecord}
            recordHref={`${b.backHref}/entries/new?kind=contribution`}
          />
        )}

        {!b.isShared && (
          <OwedCard
            owed={b.owed}
            asHolder={b.ledgerHolder}
            cycleScope={cycleScope}
            budgetCycleId={currentCycle?.id ?? null}
            canPayBack={!currentCycle?.settledAt}
            isCommunityBudget={b.isCommunityBudget}
          />
        )}

        {currentCycle && b.loans && money && !b.isShared && (
          <LoansCard
            loans={b.loans}
            borrowedHere={money.borrowed}
            isHolder={b.ledgerHolder && !b.finished && !b.eventClosed}
            cycleScope={cycleScope}
            budgetCycleId={currentCycle.id}
            members={b.members}
            projects={b.proposalViews
              .filter((v) => v.proposal.status === "approved" && v.proposal.kind === "spending" && v.proposal.loanBp > 0)
              .map((v) => ({
                id: v.proposal.id,
                title: v.proposal.title,
                toBorrow: Math.round(((v.proposal.approvedAmount ?? 0) * v.proposal.loanBp) / 10000),
              }))}
            payoffLines={(plan?.sections ?? []).flatMap((sec) =>
              sec.lines.filter((l) => l.line.loanPayoff).map((l) => ({ id: l.line.id, label: `${sec.section.name}: ${l.line.label}` })),
            )}
            today={today}
          />
        )}

        {currentCycle && b.outlook && (
          <FundingCard outlook={b.outlook} isHolder={b.ledgerHolder && !b.finished} cycleScope={cycleScope} budgetCycleId={currentCycle.id} />
        )}
      </div>

      {ledger && (b.ledgerHolder || ledger.entries.length > 0 || (!b.isCommunityBudget && b.takingPart)) && (
        <Section
          title={
            b.ledgerHolder
              ? "Money in and out"
              : b.shared?.canSee
                ? "Everything spent and paid"
                : b.manages
                  ? "Your payments and expenses, and your sections' spending"
                  : "Your payments and expenses"
          }
        >
          <EntryList
            entries={ledger.entries}
            asHolder={b.ledgerHolder}
            cycleScope={cycleScope}
            proposalTitleById={b.proposalTitleById}
            lineLabelById={b.lineLabelById}
            viewerId={b.viewing.id}
          />
        </Section>
      )}

      {currentCycle && !b.isCommunityBudget && (
        <p className="mt-6 text-[length:var(--text-meta)] text-[var(--text-muted)]">
          Spreadsheets:{" "}
          {b.takingPart && !b.finished && (
            <>
              <Link href={`${b.backHref}/import`} className={LINK}>
                import rows from a sheet
              </Link>
              {" · "}
            </>
          )}
          download{" "}
          <a href={`/api/budget-cycles/${currentCycle.id}/export?what=ledger`} className={LINK}>
            {b.ledgerHolder ? "the ledger" : b.manages ? "your rows and your sections'" : "your rows"}
          </a>
          {", "}
          <a href={`/api/budget-cycles/${currentCycle.id}/export?what=lines`} className={LINK}>
            the lines
          </a>
          {", "}
          <a href={`/api/budget-cycles/${currentCycle.id}/export?what=owed`} className={LINK}>
            {b.ledgerHolder ? "who is owed" : "what you're owed"}
          </a>{" "}
          (CSV).
        </p>
      )}

      {currentCycle && b.settlement && <SettlementCard state={b.settlement} cycleScope={cycleScope} budgetCycleId={currentCycle.id} />}
    </Page>
  );
}
