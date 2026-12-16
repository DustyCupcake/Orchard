import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { notInClosedEvent } from "../cycles/open-filter";
import { eventProposal, eventProposalConflictPing } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { ConflictError, ForbiddenError } from "../errors";
import { isSharedByOpenness, type NeedsAction } from "../needs-action";
import { listGrantingTaskIds } from "../permissions";
import { cycleScopeCondition, getEventProposal } from "./crud";
import { isEventSchedulingOwner, recomputeEventConflicts, requireEventSchedulingOwner } from "./conflicts";

type Member = typeof memberTable.$inferSelect;

// Owner-only. Always recomputes conflicts fresh first — "flags
// proposals ... on owner review" (spec), so the review list never
// shows a stale flag left over from before a host fixed their slots.
//
// `recompute: false` is for a caller that must not write: a connected agent's
// read tools (docs/plans/mcp-interface-plan.md D6) show the flags as the last
// owner review left them. The web page and the REST route never pass it.
export async function listEventProposalsForReview(
  actor: Member,
  cycleId?: string | null,
  options: { recompute?: boolean } = {},
) {
  await requireEventSchedulingOwner(actor, cycleId);
  if (options.recompute !== false) await recomputeEventConflicts(actor, cycleId);

  const conditions = [
    eq(eventProposal.communityId, actor.communityId),
    cycleScopeCondition(cycleId),
  ].filter((c) => c !== undefined);
  return db
    .select()
    .from(eventProposal)
    .where(and(...conditions))
    .orderBy(desc(eventProposal.createdAt));
}

export const confirmEventProposalSlotInput = z
  .object({
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime(),
  })
  .refine((s) => new Date(s.endsAt) > new Date(s.startsAt), {
    message: "endsAt must be after startsAt",
    path: ["endsAt"],
  });
export type ConfirmEventProposalSlotInput = z.infer<typeof confirmEventProposalSlotInput>;

// Owner-only. Deliberately not constrained to one of the proposal's
// own preferredSlots — see event-scheduling.ts's schema comment on
// confirmedSlot for why a compromise slot has to be allowed.
export async function confirmEventProposalSlot(
  actor: Member,
  proposalId: string,
  input: ConfirmEventProposalSlotInput,
) {
  const proposal = await getEventProposal(actor, proposalId);
  await requireEventSchedulingOwner(actor, proposal.cycleId);
  if (proposal.publishedAt) {
    throw new ConflictError("This proposal has already been published");
  }
  if (proposal.status === "declined") {
    throw new ConflictError("This proposal was declined");
  }

  const [updated] = await db
    .update(eventProposal)
    .set({ status: "confirmed", confirmedSlot: input })
    .where(eq(eventProposal.id, proposalId))
    .returning();
  return updated;
}

export async function declineEventProposal(actor: Member, proposalId: string) {
  const proposal = await getEventProposal(actor, proposalId);
  await requireEventSchedulingOwner(actor, proposal.cycleId);
  if (proposal.publishedAt) {
    throw new ConflictError("This proposal has already been published");
  }

  const [updated] = await db
    .update(eventProposal)
    .set({ status: "declined" })
    .where(eq(eventProposal.id, proposalId))
    .returning();
  return updated;
}

// "Flagged proposals' hosts get pinged" — owner-only, one row per
// nudge, no dedup guard (matches coordinatorPing's own precedent of
// allowing repeat pings without one).
export async function pingConflictHost(actor: Member, proposalId: string) {
  const proposal = await getEventProposal(actor, proposalId);
  await requireEventSchedulingOwner(actor, proposal.cycleId);
  if (proposal.status !== "conflict") {
    throw new ConflictError("This proposal isn't currently flagged as conflicting");
  }

  const [created] = await db
    .insert(eventProposalConflictPing)
    .values({ proposalId, createdBy: actor.id })
    .returning();
  return created;
}

export interface EventSchedulingNeedsAction {
  proposalId: string;
  title: string;
  status: "conflict" | "proposed";
}

// Dashboard's own needs-action surface — see docs/plans/development-plan.md's
// Phase 49. Gracefully returns [] for a non-owner rather than throwing
// (unlike listEventProposalsForReview's own requireEventSchedulingOwner
// gate), since this is read as part of every member's Dashboard, not
// just the owner's. Still recomputes conflicts fresh first — "flags
// proposals ... on owner review" (spec), and a Dashboard load is
// exactly that kind of look, same posture as the real review list.
export async function listEventSchedulingNeedsAction(
  actor: Member,
  options: { recompute?: boolean } = {},
): Promise<NeedsAction<EventSchedulingNeedsAction>> {
  if (!(await isEventSchedulingOwner(actor))) return { personal: [], shared: [] };
  if (options.recompute !== false) await recomputeEventConflicts(actor);

  const proposals = await db
    .select()
    .from(eventProposal)
    .where(
      and(
        eq(eventProposal.communityId, actor.communityId),
        isNull(eventProposal.publishedAt),
        notInClosedEvent(eventProposal.cycleId),
      ),
    );

  const items = proposals
    .filter((p) => p.status === "conflict" || (p.status === "proposed" && !p.confirmedSlot))
    .map((p) => ({ proposalId: p.id, title: p.title, status: p.status as "conflict" | "proposed" }));

  // Split per D12 — an open module hands these to every member, and
  // reviewing the Programme is a named person's job, not a bystander's.
  const grantingTaskIds = await listGrantingTaskIds(actor.communityId, "event_scheduling_owner");
  const shared = await isSharedByOpenness(
    actor.communityId,
    "event_scheduling_owner",
    actor.id,
    grantingTaskIds,
  );
  return shared ? { personal: [], shared: items } : { personal: items, shared: [] };
}

// The submitter's own view — "you've been pinged about this" on their
// proposal, without needing scheduling-owner access.
export async function listMyEventProposalPings(actor: Member, proposalId: string) {
  const proposal = await getEventProposal(actor, proposalId);
  if (proposal.submittedBy !== actor.id) {
    throw new ForbiddenError("Only the submitter can see pings on this proposal");
  }
  return db
    .select()
    .from(eventProposalConflictPing)
    .where(eq(eventProposalConflictPing.proposalId, proposalId))
    .orderBy(desc(eventProposalConflictPing.createdAt));
}
