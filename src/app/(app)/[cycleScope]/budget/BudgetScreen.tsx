import { eq } from "drizzle-orm";
import { getViewerClock } from "@/lib/view-clock";
import Link from "next/link";
import { redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { db } from "@/db";
import { member } from "@/db/schema";
import { getViewingContext } from "@/lib/view-as";
import { getCommunity, listBranches } from "@/lib/settings";
import { isModuleEnabled } from "@/lib/modules";
import { getMenuPlanOverview, isKitchenOwner, purchaseList, resolveActiveMenuPlan } from "@/lib/kitchen";
import {
  ensureEventBudget,
  getAllocationOutlook,
  getBudgetMoney,
  getBudgetTodo,
  getCommunityLoans,
  getSharedBalances,
  getOwed,
  getBudgetSections,
  getContributionSummary,
  getSettlementState,
  isBudgetOwner,
  listBudgetEntries,
  listBudgetLineChoices,
  listBudgetProposalViews,
  listLinkableTasks,
  publishedAskOf,
} from "@/lib/budget";
import type { BudgetLineItem } from "@/lib/budget";
import { resolveSingleCycleScope } from "@/lib/cycles";
import { Banner, BUTTON_GHOST, BUTTON_PRIMARY, BUTTON_SECONDARY, CARD, INPUT, LABEL, Tag } from "@/components/ui/kit";
import PageHeader from "@/components/ui/PageHeader";
import { SubmitButton } from "@/components/ui/SubmitButton";
import SelectField from "@/components/ui/SelectField";
import Tabs from "@/components/ui/Tabs";
import { submitBudgetProposalAction } from "./actions";
import { formatAmount } from "./format";
import { AskCard, SectionsCard, TodoStrip } from "./PlanOverview";
import { ContributionsCard, EntryForm, EntryList, FundingCard, LoansCard, MoneyCard, OwedCard, SettlementCard } from "./LedgerSection";
import SharingCard, { ModeCard } from "./SharingCard";
import LineItemsEditor from "./LineItemsEditor";
import { budgetPath, COMMUNITY_BUDGET_SCOPE } from "./paths";
import ProposalCard from "./ProposalCard";

export const dynamic = "force-dynamic";

const BUDGET_TABS = [
  { key: "overview", label: "Overview" },
  { key: "proposals", label: "Proposals" },
  { key: "money", label: "Money" },
] as const;
type BudgetTab = (typeof BUDGET_TABS)[number]["key"];

function SectionHeading({ children }: { children: React.ReactNode }) {
  return <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">{children}</h2>;
}

function SubHeading({ children }: { children: React.ReactNode }) {
  return <h3 className="mt-6 text-[length:var(--text-heading)] font-medium text-[var(--text)]">{children}</h3>;
}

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
  // Opens a form in place of the page body — the header's primary action, the
  // same `?compose=` technique /schedule and /calendar use. "proposal" is
  // anyone's; "entry" is an expense (a member's) or an entry (the holder's).
  compose?: string;
  // Set by the kitchen bridge: prefill a proposal's line-item labels from the
  // shopping list. Amounts are still entered by a human — there are no prices
  // anywhere in Kitchen.
  from?: string;
  tab?: string;
};

// Which tab each notice belongs to; the rest (a budget update, a settling
// request) read fine on Overview.
const NOTICE_TABS: [keyof BudgetSearchParams, BudgetTab][] = [
  ["submitted", "proposals"],
  ["updated", "proposals"],
  ["withdrawn", "proposals"],
  ["approved", "proposals"],
  ["declined", "proposals"],
  ["proposalClosed", "proposals"],
  ["recorded", "money"],
  ["entryConfirmed", "money"],
  ["entryRejected", "money"],
  ["entryReversed", "money"],
  ["paidBack", "money"],
  ["flagged", "money"],
  ["unflagged", "money"],
  ["entryEdited", "money"],
  ["imported", "money"],
  ["loanShareSet", "proposals"],
  ["loanRecorded", "money"],
  ["loanRepaid", "money"],
  ["modeSet", "overview"],
  ["sharersSet", "overview"],
  ["optOutSet", "overview"],
  ["paymentRecorded", "overview"],
  ["paymentConfirmed", "overview"],
  ["paymentRejected", "overview"],
  ["settled", "money"],
  ["settling", "money"],
  ["requested", "money"],
];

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

