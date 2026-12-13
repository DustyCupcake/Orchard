import { and, eq, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { budgetCycle, budgetEntry, budgetProposal, cycle, permissionGrant, task, taskAssignment } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { ConflictError, ForbiddenError } from "../errors";
import { isModuleOpenToEveryone } from "../permissions";
import { isAdmin } from "../settings/admins";
import type { NeedsAction } from "../needs-action";
import { getBudgetCycle, listActiveBudgetCycles } from "./cycles";
import { holdsGrants } from "../grant-pause";

type Member = typeof memberTable.$inferSelect;
type BudgetCycleRow = typeof budgetCycle.$inferSelect;

// Whoever currently holds a `budget` PermissionGrant task whose own
// placement matches this BudgetCycle's scope is its owner. The task's
// `cycleId` is the authority's only scope read: a Cycle-placed grant
// owns that Cycle's budget, while a cycle-less grant owns budgets whose
// `cycleId` is also null. Excludes shadow slots, matching the other
// task-is-the-authority checks throughout the app.
export async function isBudgetOwner(actor: Member, cycleRow: Pick<BudgetCycleRow, "cycleId">) {
  // An open `budget` module answers true for every budget period
  // (docs/plans/archive/open-permissions-plan.md D3) — open is the community/evergreen
  // scope, which is already the superset for a `cycle`-tier module, so the
  // cycleRow.cycleId comparison below is skipped rather than extended.
  //
  // The visible consequence is in listBudgetNeedsAction, which uses this to
  // decide who has proposals to decide. With Budget open every member
  // qualifies — the "collaborative decision rather than one person managing it"
  // case D12 handles by marking those rows shared instead of personal.
  if (await isModuleOpenToEveryone(actor.communityId, "budget")) {
    return true;
  }
  return holdsBudgetGrant(actor, cycleRow);
}

// The task-holding half of isBudgetOwner, kept separate because
// listBudgetNeedsAction needs to tell the two apart: an open module makes
// every member a budget *owner*, but only a real holder is on the hook for
// deciding its proposals. Splitting here is what lets that list label the
// rows shared without re-deriving ownership a second way.
export async function holdsBudgetGrant(actor: Member, cycleRow: Pick<BudgetCycleRow, "cycleId">) {
  const [holding] = await db
    .select({ id: permissionGrant.id })
    .from(permissionGrant)
    .innerJoin(task, eq(task.id, permissionGrant.taskId))
    .innerJoin(taskAssignment, eq(taskAssignment.taskId, task.id))
    .where(
      and(
        eq(permissionGrant.communityId, actor.communityId),
        eq(permissionGrant.moduleKey, "budget"),
        eq(task.communityId, actor.communityId),
        eq(taskAssignment.memberId, actor.id),
        eq(taskAssignment.isShadow, false),
        holdsGrants,
        cycleRow.cycleId === null ? isNull(task.cycleId) : eq(task.cycleId, cycleRow.cycleId),
      ),
    );
  return Boolean(holding);
}

export async function requireBudgetOwner(actor: Member, cycleRow: Pick<BudgetCycleRow, "cycleId">) {
  if (!(await isBudgetOwner(actor, cycleRow))) {
    throw new ForbiddenError("Only the current Budget owner can do this");
  }
}

export const updateBudgetCycleInput = z.object({
  title: z.string().trim().min(1, "The budget needs a title").optional(),
  // null clears the deadline: proposals then stay open until the owner closes them.
  proposalDeadline: z.string().datetime().nullable().optional(),
  // Who the plan is spread over, when the holder knows better than the sign-ups
  // (docs/plans/budget-overhaul-plan.md B8). null goes back to counting them.
  peopleOverride: z.number().int().positive("Spread it over at least one person").max(100000).nullable().optional(),
});
export type UpdateBudgetCycleInput = z.infer<typeof updateBudgetCycleInput>;

// Lets the owner correct a title or deadline mistake — including a
// proposalDeadline that was only ever a guess, or one that is no longer wanted
// (null clears it) — and say how many people the plan is spread over. Only
// while the budget is open: once it is finished, what it decided is history.
// The ask is published separately (publishBudgetAsk), and what the event costs
// lives in its sections.
export async function updateBudgetCycle(actor: Member, budgetCycleId: string, input: UpdateBudgetCycleInput) {
  const parsed = updateBudgetCycleInput.parse(input);
  const cycleRow = await getBudgetCycle(actor, budgetCycleId);
  await requireBudgetOwner(actor, cycleRow);
  if (cycleRow.status !== "proposals_open") {
    throw new ConflictError("This budget is finished — it can't be changed any more");
  }

  const [updated] = await db
    .update(budgetCycle)
    .set({
      ...(parsed.title !== undefined && { title: parsed.title }),
      ...(parsed.proposalDeadline !== undefined && {
        proposalDeadline: parsed.proposalDeadline === null ? null : new Date(parsed.proposalDeadline),
      }),
      ...(parsed.peopleOverride !== undefined && { peopleOverride: parsed.peopleOverride }),
    })
    .where(eq(budgetCycle.id, budgetCycleId))
    .returning();
  return updated;
}

// Entries that are the scope's holder's business: everything but a payment
// between two members of a shared budget (§6), which the member paid confirms
// and which can still be made after the books close.
export const touchesAccount = or(
  ne(budgetEntry.kind, "payment"),
  eq(budgetEntry.payerParty, "pot"),
  eq(budgetEntry.payeeParty, "pot"),
  eq(budgetEntry.payerParty, "fund"),
  eq(budgetEntry.payeeParty, "fund"),
)!;

// Entries waiting for the scope's holder, in one scope.
export async function countPendingEntries(communityId: string, cycleId: string | null) {
  const rows = await db
    .select({ id: budgetEntry.id })
    .from(budgetEntry)
    .where(
      and(
        eq(budgetEntry.communityId, communityId),
        eq(budgetEntry.status, "pending"),
        cycleId === null ? isNull(budgetEntry.cycleId) : eq(budgetEntry.cycleId, cycleId),
        touchesAccount,
      ),
    );
  return rows.length;
}

// Whether anyone really holds this scope's budget grant. Not "is the module
// open": an open module makes every member an owner for deciding proposals, but
// money is confirmed only by a real holder (D13), so this is the question that
// says whether money that is waiting has anyone to confirm it.
export async function scopeHasHolder(communityId: string, cycleId: string | null) {
  const [row] = await db
    .select({ id: permissionGrant.id })
    .from(permissionGrant)
    .innerJoin(task, eq(task.id, permissionGrant.taskId))
    .innerJoin(taskAssignment, eq(taskAssignment.taskId, task.id))
    .where(
      and(
        eq(permissionGrant.communityId, communityId),
        eq(permissionGrant.moduleKey, "budget"),
        eq(task.communityId, communityId),
        eq(taskAssignment.isShadow, false),
        holdsGrants,
        cycleId === null ? isNull(task.cycleId) : eq(task.cycleId, cycleId),
      ),
    )
    .limit(1);
  return Boolean(row);
}

export interface BudgetNeedsAction {
  /** The event this budget belongs to; null for the community's own. Where its link goes. */
  scopeCycleId: string | null;
  /** The budget's name, shown on the dashboard row. */
  title: string;
  /**
   * decide_proposals — proposals for the owner to approve or decline.
   * confirm_entries  — expenses and payments waiting for the owner to confirm.
   * no_holder        — money is waiting and nobody holds the budget to confirm it; shown to Admins, because
   *                    filling the task is platform work, and it gives them no sight of an amount.
   * settle_budget    — an event has closed and its budget hasn't been settled.
   */
  kind: "decide_proposals" | "confirm_entries" | "no_holder" | "settle_budget";
  /** How many are waiting. */
  count: number;
}

// Dashboard's own needs-action surface — see docs/plans/development-plan.md's
// Phase 49. Who holds a budget has proposals to decide and money to confirm:
// every unfinished event budget, and the community's own. Nothing for an
// ordinary member now that "cast your vote" has gone with the ballot. Gracefully
// returns [] rather than throwing for a non-owner, unlike requireBudgetOwner's
// own gate — this is read for every member's Dashboard.
//
// Split the way every needs-action list is (D12 of
// docs/plans/archive/open-permissions-plan.md): a real holder's items are
// personal, and with Budget open every member qualifies to decide proposals
// without anyone being on the hook, so those are shared. Money is never shared:
// only a real holder confirms it.
export async function listBudgetNeedsAction(actor: Member): Promise<NeedsAction<BudgetNeedsAction>> {
  const personal: BudgetNeedsAction[] = [];
  const shared: BudgetNeedsAction[] = [];
  const admin = await isAdmin(actor);

  const eventBudgets = (await listActiveBudgetCycles(actor)).filter((row) => row.cycleId !== null);
  // A closed event's proposals can no longer be decided (closing locks the
  // event), so they stop being anyone's item. Its money is different:
  // confirming what was spent is how its books get settled after the close,
  // so confirm_entries and no_holder still ask.
  const closedEventIds = new Set(
    eventBudgets.length === 0
      ? []
      : (
          await db
            .select({ id: cycle.id })
            .from(cycle)
            .where(
              and(
                inArray(
                  cycle.id,
                  eventBudgets.map((row) => row.cycleId!),
                ),
                isNotNull(cycle.closedAt),
              ),
            )
        ).map((r) => r.id),
  );
  const scopes: { scopeCycleId: string | null; title: string; closed: boolean }[] = eventBudgets.map((row) => ({
    scopeCycleId: row.cycleId,
    title: row.title,
    closed: closedEventIds.has(row.cycleId!),
  }));
  scopes.push({ scopeCycleId: null, title: "Community budget", closed: false });

  for (const scope of scopes) {
    const holds = await holdsBudgetGrant(actor, { cycleId: scope.scopeCycleId });

    if (!scope.closed && (holds || (await isBudgetOwner(actor, { cycleId: scope.scopeCycleId })))) {
      const open = await db
        .select({ id: budgetProposal.id })
        .from(budgetProposal)
        .where(
          and(
            eq(budgetProposal.communityId, actor.communityId),
            eq(budgetProposal.status, "open"),
            scope.scopeCycleId === null ? isNull(budgetProposal.cycleId) : eq(budgetProposal.cycleId, scope.scopeCycleId),
          ),
        );
      if (open.length > 0) {
        // The distinction the open flag makes invisible from outside: being an
        // owner by openness is not the same as holding the task.
        (holds ? personal : shared).push({ scopeCycleId: scope.scopeCycleId, title: scope.title, kind: "decide_proposals", count: open.length });
      }
    }

    if (holds || admin) {
      const waiting = await countPendingEntries(actor.communityId, scope.scopeCycleId);
      if (waiting > 0) {
        if (holds) {
          personal.push({ scopeCycleId: scope.scopeCycleId, title: scope.title, kind: "confirm_entries", count: waiting });
        } else if (!(await scopeHasHolder(actor.communityId, scope.scopeCycleId))) {
          personal.push({ scopeCycleId: scope.scopeCycleId, title: scope.title, kind: "no_holder", count: waiting });
        }
      }
    }
  }

  // A closed event whose budget hasn't been settled: its books are open and
  // nothing else will close them. Asked of the event's holder, or, when the
  // event has none, of the community budget's holder, who can settle it then.
  // An overspend already waiting on the community's decision is settling, not
  // forgotten, so it isn't asked again.
  const unsettled = await db
    .select({ cycleId: budgetCycle.cycleId, title: budgetCycle.title })
    .from(budgetCycle)
    .innerJoin(cycle, eq(cycle.id, budgetCycle.cycleId))
    .where(and(eq(budgetCycle.communityId, actor.communityId), isNull(budgetCycle.settledAt), isNotNull(cycle.closedAt)));
  for (const row of unsettled) {
    const waiting = await db
      .select({ id: budgetProposal.id })
      .from(budgetProposal)
      .where(
        and(
          eq(budgetProposal.communityId, actor.communityId),
          eq(budgetProposal.kind, "event_deficit"),
          eq(budgetProposal.status, "open"),
          eq(budgetProposal.eventCycleId, row.cycleId!),
        ),
      );
    if (waiting.length > 0) continue;
    const mine =
      (await holdsBudgetGrant(actor, { cycleId: row.cycleId })) ||
      ((await holdsBudgetGrant(actor, { cycleId: null })) && !(await scopeHasHolder(actor.communityId, row.cycleId)));
    if (mine) personal.push({ scopeCycleId: row.cycleId, title: row.title, kind: "settle_budget", count: 1 });
  }

  return { personal, shared };
}
