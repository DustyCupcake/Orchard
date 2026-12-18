import Link from "next/link";
import type { ReactNode } from "react";
import ActionMenu from "@/components/ui/ActionMenu";
import FlashBanner from "@/components/ui/FlashBanner";
import Page, { type PageWidth } from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { BUTTON_GHOST, BUTTON_SECONDARY } from "@/components/ui/kit";
import type { loadBudget, LoadedBudget } from "./load";
import { budgetPath, COMMUNITY_BUDGET_SCOPE } from "./paths";

// Shared by every budget screen: what its URL may carry, the one message it
// shows, the screens for "not turned on" / "which event?", and the header's
// ⋯ menu (docs/ui-guidelines.md §3: one primary, then ⋯ for the rest).

export type BudgetSearchParams = {
  error?: string;
  submitted?: string;
  updated?: string;
  withdrawn?: string;
  approved?: string;
  declined?: string;
  cycleUpdated?: string;
  askPublished?: string;
  sectionsAdded?: string;
  sectionDeleted?: string;
  recorded?: string;
  entryConfirmed?: string;
  entryRejected?: string;
  entryReversed?: string;
  paidBack?: string;
  flagged?: string;
  unflagged?: string;
  entryEdited?: string;
  imported?: string;
  importWaiting?: string;
  importedLines?: string;
  importSections?: string;
  loanShareSet?: string;
  loanRecorded?: string;
  loanRepaid?: string;
  modeSet?: string;
  sharersSet?: string;
  optOutSet?: string;
  paymentRecorded?: string;
  paymentConfirmed?: string;
  paymentRejected?: string;
  proposalClosed?: string;
  requested?: string;
  settled?: string;
  settling?: string;
  // Form-screen prefill: the section or line an expense is for, the kind of
  // payment being recorded, and "kitchen" to start a proposal from the
  // shopping list.
  section?: string;
  line?: string;
  kind?: string;
  from?: string;
  // Old URLs: the tabs and ?compose= modes these screens replaced.
  tab?: string;
  compose?: string;
};

const NOTICES: [keyof BudgetSearchParams, string][] = [
  ["submitted", "Proposal submitted."],
  ["updated", "Proposal updated."],
  ["withdrawn", "Proposal withdrawn."],
  ["approved", "Proposal approved."],
  ["declined", "Proposal declined."],
  ["cycleUpdated", "Budget updated."],
  ["askPublished", "The ask is published — everyone sees it at the top of the budget."],
  ["sectionsAdded", "Sections added, one for each branch. Open one to add its lines."],
  ["sectionDeleted", "Section removed."],
  ["requested", "Request made — it's listed in the community's budget for people to back."],
  ["settled", "Settled — this budget's books are closed."],
  ["settling", "Settling has begun: this event overspent, so the community's budget has been asked to cover it. The books stay open until it decides."],
  ["recorded", "Entry saved."],
  ["entryConfirmed", "Entry confirmed — it counts now."],
  ["entryRejected", "Entry rejected."],
  ["entryReversed", "Entry reversed — an opposite entry cancels it, and the original stays visible."],
  ["paidBack", "Paid back — it's recorded, and what they're owed has gone down."],
  ["flagged", "Flagged. It still counts; clear the flag once it's sorted."],
  ["unflagged", "Flag cleared."],
  ["entryEdited", "Changed. What it said before is kept."],
  ["loanShareSet", "Loan share saved — only the rest of the project counts towards the ask."],
  ["loanRecorded", "Loan recorded."],
  ["loanRepaid", "Repayment recorded — what the community owes that lender has gone down."],
  ["modeSet", "Saved — that's how this event is paid for."],
  ["sharersSet", "Saved — the split follows who is sharing."],
  ["optOutSet", "Saved — the split has been worked out again."],
  ["paymentRecorded", "Payment recorded. If it was paid to someone else, it counts once they say it arrived."],
  ["paymentConfirmed", "Confirmed — the balances include it."],
  ["paymentRejected", "Marked as not arrived — it doesn't count."],
  ["proposalClosed", "Proposal closed — what was left of it is free again."],
];