// See docs/spec.md's Budget and docs/plans/archive/budget-funds-plan.md: proposals are
// always open, in an event's budget and in the community's own; members back
// them, and the holder of the budget approves up to what the backers cover. An
// event's plan is its sections of lines plus what has been approved
// (docs/plans/budget-overhaul-plan.md).
//
// Moved under /[cycleScope]/ in Phase 65 — Budget is the one
// single-owner-per-cycle page that phase touches, so it needs a real "which
// cycle?" prompt when the aggregate scope is genuinely ambiguous. The
// community's own budget is the same screen at /budget/fund.
//
// `cycleScope` is the URL's scope segment — `active`, a real event id, or
// COMMUNITY_BUDGET_SCOPE for the community's own budget.
export default async function BudgetScreen({
  cycleScope,
  searchParams,
}: {
  cycleScope: string;
  searchParams: BudgetSearchParams;
}) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) {
    redirect(await loginUrl());
  }

  const clock = await getViewerClock();
  const { error, compose, from } = searchParams;

  const communityRow = await getCommunity(viewing);
  const moduleOn = isModuleEnabled(communityRow, "budget");

  // Resolve the URL's exact view scope. A concrete Cycle id is looked up
  // in the actor's Community by resolveSingleCycleScope; the aggregate
  // "active" segment resolves to its one candidate or falls back to the
  // community's own budget when there is no active Cycle; and the
  // community's own page names itself. The displayed Budget is always
  // selected by that exact scope.
  const isCommunityPage = cycleScope === COMMUNITY_BUDGET_SCOPE;
  const resolution =
    moduleOn && !isCommunityPage ? await resolveSingleCycleScope(viewing, cycleScope) : ({ kind: "none" } as const);

  if (moduleOn && resolution.kind === "ambiguous") {
    return (
      <main className="mx-auto max-w-[720px] px-6 py-10 md:px-12 md:py-14">
        <PageHeader title="Budget" description="Several events are running at once — pick the one whose budget you want to see." />
        <div className="flex flex-wrap gap-2">
          {resolution.candidates.map((c) => (
            <Link key={c.id} href={`/${c.id}/budget`} className={BUTTON_SECONDARY}>
              {c.name}
            </Link>
          ))}
          <Link href={budgetPath(COMMUNITY_BUDGET_SCOPE)} className={BUTTON_GHOST}>
            Community budget
          </Link>
        </div>
      </main>
    );
  }
  const resolvedCycleId = resolution.kind === "resolved" ? resolution.cycle.id : null;
  const isCommunityBudget = resolvedCycleId === null;
  const eventName = resolution.kind === "resolved" ? resolution.cycle.name : null;
  const backHref = budgetPath(cycleScope);

  // An event's budget is made with it. One that predates that, or whose
  // creation hiccuped, is made here on first visit (ensureEventBudget is
  // idempotent and safe under concurrent first visits). A closed event with
  // none is not backfilled: it never had one to keep. The community's own
  // budget has no row at all — it is just its proposals.
  const currentCycle = moduleOn && resolvedCycleId ? await ensureEventBudget(viewing, resolvedCycleId) : null;
  const hasBudget = moduleOn && (isCommunityBudget || currentCycle !== null);
  const finished = currentCycle?.status === "confirmed";
  const eventClosed = resolution.kind === "resolved" && Boolean(resolution.cycle.closedAt);
  const takingPart = hasBudget && !finished && !eventClosed;

  // The bridge to Kitchen is deliberately read-only and scoped to this event.
  // A shopping list is the holder's surface, so only that holder sees its
  // lines; everyone else just gets a link to the menu they can already read.
  const kitchen =
    moduleOn && !isCommunityBudget && resolvedCycleId && isModuleEnabled(communityRow, "kitchen")
      ? (async () => {
          const menu = await resolveActiveMenuPlan(viewing, resolvedCycleId);
          if (!menu) return null;
          const overview = await getMenuPlanOverview(viewing, menu.id);
          const meals = overview?.meals ?? [];
          const holder = await isKitchenOwner(viewing, resolvedCycleId);
          if (!holder) return { meals, holder, rows: [] as { mealLabel: string; name: string; amount: number | null; unit: string | null; unmeasured: boolean }[] };
          const rows = (
            await Promise.all(
              meals.map(async (meal) =>
                (await purchaseList(viewing, meal.id)).map((row) => ({ mealLabel: meal.label, ...row })),
              ),
            )
          ).flat();
          return { meals, holder, rows };
        })()
      : Promise.resolve(null);

  const [branches, proposalViews, plan, lineChoices, isHolder, allMembers, money, ledger, contributions, outlook, settlement, kitchenView, owed, todo, loans, shared] = await Promise.all([
    moduleOn ? listBranches(viewing) : Promise.resolve([]),
    hasBudget ? listBudgetProposalViews(viewing, resolvedCycleId) : Promise.resolve([]),
    currentCycle ? getBudgetSections(viewing, currentCycle.id) : Promise.resolve(null),
    currentCycle ? listBudgetLineChoices(viewing, currentCycle.id) : Promise.resolve([]),
    hasBudget ? isBudgetOwner(viewing, { cycleId: resolvedCycleId }) : Promise.resolve(false),
    hasBudget ? db.select().from(member).where(eq(member.communityId, viewing.communityId)) : Promise.resolve([]),
    hasBudget ? getBudgetMoney(viewing, currentCycle?.id ?? null) : Promise.resolve(null),
    hasBudget ? listBudgetEntries(viewing, currentCycle?.id ?? null) : Promise.resolve(null),
    hasBudget ? getContributionSummary(viewing, currentCycle?.id ?? null) : Promise.resolve(null),
    currentCycle ? getAllocationOutlook(viewing, currentCycle.id) : Promise.resolve(null),
    currentCycle ? getSettlementState(viewing, currentCycle.id) : Promise.resolve(null),
    kitchen,
    hasBudget ? getOwed(viewing, currentCycle?.id ?? null) : Promise.resolve([]),
    currentCycle ? getBudgetTodo(viewing, currentCycle.id) : Promise.resolve(null),
    currentCycle ? getCommunityLoans(viewing, currentCycle.cycleId) : Promise.resolve(null),
    currentCycle?.mode === "shared" ? getSharedBalances(viewing, currentCycle.id) : Promise.resolve(null),
  ]);
  const isShared = currentCycle?.mode === "shared";
  // Money is the grant's holder's and nobody else's: `isHolder` above says who
  // may decide proposals (an open Budget module makes that everyone), while
  // `ledgerHolder` says who actually holds the grant and so confirms, and sees,
  // everyone's entries.
  const ledgerHolder = ledger?.asHolder ?? false;
  const memberNameById = new Map(allMembers.map((m) => [m.id, m.name] as const));
  const attendeeCount = plan ? plan.people.coming : null;
  const linkableTasks = currentCycle && isHolder ? await listLinkableTasks(viewing, currentCycle.id) : [];
  const published = currentCycle
    ? publishedAskOf(currentCycle, currentCycle.publishedBy ? (memberNameById.get(currentCycle.publishedBy) ?? null) : null)
    : null;

  const open = proposalViews.filter((v) => v.proposal.status === "open");
  const approved = proposalViews.filter((v) => v.proposal.status === "approved");
  // Closed, declined and withdrawn proposals stay on the page, folded away. A
  // closed one was approved and still counts toward the plan: closing only
  // releases what was not spent.
  const settled = proposalViews.filter((v) => ["closed", "declined", "withdrawn"].includes(v.proposal.status));
  // Spending decided in favour. A funding request or overspend about an event
  // moved money rather than planning spending, so it is not part of "approved so
  // far" or the plan by branch.
  const decidedInFavour = proposalViews.filter(
    (v) => v.proposal.kind === "spending" && (v.proposal.status === "approved" || v.proposal.status === "closed"),
  );
  const approvedTotal = decidedInFavour.reduce((sum, v) => sum + (v.proposal.approvedAmount ?? 0), 0);

  // A set deadline stops new proposals after it, though members can still back
  // and the owner still decide what is there.
  const deadlinePassed = Boolean(currentCycle?.proposalDeadline && new Date() > new Date(currentCycle.proposalDeadline));
  const canPropose = takingPart && !deadlinePassed;
  // Any member can record an expense on an event's budget or a contribution to
  // either budget; everything else in the community's own budget is its holder's.
  // The form offers each person only what they may record.
  const canRecord = takingPart;
  const composing =
    compose === "proposal" && canPropose
      ? ("proposal" as const)
      : compose === "entry" && canRecord
        ? ("entry" as const)
        : null;
  const entryLabel = ledgerHolder ? "Record an entry" : isCommunityBudget ? "Record a contribution" : "Add an expense or payment";
  const approvedProposals = approved.map((v) => ({ id: v.proposal.id, title: v.proposal.title }));
  const proposalTitleById = new Map(approvedProposals.map((p) => [p.id, p.title] as const));
  const lineLabelById = new Map(lineChoices.map((l) => [l.id, `${l.sectionName} › ${l.label}`] as const));
  const hasOpeningBalance = (ledger?.entries ?? []).some((e) => e.entry.kind === "opening_balance");
  const spentByProposal = new Map((money?.proposals ?? []).map((p) => [p.proposalId, p.spent] as const));

  // Actions redirect to the bare page with a notice, so with no ?tab= the tab
  // is the one the notice is about — a confirmed entry shows on Money, a
  // decided proposal on Proposals — rather than always dropping on Overview.
  const noticeTab = NOTICE_TABS.find(([key]) => searchParams[key])?.[1];
  const activeTab: BudgetTab =
    BUDGET_TABS.find((t) => t.key === searchParams.tab)?.key ?? noticeTab ?? "overview";
  const pendingEntries = (ledger?.entries ?? []).filter((e) => e.entry.status === "pending").length;
  const pendingProposalsTotal = open.reduce((sum, v) => sum + (v.proposal.totalAmount ?? 0), 0);
  const statusTag = finished ? "Done" : eventClosed ? "Event closed" : "Open";
  const statusLine = finished
    ? "Done — the books are closed, so these figures are now a record and editing is locked."
    : eventClosed
      ? "This event is closed — proposals and entries are read-only. The holder can still correct the sections and lines, and settle the books."
      : deadlinePassed
        ? "The proposal deadline has passed: no new proposals, but the ones already in can still be decided."
        : null;
  // Shopping lines are quantities, never prices (Kitchen has no price data).
  // Prefill labels only; an amount of 1 (100 cents) is a placeholder the
  // proposer replaces.
  const kitchenLineItems: BudgetLineItem[] = kitchenView?.holder
    ? kitchenView.rows
        .filter((r) => r.amount !== null)
        .slice(0, 12)
        .map((r) => ({
          label: `${r.mealLabel}: ${r.name}${r.unit ? ` (${r.unit})` : ""}`,
          amount: 100,
        }))
    : [];

  // A section's manager also sees the spending in their sections (§5).
  const manages = (todo?.managedSectionIds.length ?? 0) > 0;
  const count = (n: string | undefined) => Number.parseInt(n ?? "", 10) || 0;
  const importNotice = searchParams.imported
    ? `Imported ${count(searchParams.imported)} ${count(searchParams.imported) === 1 ? "row" : "rows"}${
        count(searchParams.importWaiting) > 0 ? `; ${count(searchParams.importWaiting)} ${count(searchParams.importWaiting) === 1 ? "waits" : "wait"} for the budget's holder` : ""
      }.`
    : searchParams.importedLines
      ? `Imported ${count(searchParams.importedLines)} ${count(searchParams.importedLines) === 1 ? "line" : "lines"}${
          count(searchParams.importSections) > 0 ? `, in ${count(searchParams.importSections)} new ${count(searchParams.importSections) === 1 ? "section" : "sections"}` : ""
        }.`
      : null;

  const headerAction = composing ? undefined : (
    <>
      {moduleOn && (
        <Link href="/budget/contributions" className={BUTTON_GHOST}>
          My money
        </Link>
      )}
      {moduleOn && isCommunityBudget && (
        <Link href="/budget" className={BUTTON_GHOST}>
          Event budgets
        </Link>
      )}
      {moduleOn && !isCommunityBudget && (
        <Link href={budgetPath(COMMUNITY_BUDGET_SCOPE)} className={BUTTON_GHOST}>
          Community budget
        </Link>
      )}
      {currentCycle && isHolder && !finished && (
        <Link href={`${backHref}/edit`} className={BUTTON_SECONDARY}>
          Edit budget
        </Link>
      )}
      {canRecord && (
        <Link href={`${backHref}?compose=entry`} className={BUTTON_SECONDARY}>
          {entryLabel}
        </Link>
      )}
      {canPropose && (
        <Link href={`${backHref}?compose=proposal`} className={BUTTON_PRIMARY}>
          {isCommunityBudget ? "Propose spending" : "Propose a project"}
        </Link>
      )}
    </>
  );

  const headerDescription = !moduleOn
    ? undefined
    : composing === "entry"
      ? isCommunityBudget
        ? "Money that has actually come in or gone out of the community's own budget"
        : ledgerHolder
          ? `Money that has actually come in or gone out of ${currentCycle?.title}`
          : `An expense you paid for, or money you paid in, for ${currentCycle?.title}`
    : composing
      ? isCommunityBudget
        ? "Proposing spending from the community's own budget"
        : `Proposing a project for ${currentCycle?.title}`
      : isCommunityBudget
        ? "The community's own budget, outside any event. Anyone can propose spending, others say they'd like it, and the budget's owner approves or declines it."
        : eventName
          ? `${eventName}. Anyone can propose a project, others say they'd like it, and the budget's owner approves or declines it.`
          : undefined;

  const cardProps = {
    cycleScope,
    branches,
    attendeeCount,
    viewerId: viewing.id,
    isHolder,
    takingPart,
    inEvent: !isCommunityBudget,
  };
  const spentFor = (id: string) => spentByProposal.get(id) ?? 0;
  const renderCard = (v: (typeof proposalViews)[number]) => (
    <ProposalCard
      key={v.proposal.id}
      view={v}
      proposerName={memberNameById.get(v.proposal.submittedBy) ?? "—"}
      fromEarlierRound={isCommunityBudget && v.proposal.budgetCycleId !== null}
      spent={v.proposal.status === "approved" || v.proposal.status === "closed" ? spentFor(v.proposal.id) : undefined}
      fundAvailable={isCommunityBudget ? money?.available : undefined}
      {...cardProps}
    />
  );

  return (
    <main className="mx-auto max-w-[720px] px-6 py-10 md:px-12 md:py-14">
      <PageHeader
        title={composing === "entry" ? entryLabel : composing ? (isCommunityBudget ? "Propose spending" : "Propose a project") : isCommunityBudget ? "Community budget" : "Budget"}
        description={headerDescription}
        actions={headerAction}
      />

      {!moduleOn && (
        <p className="mt-4 text-[length:var(--text-body)] text-[var(--text-muted)]">
          Not turned on for this Community yet — a current Admins holder can enable it under
          Modules on the Settings screen.
        </p>
      )}

      {moduleOn && (
        <>
          {error && (
            <div className="mt-4">
              <Banner tone="danger">{error}</Banner>
            </div>
          )}
          {NOTICES.map(
            ([key, text]) =>
              searchParams[key] && (
                <div key={key} className="mt-4">
                  <Banner tone="success">{text}</Banner>
                </div>
              ),
          )}

          {importNotice && (
            <div className="mt-4">
              <Banner tone="success">{importNotice}</Banner>
            </div>
          )}

          {!hasBudget && (
            <p className="mt-6 text-[length:var(--text-body)] text-[var(--text-muted)]">
              This event has no budget — it was closed before it had one, so there is none to keep.
            </p>
          )}

          {composing === "entry" && (
            <section>
              <div className="flex items-center justify-end">
                <Link href={backHref} className={BUTTON_GHOST}>
                  Cancel
                </Link>
              </div>
              <EntryForm
                cycleScope={cycleScope}
                budgetCycleId={currentCycle?.id ?? null}
                isHolder={ledgerHolder}
                isCommunityBudget={isCommunityBudget}
                canEnterOpeningBalance={!hasOpeningBalance}
                approvedProposals={approvedProposals}
                lines={lineChoices}
                managedSectionIds={todo?.managedSectionIds ?? []}
                members={allMembers.map((m) => ({ id: m.id, name: m.name }))}
                today={new Date().toISOString().slice(0, 10)}
                backHref={backHref}
              />
            </section>
          )}

          {composing === "proposal" && (
            <section>
              <div className="flex items-center justify-between">
                <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
                  You&rsquo;re proposing this as {viewing.name}, so you&rsquo;re the first person behind it.{" "}
                  {currentCycle?.proposalDeadline
                    ? `Proposals close ${clock.deadline(currentCycle.proposalDeadline)}.`
                    : isCommunityBudget
                      ? ""
                      : "Proposals stay open until the owner finishes the budget."}
                </p>
                <Link href={backHref} className={BUTTON_GHOST}>
                  Cancel
                </Link>
              </div>
              <form action={submitBudgetProposalAction} className="mt-4 flex max-w-[640px] flex-col gap-3">
                <input type="hidden" name="budgetCycleId" value={currentCycle?.id ?? ""} />
                <input type="hidden" name="cycleScope" value={cycleScope} />
                <label className="flex flex-col gap-1">
                  <span className={LABEL}>Title</span>
                  <input type="text" name="title" required className={INPUT} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className={LABEL}>Description (optional)</span>
                  <textarea name="description" rows={3} className={INPUT} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className={LABEL}>Branch (optional)</span>
                  <SelectField name="branchId" defaultValue="" className={INPUT}>
                    <option value="">No branch</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </SelectField>
                  <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
                    The default for the whole proposal — a line item below can pick a different one.
                  </span>
                </label>
                <div className="flex flex-col gap-1">
                  <span className={LABEL}>What would the money go on?</span>
                  {from === "kitchen" && kitchenLineItems.length > 0 && (
                    <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
                      These labels came from the kitchen shopping list. Kitchen records quantities, not prices, so each
                      line starts at <span className="font-medium">1</span> — replace it with what you expect to pay.
                    </p>
                  )}
                  <LineItemsEditor
                    name="lineItemsJson"
                    initialItems={from === "kitchen" ? kitchenLineItems : []}
                    branches={branches}
                    minItems={1}
                    allowPerAttendee={!isCommunityBudget}
                    attendeeCount={attendeeCount}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <SubmitButton className={BUTTON_PRIMARY} pendingLabel="Submitting…">
                    Submit proposal
                  </SubmitButton>
                  <Link href={backHref} className={BUTTON_SECONDARY}>
                    Cancel
                  </Link>
                </div>
              </form>
            </section>
          )}

          {!composing && hasBudget && (
            <section className="mt-6">
              {currentCycle && (
                <>
                  <div className="flex items-center gap-2">
                    <SectionHeading>{currentCycle.title}</SectionHeading>
                    <Tag tone={finished ? "success" : eventClosed ? "warning" : "neutral"}>{statusTag}</Tag>
                  </div>
                  <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
                    {currentCycle.proposalDeadline
                      ? `Proposals close ${clock.deadline(currentCycle.proposalDeadline)}${deadlinePassed ? " — closed to new proposals" : ""}`
                      : "Proposals stay open until the owner finishes the budget"}
                    <br />
                    Budget authority is configured separately under Settings → Access &amp; permissions.
                  </p>
                </>
              )}

              <div className="mt-5">
                <Tabs
                  // An event's proposals are its projects (B6); the community budget's stay proposals.
                  tabs={isCommunityBudget ? BUDGET_TABS : BUDGET_TABS.map((t) => (t.key === "proposals" ? { ...t, label: "Projects" } : t))}
                  active={activeTab} hrefFor={(key) => `${backHref}?tab=${key}`} />
              </div>

              {activeTab === "overview" && (
                <>
                  {isCommunityBudget && money && (
                    <div className={`mt-5 ${CARD}`}>
                      <h3 className="text-[length:var(--text-heading)] font-medium text-[var(--text)]">Where things stand</h3>
                      <p className="mt-1 text-[length:var(--text-body)] text-[var(--text)]">
                        Balance <span className="font-semibold">{formatAmount(money.balance)}</span> — {formatAmount(money.committed)} set aside for approved spending, {formatAmount(money.available)} available.
                      </p>
                      <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
                        {open.length === 0
                          ? "No proposals are waiting for a decision."
                          : `${open.length} proposal${open.length === 1 ? "" : "s"} waiting for a decision, asking ${formatAmount(pendingProposalsTotal)} between them. `}
                        <Link href={`${backHref}?tab=proposals`} className="text-[var(--accent-1)] underline">
                          See proposals
                        </Link>
                      </p>
                      <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
                        {formatAmount(contributions?.paidIn ?? 0)} given so far.{" "}
                        <Link href={`${backHref}?tab=money`} className="text-[var(--accent-1)] underline">
                          See the money
                        </Link>
                      </p>
                    </div>
                  )}

                  {currentCycle && plan && contributions && (
                    <>
                      {statusLine && (
                        <p className="mt-5 text-[length:var(--text-body)] text-[var(--text-muted)]">{statusLine}</p>
                      )}
                      {todo && !finished && <TodoStrip todo={todo} budgetHref={backHref} />}
                      {ledgerHolder && !finished && ledger && ledger.entries.length === 0 && (
                        <ModeCard
                          mode={currentCycle.mode}
                          cycleScope={cycleScope}
                          budgetCycleId={currentCycle.id}
                          hasAsk={currentCycle.contributionPerMember !== null}
                        />
                      )}
                      {shared ? (
                        <SharingCard
                          shared={shared}
                          cycleScope={cycleScope}
                          viewerId={viewing.id}
                          members={allMembers.map((m) => ({ id: m.id, name: m.name })).sort((a, b) => a.name.localeCompare(b.name))}
                          canEdit={!currentCycle.settledAt}
                          today={new Date().toISOString().slice(0, 10)}
                        />
                      ) : (
                      <AskCard
                        plan={plan}
                        published={published}
                        publishedOn={published?.publishedAt ? clock.date(published.publishedAt) : null}
                        contributions={contributions}
                        cycleScope={cycleScope}
                        budgetCycleId={currentCycle.id}
                        canEdit={isHolder && !finished}
                      />
                      )}
                      <SectionsCard
                        plan={plan}
                        cycleScope={cycleScope}
                        budgetCycleId={currentCycle.id}
                        canEdit={isHolder && !finished}
                        branches={branches}
                        tasks={linkableTasks}
                      />
                      <p className="mt-3 text-[length:var(--text-body)] text-[var(--text-muted)]">
                        {open.length === 0
                          ? "No proposals are waiting for a decision. "
                          : `${open.length} proposal${open.length === 1 ? "" : "s"} waiting for a decision, asking ${formatAmount(pendingProposalsTotal)} between them. `}
                        <Link href={`${backHref}?tab=proposals`} className="text-[var(--accent-1)] underline">
                          See proposals
                        </Link>
                        {pendingEntries > 0 && (
                          <>
                            {" "}
                            · {pendingEntries} entr{pendingEntries === 1 ? "y is" : "ies are"} waiting for a decision.{" "}
                            <Link href={`${backHref}?tab=money`} className="text-[var(--accent-1)] underline">
                              See the money
                            </Link>
                          </>
                        )}
                      </p>
                    </>
                  )}

              {isCommunityBudget && decidedInFavour.length > 0 && (
                <p className="mt-4 text-[length:var(--text-body)] text-[var(--text)]">
                  Approved so far: <span className="font-semibold">{formatAmount(approvedTotal)}</span>
                </p>
              )}

              {kitchenView && (
                <div className={`mt-4 ${CARD}`}>
                  <h3 className="text-[length:var(--text-heading)] font-medium text-[var(--text)]">Food for this event</h3>
                  <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
                    {kitchenView.meals.length === 0
                      ? "No meals on the kitchen menu for this event yet."
                      : `${kitchenView.meals.length} meal${kitchenView.meals.length === 1 ? "" : "s"} on the kitchen menu.`}
                    {kitchenView.holder && kitchenView.rows.length > 0
                      ? ` ${kitchenView.rows.length} shopping lines: ${kitchenView.rows
                          .slice(0, 6)
                          .map((r) => r.name)
                          .join(", ")}${kitchenView.rows.length > 6 ? "…" : ""}.`
                      : kitchenView.holder
                        ? " No shopping lines yet — add ingredients to a meal first."
                        : " The shopping list is kept by the Kitchen holder."}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {canPropose && kitchenView.holder && kitchenView.rows.length > 0 && (
                      <Link href={`${backHref}?compose=proposal&from=kitchen`} className={BUTTON_SECONDARY}>
                        Propose these costs
                      </Link>
                    )}
                    <Link href="/kitchen?tab=shopping" className={BUTTON_GHOST}>
                      Open the kitchen
                    </Link>
                  </div>
                  <p className="mt-2 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                    Kitchen records quantities, not prices — the proposal form prefills labels only, and you put in the
                    amounts.
                  </p>
                </div>
              )}
                </>
              )}

              {activeTab === "proposals" && (
                <>
                  <SubHeading>Waiting for a decision ({open.length})</SubHeading>
              {open.length === 0 && (
                <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
                  Nothing is waiting.
                  {canPropose && (
                    <>
                      {" "}
                      <Link href={`${backHref}?compose=proposal`} className="text-[var(--accent-1)] underline">
                        Propose something
                      </Link>
                      .
                    </>
                  )}
                </p>
              )}
              <div className="mt-2 flex flex-col gap-2">{open.map(renderCard)}</div>

              {approved.length > 0 && (
                <>
                  <SubHeading>Approved ({approved.length})</SubHeading>
                  <div className="mt-2 flex flex-col gap-2">{approved.map(renderCard)}</div>
                </>
              )}

              {settled.length > 0 && (
                <details className="mt-6">
                  <summary className="cursor-pointer text-[length:var(--text-body)] text-[var(--accent-1)]">
                    Closed, declined and withdrawn ({settled.length})
                  </summary>
                  <div className="mt-2 flex flex-col gap-2">{settled.map(renderCard)}</div>
                </details>
              )}

                </>
              )}

              {activeTab === "money" && (
                <>
                  {contributions && !isShared && (
                    <ContributionsCard
                      summary={contributions}
                      isCommunityBudget={isCommunityBudget}
                      ledgerHolder={ledgerHolder}
                      canEditAsk={Boolean(currentCycle) && isHolder && !finished}
                      editHref={currentCycle && isHolder && !finished ? `${backHref}?tab=overview` : undefined}
                      canRecord={canRecord}
                      recordHref={`${backHref}?compose=entry`}
                    />
                  )}

                  {money && <MoneyCard money={money} isCommunityBudget={isCommunityBudget} />}

                  {!isShared && (
                  <OwedCard
                    owed={owed}
                    asHolder={ledgerHolder}
                    cycleScope={cycleScope}
                    budgetCycleId={currentCycle?.id ?? null}
                    canPayBack={!currentCycle?.settledAt}
                    isCommunityBudget={isCommunityBudget}
                  />
                  )}

                  {currentCycle && loans && money && !isShared && (
                    <LoansCard
                      loans={loans}
                      borrowedHere={money.borrowed}
                      isHolder={ledgerHolder && !finished && !eventClosed}
                      cycleScope={cycleScope}
                      budgetCycleId={currentCycle.id}
                      members={allMembers.map((m) => ({ id: m.id, name: m.name })).sort((a, b) => a.name.localeCompare(b.name))}
                      projects={proposalViews
                        .filter((v) => v.proposal.status === "approved" && v.proposal.kind === "spending" && v.proposal.loanBp > 0)
                        .map((v) => ({
                          id: v.proposal.id,
                          title: v.proposal.title,
                          toBorrow: Math.round(((v.proposal.approvedAmount ?? 0) * v.proposal.loanBp) / 10000),
                        }))}
                      payoffLines={(plan?.sections ?? []).flatMap((sec) => sec.lines.filter((l) => l.line.loanPayoff).map((l) => ({ id: l.line.id, label: `${sec.section.name}: ${l.line.label}` })))}
                      today={new Date().toISOString().slice(0, 10)}
                    />
                  )}

                  {currentCycle && outlook && (
                    <FundingCard outlook={outlook} isHolder={ledgerHolder && !finished} cycleScope={cycleScope} budgetCycleId={currentCycle.id} />
                  )}

                  {ledger && (ledgerHolder || ledger.entries.length > 0 || (!isCommunityBudget && takingPart)) && (
                    <>
                      <SubHeading>
                        {ledgerHolder
                          ? "Money in and out"
                          : shared?.canSee
                            ? "Everything spent and paid"
                            : manages
                            ? "Your payments and expenses, and your sections' spending"
                            : "Your payments and expenses"}
                      </SubHeading>
                      <EntryList
                        entries={ledger.entries}
                        asHolder={ledgerHolder}
                        cycleScope={cycleScope}
                        proposalTitleById={proposalTitleById}
                        lineLabelById={lineLabelById}
                        viewerId={viewing.id}
                      />
                    </>
                  )}

                  {currentCycle && !isCommunityBudget && (
                    <p className="mt-6 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                      Spreadsheets:{" "}
                      {takingPart && !finished && (
                        <>
                          <Link href={`${backHref}/import`} className="text-[var(--accent-1)] underline">
                            import rows from a sheet
                          </Link>
                          {" · "}
                        </>
                      )}
                      download{" "}
                      <a href={`/api/budget-cycles/${currentCycle.id}/export?what=ledger`} className="text-[var(--accent-1)] underline">
                        {ledgerHolder ? "the ledger" : manages ? "your rows and your sections'" : "your rows"}
                      </a>
                      {", "}
                      <a href={`/api/budget-cycles/${currentCycle.id}/export?what=lines`} className="text-[var(--accent-1)] underline">
                        the lines
                      </a>
                      {", "}
                      <a href={`/api/budget-cycles/${currentCycle.id}/export?what=owed`} className="text-[var(--accent-1)] underline">
                        {ledgerHolder ? "who is owed" : "what you're owed"}
                      </a>{" "}
                      (CSV).
                    </p>
                  )}

                  {currentCycle && settlement && (
                    <SettlementCard state={settlement} cycleScope={cycleScope} budgetCycleId={currentCycle.id} />
                  )}
                </>
              )}
            </section>
          )}
        </>
      )}
    </main>
  );
}
