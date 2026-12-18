import Link from "next/link";
import { redirect } from "next/navigation";
import { listMyContributions, listMyOwed } from "@/lib/budget";
import { BUTTON_GHOST, BUTTON_PRIMARY, BUTTON_SECONDARY, CARD, Tag } from "@/components/ui/kit";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { formatAmount } from "./format";
import { AskCard, SectionsCard, TodoStrip } from "./PlanOverview";
import SharingCard, { ModeCard } from "./SharingCard";
import { BudgetMenu, BudgetNotice, budgetGate, type BudgetSearchParams } from "./chrome";
import { loadBudget } from "./load";

export type { BudgetSearchParams } from "./chrome";

export const dynamic = "force-dynamic";

const H2 = "text-[length:var(--text-title)] font-semibold text-[var(--text)]";
const MUTED = "text-[length:var(--text-body)] text-[var(--text-muted)]";

// The tabs and ?compose= modes this overview used to have are screens now
// (docs/plans/ui-consistency-plan.md slice D). Old links and bookmarks go to
// the screen they meant, keeping their other parameters.
function legacyTarget(backHref: string, sp: BudgetSearchParams): string | null {
  const screen =
    sp.compose === "entry"
      ? "expenses/new"
      : sp.compose === "proposal"
        ? "projects/new"
        : sp.tab === "money"
          ? "money"
          : sp.tab === "proposals"
            ? "projects"
            : null;
  if (!screen) return null;
  const rest = new URLSearchParams(Object.entries(sp).filter(([k, v]) => k !== "tab" && k !== "compose" && typeof v === "string") as [string, string][]);
  const query = rest.toString();
  return `${backHref}/${screen}${query ? `?${query}` : ""}`;
}

// A summary card that links to the screen holding the detail.
function LinkCard({ title, href, linkLabel, children }: { title: string; href: string; linkLabel: string; children: React.ReactNode }) {
  return (
    <section className={`flex flex-col gap-2 ${CARD}`}>
      <h2 className={H2}>{title}</h2>
      <div className="flex flex-1 flex-col gap-1">{children}</div>
      <div>
        <Link href={href} className={BUTTON_SECONDARY}>
          {linkLabel}
        </Link>
      </div>
    </section>
  );
}