/** The one message a budget screen shows: the error, else the notice the last action left. */
export function BudgetNotice({ searchParams }: { searchParams: BudgetSearchParams }) {
  if (searchParams.error) return <FlashBanner error={searchParams.error} />;
  const count = (n: string | undefined) => Number.parseInt(n ?? "", 10) || 0;
  const imported = searchParams.imported
    ? `Imported ${count(searchParams.imported)} ${count(searchParams.imported) === 1 ? "row" : "rows"}${
        count(searchParams.importWaiting) > 0
          ? `; ${count(searchParams.importWaiting)} ${count(searchParams.importWaiting) === 1 ? "waits" : "wait"} for the budget's holder`
          : ""
      }.`
    : searchParams.importedLines
      ? `Imported ${count(searchParams.importedLines)} ${count(searchParams.importedLines) === 1 ? "line" : "lines"}${
          count(searchParams.importSections) > 0
            ? `, in ${count(searchParams.importSections)} new ${count(searchParams.importSections) === 1 ? "section" : "sections"}`
            : ""
        }.`
      : null;
  const text = imported ?? NOTICES.find(([key]) => searchParams[key])?.[1];
  return text ? <FlashBanner notice="done">{text}</FlashBanner> : null;
}

/**
 * The screens for a budget that can't be shown: the module is off, the URL's
 * "active" scope matches several events, or the event has no budget. Returns
 * null when the budget loaded and the caller should render its screen.
 */
export function budgetGate(loaded: Awaited<ReturnType<typeof loadBudget>>, title: string, width: PageWidth = "content"): ReactNode | null {
  if (loaded.kind === "off") {
    return (
      <Page width={width} header={<PageHeader title={title} />}>
        <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
          Not turned on for this Community yet — a current Admins holder can enable it under Modules on the Settings screen.
        </p>
      </Page>
    );
  }
  if (loaded.kind === "ambiguous") {
    return (
      <Page width="content" header={<PageHeader title="Budget" description="Several events are running at once — pick the one whose budget you want to see." />}>
        <div className="flex flex-wrap gap-2">
          {loaded.candidates.map((c) => (
            <Link key={c.id} href={`/${c.id}/budget`} className={BUTTON_SECONDARY}>
              {c.name}
            </Link>
          ))}
          <Link href={budgetPath(COMMUNITY_BUDGET_SCOPE)} className={BUTTON_GHOST}>
            Community budget
          </Link>
        </div>
      </Page>
    );
  }
  if (!loaded.hasBudget) {
    return (
      <Page width={width} header={<PageHeader title={loaded.budgetName} back={{ href: "/budget", label: "Budget" }} />}>
        <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
          This event has no budget — it was closed before it had one, so there is none to keep.
        </p>
      </Page>
    );
  }
  return null;
}

/** Back from a budget sub-screen to its overview. */
export function budgetBack(b: LoadedBudget) {
  return { href: b.backHref, label: b.budgetName };
}

/** The overview's ⋯ menu: every budget-wide action that isn't the one primary. */
export function BudgetMenu({ b, primary }: { b: LoadedBudget; primary: "expense" | "contribution" | null }) {
  const items: ReactNode[] = [];
  const add = (href: string, label: string) =>
    items.push(
      <Link key={href} href={href}>
        {label}
      </Link>,
    );
  if (b.canPropose) add(`${b.backHref}/projects/new`, b.isCommunityBudget ? "Propose spending" : "Propose a project");
  if (b.canRecord && primary !== "contribution") add(`${b.backHref}/entries/new?kind=contribution`, b.ledgerHolder ? "Record a contribution" : "I've paid in");
  if (b.canRecord && b.ledgerHolder) add(`${b.backHref}/entries/new?kind=income`, "Record income");
  if (b.canRecord && b.ledgerHolder && b.isCommunityBudget && !b.hasOpeningBalance)
    add(`${b.backHref}/entries/new?kind=opening_balance`, "Record the opening balance");
  if (b.currentCycle && b.isHolder && !b.finished) add(`${b.backHref}/edit`, "Edit title and deadline");
  if (b.currentCycle && !b.isCommunityBudget && b.takingPart) add(`${b.backHref}/import`, "Import from a spreadsheet");
  add("/budget/contributions", "My money");
  if (b.isCommunityBudget) add("/budget", "Event budgets");
  else add(budgetPath(COMMUNITY_BUDGET_SCOPE), "Community budget");
  return <ActionMenu label="More budget actions">{items}</ActionMenu>;
}
