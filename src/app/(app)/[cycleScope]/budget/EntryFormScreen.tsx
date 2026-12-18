import Link from "next/link";
import { notFound } from "next/navigation";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { BudgetNotice, budgetBack, budgetGate, type BudgetSearchParams } from "./chrome";
import { EntryForm, type EntryKind } from "./LedgerSection";
import { loadBudget } from "./load";

export const dynamic = "force-dynamic";

const TITLES: Record<EntryKind, string> = {
  expense: "Add an expense",
  contribution: "Record a contribution",
  income: "Record income",
  opening_balance: "Record the opening balance",
};

// The form screens for money: /expenses/new (an expense, Expense.dc.html) and
// /entries/new?kind= (a contribution, income, or the community budget's
// opening balance). Who may record what is the same as it always was: any
// member an expense on an event's budget or a contribution to either budget,
// the holder anything, and the opening balance once. A kind the viewer may not
// record is not found rather than a form that would be refused.
//
// ?section= narrows an expense to one section's lines ("Add an expense here"
// on a section page); ?line= preselects a line.
export default async function EntryFormScreen({
  cycleScope,
  searchParams,
  expense,
}: {
  cycleScope: string;
  searchParams: BudgetSearchParams;
  expense: boolean;
}) {
  const b = await loadBudget(cycleScope);
  const gate = budgetGate(b, expense ? TITLES.expense : "Record a payment", "form");
  if (gate || b.kind !== "ok") return gate;

  const kind: EntryKind | null = expense
    ? "expense"
    : searchParams.kind === "contribution" || searchParams.kind === "income" || searchParams.kind === "opening_balance"
      ? searchParams.kind
      : null;
  const allowed =
    b.canRecord &&
    (kind === "expense"
      ? b.canAddExpense
      : kind === "contribution"
        ? true
        : kind === "income"
          ? b.ledgerHolder
          : kind === "opening_balance"
            ? b.ledgerHolder && b.isCommunityBudget && !b.hasOpeningBalance
            : false);
  if (!kind || !allowed) notFound();

  const section = searchParams.section ? b.lineChoices.find((l) => l.sectionId === searchParams.section) : undefined;
  const lines = section ? b.lineChoices.filter((l) => l.sectionId === section.sectionId) : b.lineChoices;
  const back = section
    ? { href: `${b.backHref}/sections/${section.sectionId}`, label: section.sectionName }
    : budgetBack(b);

  const description =
    kind === "expense"
      ? b.ledgerHolder
        ? `Money spent for ${b.budgetName}. Yours is confirmed at once.`
        : `Something you paid for, for ${b.budgetName}.${section ? ` In ${section.sectionName}.` : ""}`
      : kind === "contribution"
        ? b.ledgerHolder
          ? `Money a member paid in to ${b.budgetName}.`
          : `Money you paid in to ${b.budgetName}. The holder confirms it before it counts.`
        : kind === "income"
          ? `Money ${b.budgetName} received from outside its members.`
          : "What there was in the community's budget to start with. Recorded once.";

  return (
    <Page width="form" header={<PageHeader title={TITLES[kind]} back={back} description={description} />}>
      <BudgetNotice searchParams={searchParams} />
      <EntryForm
        kind={kind}
        cycleScope={cycleScope}
        budgetCycleId={b.currentCycle?.id ?? null}
        isHolder={b.ledgerHolder}
        isCommunityBudget={b.isCommunityBudget}
        approvedProposals={b.approvedProposals}
        lines={lines}
        managedSectionIds={b.managedSectionIds}
        members={b.members}
        today={new Date().toISOString().slice(0, 10)}
        defaultLineId={searchParams.line ?? ""}
        cancelHref={back.href}
      />
      {section && (
        <p className="mt-6 text-[length:var(--text-meta)] text-[var(--text-muted)]">
          Only {section.sectionName}&rsquo;s lines are listed.{" "}
          <Link href={`${b.backHref}/expenses/new`} className="text-[var(--accent-1)] underline">
            Pick from every section
          </Link>
          .
        </p>
      )}
    </Page>
  );
}
