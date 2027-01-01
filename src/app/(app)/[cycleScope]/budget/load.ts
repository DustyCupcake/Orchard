import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { db } from "@/db";
import { member } from "@/db/schema";
import { getViewingContext } from "@/lib/view-as";
import { getViewerClock } from "@/lib/view-clock";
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
  publishedAskOf,
} from "@/lib/budget";
import type { BudgetLineItem } from "@/lib/budget";
import { resolveSingleCycleScope } from "@/lib/cycles";
import { budgetPath, COMMUNITY_BUDGET_SCOPE } from "./paths";

// Everything the budget's screens read, loaded once per request in the same
// shape for all of them: the overview, Money, Projects and the form screens
// (docs/plans/ui-consistency-plan.md slice D). Was the top half of
// BudgetScreen.tsx when those were tabs and ?compose= modes of one page.
//
// See docs/spec.md's Budget and docs/plans/archive/budget-funds-plan.md:
// proposals are always open, in an event's budget and in the community's own;
// members back them, and the holder of the budget approves up to what the
// backers cover. An event's plan is its sections of lines plus what has been
// approved (docs/plans/budget-overhaul-plan.md).
//
// `cycleScope` is the URL's scope segment — `active`, a real event id, or
// COMMUNITY_BUDGET_SCOPE for the community's own budget.
export async function loadBudget(cycleScope: string) {
  const { real, viewing, viewAs } = await getViewingContext();
  if (!real || !viewing) {
    redirect(await loginUrl());
  }

  const clock = await getViewerClock();
  const communityRow = await getCommunity(viewing);
  const moduleOn = isModuleEnabled(communityRow, "budget");
  if (!moduleOn) return { kind: "off" as const };

  // Resolve the URL's exact view scope. A concrete Cycle id is looked up in
  // the actor's Community by resolveSingleCycleScope; the aggregate "active"
  // segment resolves to its one candidate or falls back to the community's
  // own budget when there is no active Cycle; and the community's own page
  // names itself.
  const isCommunityPage = cycleScope === COMMUNITY_BUDGET_SCOPE;
  const resolution = !isCommunityPage ? await resolveSingleCycleScope(viewing, cycleScope) : ({ kind: "none" } as const);
  if (resolution.kind === "ambiguous") {
    return { kind: "ambiguous" as const, candidates: resolution.candidates };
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
  const currentCycle = resolvedCycleId ? await ensureEventBudget(viewing, resolvedCycleId) : null;
  const hasBudget = isCommunityBudget || currentCycle !== null;
  const finished = currentCycle?.status === "confirmed";
  const eventClosed = resolution.kind === "resolved" && Boolean(resolution.cycle.closedAt);
  const takingPart = hasBudget && !finished && !eventClosed;

  // The bridge to Kitchen is deliberately read-only and scoped to this event.
  // A shopping list is the holder's surface, so only that holder sees its
  // lines; everyone else just gets a link to the menu they can already read.
  const kitchen =
    !isCommunityBudget && resolvedCycleId && isModuleEnabled(communityRow, "kitchen")
      ? (async () => {
          const menu = await resolveActiveMenuPlan(viewing, resolvedCycleId);
          if (!menu) return null;
          const overview = await getMenuPlanOverview(viewing, menu.id);
          const meals = overview?.meals ?? [];
          const holder = await isKitchenOwner(viewing, resolvedCycleId);
          if (!holder) return { meals, holder, rows: [] as { mealLabel: string; name: string; amount: number | null; unit: string | null; unmeasured: boolean }[] };
          const rows = (
            await Promise.all(meals.map(async (meal) => (await purchaseList(viewing, meal.id)).map((row) => ({ mealLabel: meal.label, ...row }))))
          ).flat();
          return { meals, holder, rows };
        })()
      : Promise.resolve(null);

  const [branches, proposalViews, plan, lineChoices, isHolder, allMembers, money, ledger, contributions, outlook, settlement, kitchenView, owed, todo, loans, shared] =
    await Promise.all([
      listBranches(viewing),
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
  // Somebody who left is only offered where money with them may still have to be settled.
  const inTheBooks = new Set((ledger?.entries ?? []).flatMap((e) => [e.entry.memberId, e.entry.lenderMemberId, e.entry.counterpartyMemberId]));
  const members = allMembers.filter((m) => !m.leftAt || inTheBooks.has(m.id)).map((m) => ({ id: m.id, name: m.name })).sort((a, b) => a.name.localeCompare(b.name));
  const attendeeCount = plan ? plan.people.coming : null;
  const published = currentCycle
    ? publishedAskOf(currentCycle, currentCycle.publishedBy ? (memberNameById.get(currentCycle.publishedBy) ?? null) : null)
    : null;

  const open = proposalViews.filter((v) => v.proposal.status === "open");
  const approved = proposalViews.filter((v) => v.proposal.status === "approved");
  // Closed, declined and withdrawn proposals stay listed, folded away. A closed
  // one was approved and still counts toward the plan: closing only releases
  // what was not spent.
  const settled = proposalViews.filter((v) => ["closed", "declined", "withdrawn"].includes(v.proposal.status));
  // Spending decided in favour. A funding request or overspend about an event
  // moved money rather than planning spending, so it is not part of "approved
  // so far" or the plan by branch.
  const decidedInFavour = proposalViews.filter(
    (v) => v.proposal.kind === "spending" && (v.proposal.status === "approved" || v.proposal.status === "closed"),
  );
  const approvedTotal = decidedInFavour.reduce((sum, v) => sum + (v.proposal.approvedAmount ?? 0), 0);

  // A set deadline stops new proposals after it, though members can still back
  // and the owner still decide what is there.
  const deadlinePassed = Boolean(currentCycle?.proposalDeadline && new Date() > new Date(currentCycle.proposalDeadline));
  const canPropose = takingPart && !deadlinePassed;
  // Any member can record an expense on an event's budget or a contribution to
  // either budget; everything else in the community's own budget is its
  // holder's. Each form screen offers a person only what they may record.
  const canRecord = takingPart;
  const canAddExpense = canRecord && (ledgerHolder || !isCommunityBudget);
  const approvedProposals = approved.map((v) => ({ id: v.proposal.id, title: v.proposal.title }));
  const proposalTitleById = new Map(approvedProposals.map((p) => [p.id, p.title] as const));
  const lineLabelById = new Map(lineChoices.map((l) => [l.id, `${l.sectionName} › ${l.label}`] as const));
  const hasOpeningBalance = (ledger?.entries ?? []).some((e) => e.entry.kind === "opening_balance");
  const spentByProposal = new Map((money?.proposals ?? []).map((p) => [p.proposalId, p.spent] as const));
  const pendingEntries = (ledger?.entries ?? []).filter((e) => e.entry.status === "pending").length;
  const pendingProposalsTotal = open.reduce((sum, v) => sum + (v.proposal.totalAmount ?? 0), 0);
  // A section's manager also sees the spending in their sections (§5).
  const managedSectionIds = todo?.managedSectionIds ?? [];
  const manages = managedSectionIds.length > 0;

  // Shopping lines are quantities, never prices (Kitchen has no price data).
  // Prefill labels only; an amount of 1 (100 cents) is a placeholder the
  // proposer replaces.
  const kitchenLineItems: BudgetLineItem[] = kitchenView?.holder
    ? kitchenView.rows
        .filter((r) => r.amount !== null)
        .slice(0, 12)
        .map((r) => ({ label: `${r.mealLabel}: ${r.name}${r.unit ? ` (${r.unit})` : ""}`, amount: 100 }))
    : [];

  return {
    kind: "ok" as const,
    viewing,
    /** Who is really here, for the one thing a View-as session mustn't do: count as the holder looking. */
    visitor: { real, viewAs },
    cycleId: resolvedCycleId,
    clock,
    cycleScope,
    backHref,
    isCommunityBudget,
    eventName,
    /** What the budget is called on its screens: the event's name, or "Community budget". */
    budgetName: isCommunityBudget ? "Community budget" : (currentCycle?.title ?? eventName ?? "Budget"),
    currentCycle,
    hasBudget,
    finished,
    eventClosed,
    takingPart,
    branches,
    proposalViews,
    plan,
    lineChoices,
    isHolder,
    members,
    memberNameById,
    money,
    ledger,
    contributions,
    outlook,
    settlement,
    kitchenView,
    owed,
    todo,
    loans,
    shared,
    isShared,
    ledgerHolder,
    attendeeCount,
    published,
    open,
    approved,
    settled,
    decidedInFavour,
    approvedTotal,
    deadlinePassed,
    canPropose,
    canRecord,
    canAddExpense,
    approvedProposals,
    proposalTitleById,
    lineLabelById,
    hasOpeningBalance,
    spentByProposal,
    pendingEntries,
    pendingProposalsTotal,
    managedSectionIds,
    manages,
    kitchenLineItems,
  };
}

export type LoadedBudget = Extract<Awaited<ReturnType<typeof loadBudget>>, { kind: "ok" }>;