// The budget's overview: what the event is asking for and where it stands,
// the member's own money beside it, the sections, and links out to Money and
// Projects (Main.dc.html / Holder.dc.html in the budget prototypes). The page
// itself is shared with the community's own budget at /budget/fund — see
// ./paths.ts for why that one has a route of its own.
export default async function BudgetScreen({ cycleScope, searchParams }: { cycleScope: string; searchParams: BudgetSearchParams }) {
  const b = await loadBudget(cycleScope);
  const gate = budgetGate(b, "Budget");
  if (gate || b.kind !== "ok") return gate;

  const legacy = legacyTarget(b.backHref, searchParams);
  if (legacy) redirect(legacy);

  const { currentCycle, plan, contributions, clock, money } = b;
  const primary = b.canAddExpense ? ("expense" as const) : b.canRecord ? ("contribution" as const) : null;

  // The viewer's own money for this event, beside the ask (Main.dc.html's
  // "Your money"). Their own entries only, as on /budget/contributions.
  const yourMoney =
    currentCycle && !b.isShared
      ? await Promise.all([listMyContributions(b.viewing), listMyOwed(b.viewing)]).then(([paid, owed]) => ({
          paid: paid.find((g) => g.scopeCycleId === currentCycle.cycleId) ?? null,
          owed: owed.find((g) => g.scopeCycleId === currentCycle.cycleId) ?? null,
        }))
      : null;

  const statusLine = b.finished
    ? "Done — the books are closed, so these figures are now a record and editing is locked."
    : b.eventClosed
      ? "This event is closed — proposals and entries are read-only. The holder can still correct the sections and lines, and settle the books."
      : b.deadlinePassed
        ? "The proposal deadline has passed: no new proposals, but the ones already in can still be decided."
        : null;

  const context = b.isCommunityBudget ? (
    "The community's own budget, outside any event."
  ) : (
    <>
      {[
        b.isShared ? "Shared costs" : null,
        b.attendeeCount !== null ? `${b.attendeeCount} ${b.attendeeCount === 1 ? "person" : "people"} coming` : null,
        currentCycle?.proposalDeadline ? `proposals close ${clock.deadline(currentCycle.proposalDeadline)}` : null,
      ]
        .filter(Boolean)
        .join(" · ")}
      {(b.finished || b.eventClosed) && (
        <>
          {" "}
          <Tag tone={b.finished ? "success" : "warning"}>{b.finished ? "Done" : "Event closed"}</Tag>
        </>
      )}
    </>
  );

  const projectsWord = b.isCommunityBudget ? "proposal" : "project";

  return (
    <Page
      width="wide"
      header={
        <PageHeader
          title={b.budgetName}
          description={context}
          actions={
            <>
              {primary === "expense" && (
                <Link href={`${b.backHref}/expenses/new`} className={BUTTON_PRIMARY}>
                  Add an expense
                </Link>
              )}
              {primary === "contribution" && (
                <Link href={`${b.backHref}/entries/new?kind=contribution`} className={BUTTON_PRIMARY}>
                  Record a contribution
                </Link>
              )}
              <BudgetMenu b={b} primary={primary} />
            </>
          }
        />
      }
    >
      <BudgetNotice searchParams={searchParams} />
      {statusLine && <p className={`mb-6 ${MUTED}`}>{statusLine}</p>}

      <div className="flex flex-col gap-6">
        {b.todo && !b.finished && <TodoStrip todo={b.todo} budgetHref={b.backHref} />}

        {currentCycle && b.ledgerHolder && !b.finished && b.ledger && b.ledger.entries.length === 0 && (
          <ModeCard mode={currentCycle.mode} cycleScope={cycleScope} budgetCycleId={currentCycle.id} hasAsk={currentCycle.contributionPerMember !== null} />
        )}

        {currentCycle && plan && contributions && (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
            <div className="min-w-0">
              {b.shared ? (
                <SharingCard
                  shared={b.shared}
                  cycleScope={cycleScope}
                  viewerId={b.viewing.id}
                  members={b.members}
                  canEdit={!currentCycle.settledAt}
                  today={new Date().toISOString().slice(0, 10)}
                />
              ) : (
                <AskCard
                  plan={plan}
                  published={b.published}
                  publishedOn={b.published?.publishedAt ? clock.date(b.published.publishedAt) : null}
                  contributions={contributions}
                  cycleScope={cycleScope}
                  budgetCycleId={currentCycle.id}
                  canEdit={b.isHolder && !b.finished}
                />
              )}
            </div>
            {yourMoney && (
              <aside className={`flex flex-col gap-2 self-start ${CARD}`} aria-labelledby="your-money">
                <h2 id="your-money" className={H2}>
                  Your money
                </h2>
                {b.published && (
                  <p className={MUTED}>
                    The ask is <span className="font-semibold text-[var(--text)]">{formatAmount(b.published.amount)}</span> each.
                  </p>
                )}
                <p className="text-[length:var(--text-body)] text-[var(--text)]">
                  {yourMoney.paid && yourMoney.paid.paid > 0 ? (
                    <>
                      You&rsquo;ve paid in <span className="font-semibold">{formatAmount(yourMoney.paid.paid)}</span>
                    </>
                  ) : (
                    "Nothing paid in yet"
                  )}
                  {yourMoney.paid && yourMoney.paid.waiting > 0 && (
                    <span className="text-[var(--text-muted)]">, {formatAmount(yourMoney.paid.waiting)} waiting for the holder</span>
                  )}
                  .
                </p>
                {yourMoney.owed && yourMoney.owed.owed > 0 && (
                  <p className="text-[length:var(--text-body)] text-[var(--text)]">
                    You&rsquo;re owed <span className="font-semibold">{formatAmount(yourMoney.owed.owed)}</span> for things you paid for.
                  </p>
                )}
                <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">Only you and the budget&rsquo;s holder see what you gave.</p>
                <div className="mt-1 flex flex-wrap gap-2">
                  {b.canRecord && (
                    <Link href={`${b.backHref}/entries/new?kind=contribution`} className={BUTTON_SECONDARY}>
                      I&rsquo;ve paid in
                    </Link>
                  )}
                  <Link href="/budget/contributions" className={BUTTON_GHOST}>
                    My money
                  </Link>
                </div>
              </aside>
            )}
          </div>
        )}

        {currentCycle && plan && (
          <SectionsCard
            plan={plan}
            cycleScope={cycleScope}
            budgetCycleId={currentCycle.id}
            canEdit={b.isHolder && !b.finished}
            branches={b.branches}
          />
        )}

        <div className="grid gap-6 md:grid-cols-2">
          <LinkCard
            title={b.isCommunityBudget ? "Proposals" : "Projects"}
            href={`${b.backHref}/projects`}
            linkLabel={b.isCommunityBudget ? "See proposals" : "See projects"}
          >
            <p className={MUTED}>
              {b.open.length === 0
                ? `No ${projectsWord}s are waiting for a decision.`
                : `${b.open.length} ${projectsWord}${b.open.length === 1 ? "" : "s"} waiting for a decision, asking ${formatAmount(b.pendingProposalsTotal)} between them.`}
            </p>
            {b.decidedInFavour.length > 0 && (
              <p className={MUTED}>
                Approved so far: <span className="font-semibold text-[var(--text)]">{formatAmount(b.approvedTotal)}</span>
              </p>
            )}
          </LinkCard>
          <LinkCard title="Money" href={`${b.backHref}/money`} linkLabel={b.ledgerHolder ? "Open the ledger" : "See the money"}>
            {money && (
              <p className={MUTED}>
                {b.isCommunityBudget ? (
                  <>
                    Balance <span className="font-semibold text-[var(--text)]">{formatAmount(money.balance)}</span> — {formatAmount(money.committed)} set aside
                    for approved spending, {formatAmount(money.available)} available.
                  </>
                ) : (
                  <>
                    {formatAmount(money.income + money.contributed)} in, {formatAmount(money.spent)} spent, balance{" "}
                    <span className="font-semibold text-[var(--text)]">{formatAmount(money.balance)}</span>.
                  </>
                )}
              </p>
            )}
            {b.pendingEntries > 0 && (
              <p className={MUTED}>
                {b.pendingEntries} entr{b.pendingEntries === 1 ? "y is" : "ies are"} waiting for a decision.
              </p>
            )}
            {b.isCommunityBudget && contributions && <p className={MUTED}>{formatAmount(contributions.paidIn)} given so far.</p>}
          </LinkCard>
        </div>

        {b.kitchenView && (
          <section className={CARD}>
            <h2 className={H2}>Food for this event</h2>
            <p className={`mt-1 ${MUTED}`}>
              {b.kitchenView.meals.length === 0
                ? "No meals on the kitchen menu for this event yet."
                : `${b.kitchenView.meals.length} meal${b.kitchenView.meals.length === 1 ? "" : "s"} on the kitchen menu.`}
              {b.kitchenView.holder && b.kitchenView.rows.length > 0
                ? ` ${b.kitchenView.rows.length} shopping lines: ${b.kitchenView.rows
                    .slice(0, 6)
                    .map((r) => r.name)
                    .join(", ")}${b.kitchenView.rows.length > 6 ? "…" : ""}.`
                : b.kitchenView.holder
                  ? " No shopping lines yet — add ingredients to a meal first."
                  : " The shopping list is kept by the Kitchen holder."}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {b.canPropose && b.kitchenView.holder && b.kitchenView.rows.length > 0 && (
                <Link href={`${b.backHref}/projects/new?from=kitchen`} className={BUTTON_SECONDARY}>
                  Propose these costs
                </Link>
              )}
              <Link href="/kitchen?tab=shopping" className={BUTTON_GHOST}>
                Open the kitchen
              </Link>
            </div>
            <p className="mt-2 text-[length:var(--text-meta)] text-[var(--text-muted)]">
              Kitchen records quantities, not prices — the proposal form prefills labels only, and you put in the amounts.
            </p>
          </section>
        )}
      </div>
    </Page>
  );
}
