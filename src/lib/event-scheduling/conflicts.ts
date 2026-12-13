import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { db } from "@/db";
import { eventProposal, task, taskAssignment } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { ForbiddenError } from "../errors";
import { isModuleOpenToEveryone, listGrantingTaskIds } from "../permissions";
import { cycleScopeCondition } from "./crud";
import type { EventSlot } from "./crud";
import { windowMinutes, windowsForceClash } from "./availability";
import { holdsGrants } from "../grant-pause";

type Member = typeof memberTable.$inferSelect;
type EventProposalRow = typeof eventProposal.$inferSelect;

// "Whoever holds this task is the authority" — same access-follows-
// the-task check Forms'/Budget's own isFeedbackReviewHolder/
// isBudgetOwner establish, baked into the review/publish functions
// themselves rather than gated by the caller. `cycleId` (docs/
// development-plan.md's Phase 68) keeps its undefined/null/string
// convention, but now filters the *granting task's own placement*
// (task.cycleId — the one scope read, docs/cycle-scope-remediation-
// plan.md §2.1) rather than a cycle column on the grant row:
// omitted means "owns *any* cycle's programme" (nav/dashboard
// visibility, matching isAnyBudgetOwner's identical role); a real id
// or null checks only that specific cycle's work — a task sitting in
// cycle C grants cycle C only, a cycle-less task is the community-wide
// owner — required by every function acting on one particular proposal
// or review/publish batch below.
export async function isEventSchedulingOwner(actor: Member, cycleId?: string | null) {
  // An open module short-circuits *before* the cycleId tri-state is
  // consulted: open means the community/evergreen scope, which is already a
  // superset for a `cycle`-tier module (docs/plans/archive/open-permissions-plan.md D3),
  // so it answers true for every scope — `undefined`, `null`, and any real
  // cycle id alike. That is why isEventSchedulingOwner does not grow an
  // `open` path per scope and why listGrantingTaskIdsForScope stays
  // task-only (D15).
  if (await isModuleOpenToEveryone(actor.communityId, "event_scheduling_owner")) {
    return true;
  }

  const grantingTaskIds = await listGrantingTaskIds(actor.communityId, "event_scheduling_owner");
  if (grantingTaskIds.length === 0) return false;

  const conditions = [
    inArray(task.id, grantingTaskIds),
    eq(taskAssignment.memberId, actor.id),
    eq(taskAssignment.isShadow, false),
    holdsGrants,
  ];
  if (cycleId !== undefined) {
    conditions.push(cycleId === null ? isNull(task.cycleId) : eq(task.cycleId, cycleId));
  }

  const [holding] = await db
    .select({ id: task.id })
    .from(task)
    .innerJoin(taskAssignment, eq(taskAssignment.taskId, task.id))
    .where(and(...conditions));
  return Boolean(holding);
}

export async function requireEventSchedulingOwner(actor: Member, cycleId?: string | null) {
  if (!(await isEventSchedulingOwner(actor, cycleId))) {
    throw new ForbiddenError("Only the current scheduling-owner task holder can do this");
  }
}

// "Preferred, or confirmed once set" — a proposal's operative window(s)
// for conflict-checking purposes are its locked-in confirmedSlot if it
// has one, otherwise every slot it's still proposing.
function operativeSlots(p: EventProposalRow): EventSlot[] {
  if (p.confirmedSlot) return [p.confirmedSlot as EventSlot];
  return p.preferredSlots as EventSlot[];
}

// "Overlapping time range + an exact spaceNeeds string match — no
// room-graph or capacity modeling" — docs/plans/development-plan.md's
// resolved interpretation. A blank spaceNeeds on either side never
// conflicts with anything on the space dimension.
//
// What "overlapping" means changed when preferred_slots became painted
// availability rather than fixed placements — see availability.ts's
// windowsForceClash for why plain overlap would now flag clashes that
// don't exist. A confirmed proposal is a concrete placement, so it
// counts for the whole of its confirmed slot rather than for
// durationMinutes — otherwise a slot the owner stretched past the stated
// length would read as room to move. An unconfirmed one counts for
// durationMinutes, which is what makes "can this one still dodge"
// answerable.
function occupiedMinutes(p: EventProposalRow) {
  return p.confirmedSlot ? windowMinutes(p.confirmedSlot as EventSlot) : p.durationMinutes;
}

function proposalsConflict(a: EventProposalRow, b: EventProposalRow) {
  if (!a.spaceNeeds || !b.spaceNeeds || a.spaceNeeds !== b.spaceNeeds) return false;
  const slotsA = operativeSlots(a);
  const slotsB = operativeSlots(b);
  return slotsA.some((sa) =>
    slotsB.some((sb) => windowsForceClash(sa, sb, occupiedMinutes(a), occupiedMinutes(b))),
  );
}

// Scans every non-declined proposal in scope and persists a fresh
// `conflict`/`proposed` status for each not-yet-confirmed one — a
// `confirmed` proposal is locked and never re-flagged (its slot is the
// immovable reference point others get checked against instead). Run
// on every owner review (see review.ts's listEventProposalsForReview)
// rather than on a scheduler tick — "on owner review," per spec,
// and nothing here needs to be live for anyone else in the meantime.
export async function recomputeEventConflicts(actor: Member, cycleId?: string | null) {
  const conditions = [
    eq(eventProposal.communityId, actor.communityId),
    ne(eventProposal.status, "declined"),
    cycleScopeCondition(cycleId),
  ].filter((c) => c !== undefined);

  const all = await db
    .select()
    .from(eventProposal)
    .where(and(...conditions));

  for (const p of all) {
    if (p.status === "confirmed") continue;
    const inConflict = all.some((other) => other.id !== p.id && proposalsConflict(p, other));
    const newStatus = inConflict ? "conflict" : "proposed";
    if (newStatus !== p.status) {
      await db.update(eventProposal).set({ status: newStatus }).where(eq(eventProposal.id, p.id));
    }
  }
}
