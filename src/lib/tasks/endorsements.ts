import { and, count, desc, eq, inArray, isNull, lt } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { browseInterest, endorsement, member, task, taskAssignment } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import { getUnmetRequirements, describeRequirement } from "./requirements";
import { loadTaskForUpdate, performClaimInTx, seatedCount } from "./lifecycle";
import { requireTaskInCommunity } from "./shared";
import { getOpenObjectionRound, roundAcceptsCandidacies } from "./objections";

type Member = typeof memberTable.$inferSelect;

// `community_endorsed`'s candidacy/endorsement mechanism — see
// docs/spec.md's "Endorsement-gated tasks". Generic on purpose: Admins
// (see admins.ts) is just the flagship instance, not a special case
// this module knows about.

export async function expressCandidacy(actor: Member, taskId: string) {
  return db.transaction(async (tx) => {
    const current = await loadTaskForUpdate(tx, taskId, actor.communityId);

    // A one-off round opened by concerns about a holder (objections.ts) takes
    // candidacies on any task, whatever its openness, and has its own window; while
    // one is running a candidacy belongs to it.
    const round = await getOpenObjectionRound(taskId, tx);
    const inRound = roundAcceptsCandidacies(round);
    if (!inRound) {
      if (current.openness !== "community_endorsed") {
        throw new ConflictError("This task doesn't use community-endorsed openness");
      }
      if (!current.browsePeriodEnd || current.browsePeriodEnd.getTime() <= Date.now()) {
        throw new ConflictError("There's no open browse window for this task");
      }
    }

    const [existingAssignment] = await tx
      .select()
      .from(taskAssignment)
      .where(and(eq(taskAssignment.taskId, taskId), eq(taskAssignment.memberId, actor.id)));
    if (existingAssignment) {
      throw new ConflictError("You already hold this task");
    }

    const [existingCandidacy] = await tx
      .select()
      .from(browseInterest)
      .where(
        and(
          eq(browseInterest.taskId, taskId),
          eq(browseInterest.memberId, actor.id),
          eq(browseInterest.status, "open"),
        ),
      );
    if (existingCandidacy) {
      throw new ConflictError("You already have an open candidacy for this task");
    }

    // "The pool of people who can even attempt a candidacy is bounded
    // by ordinary Requirement logic" — see docs/spec.md's "Admins".
    const unmet = await getUnmetRequirements(tx, actor, taskId);
    if (unmet.length > 0) {
      const summary = unmet.map((r) => describeRequirement(r)).join("; ");
      throw new ForbiddenError(`You don't meet this task's requirements: ${summary}`);
    }

    const [created] = await tx
      .insert(browseInterest)
      .values({ taskId, memberId: actor.id, objectionRoundId: inRound ? round.id : null })
      .returning();

    // A round's candidates are judged together when it closes, never one at a time:
    // the holder keeps authority until then.
    if (inRound) return created;

    // A candidacy whose threshold is already met the instant it's
    // created (docs/plans/development-plan.md's Phase 62 — most concretely,
    // an endorsementThreshold of 0) confirms right away rather than
    // sitting open until either a real endorsement or the browse
    // window's own close-out (which would otherwise incorrectly mark
    // it `failed`, per resolveBrowsePeriods below) — see
    // tryConfirmCandidacy's own comment for why this check has to live
    // in one shared place rather than just inside endorseCandidacy.
    // Returns the plain candidacy row (unchanged public shape) with
    // its `status` already reflecting the outcome, not the richer
    // {status, candidacy, endorsementCount} wrapper endorseCandidacy
    // returns — nothing calling expressCandidacy today needs the count.
    const { candidacy } = await tryConfirmCandidacy(tx, current, created);
    return candidacy;
  });
}

async function requireOpenCandidacyForUpdate(tx: Tx, taskId: string, browseInterestId: string) {
  const [candidacy] = await tx
    .select()
    .from(browseInterest)
    .where(and(eq(browseInterest.id, browseInterestId), eq(browseInterest.taskId, taskId)))
    .for("update");
  if (!candidacy) {
    throw new NotFoundError("Candidacy not found");
  }
  if (candidacy.status !== "open") {
    throw new ConflictError(`This candidacy is already ${candidacy.status}`);
  }
  return candidacy;
}

// The threshold-clearing check, shared by expressCandidacy (checked
// once immediately, so an already-met threshold — endorsementThreshold
// = 0 being the concrete case, docs/plans/development-plan.md's Phase 62 —
// confirms right away instead of waiting on an endorsement that may
// never come) and endorseCandidacy (checked after each new
// endorsement, exactly as before this phase). Previously this lived
// only inside endorseCandidacy, which is exactly why a zero-threshold
// candidacy used to just sit `open` until the browse window closed and
// got marked `failed` by resolveBrowsePeriods — nothing ever evaluated
// the check without a real endorsement triggering it.
async function tryConfirmCandidacy(
  tx: Tx,
  current: Awaited<ReturnType<typeof loadTaskForUpdate>>,
  candidacy: typeof browseInterest.$inferSelect,
) {
  const [{ value: endorsementCount }] = await tx
    .select({ value: count() })
    .from(endorsement)
    .where(eq(endorsement.browseInterestId, candidacy.id));

  const threshold = current.endorsementThreshold ?? Infinity;
  const holderCount = await seatedCount(tx, current.id);
  const capacityAllows = current.capacity === null || holderCount < current.capacity;

  if (endorsementCount < threshold || !capacityAllows) {
    const [stillOpen] = await tx.select().from(browseInterest).where(eq(browseInterest.id, candidacy.id));
    return { status: "open" as const, candidacy: stillOpen, endorsementCount };
  }

  const [confirmed] = await tx
    .update(browseInterest)
    .set({ status: "confirmed" })
    .where(eq(browseInterest.id, candidacy.id))
    .returning();

  // performClaimInTx re-loads and re-locks the task row — fine within
  // the same transaction, and it's what actually creates the
  // TaskAssignment for the confirmed candidate.
  const [candidateMember] = await tx.select().from(member).where(eq(member.id, candidacy.memberId));
  await performClaimInTx(tx, candidateMember, current.id);

  // (The Admins bootstrap latch is set by performClaimInTx above, like for any
  // other claim.)

  return { status: "confirmed" as const, candidacy: confirmed, endorsementCount };
}

export async function endorseCandidacy(actor: Member, taskId: string, browseInterestId: string) {
  return db.transaction(async (tx) => {
    const current = await loadTaskForUpdate(tx, taskId, actor.communityId);

    const [peek] = await tx
      .select({ objectionRoundId: browseInterest.objectionRoundId })
      .from(browseInterest)
      .where(and(eq(browseInterest.id, browseInterestId), eq(browseInterest.taskId, taskId)));
    const roundId = peek?.objectionRoundId ?? null;
    if (roundId) {
      const round = await getOpenObjectionRound(taskId, tx);
      if (!roundAcceptsCandidacies(round) || round.id !== roundId) {
        throw new ConflictError("The endorsement round for this task has closed");
      }
    } else {
      if (current.openness !== "community_endorsed") {
        throw new ConflictError("This task doesn't use community-endorsed openness");
      }
      if (!current.browsePeriodEnd || current.browsePeriodEnd.getTime() <= Date.now()) {
        throw new ConflictError("The browse window for this task has closed");
      }
    }

    const candidacy = await requireOpenCandidacyForUpdate(tx, taskId, browseInterestId);
    if (candidacy.memberId === actor.id) {
      throw new ForbiddenError("You can't endorse your own candidacy");
    }

    const [existingEndorsement] = await tx
      .select()
      .from(endorsement)
      .where(
        and(eq(endorsement.browseInterestId, browseInterestId), eq(endorsement.endorsedBy, actor.id)),
      );
    if (existingEndorsement) {
      throw new ConflictError("You've already endorsed this candidacy");
    }

    await tx.insert(endorsement).values({ browseInterestId, endorsedBy: actor.id });

    if (roundId) {
      const [{ value: endorsementCount }] = await tx
        .select({ value: count() })
        .from(endorsement)
        .where(eq(endorsement.browseInterestId, browseInterestId));
      return { status: "open" as const, candidacy, endorsementCount };
    }
    return tryConfirmCandidacy(tx, current, candidacy);
  });
}

export async function withdrawCandidacy(actor: Member, taskId: string, browseInterestId: string) {
  return db.transaction(async (tx) => {
    const [candidacy] = await tx
      .select()
      .from(browseInterest)
      .where(and(eq(browseInterest.id, browseInterestId), eq(browseInterest.taskId, taskId)))
      .for("update");
    if (!candidacy) {
      throw new NotFoundError("Candidacy not found");
    }
    if (candidacy.memberId !== actor.id) {
      throw new ForbiddenError("Only the candidate can withdraw their own candidacy");
    }
    if (candidacy.status !== "open") {
      throw new ConflictError(`Cannot withdraw a candidacy that is already ${candidacy.status}`);
    }
    if (candidacy.objectionRoundId) {
      const [holding] = await tx
        .select({ memberId: taskAssignment.memberId })
        .from(taskAssignment)
        .where(
          and(
            eq(taskAssignment.taskId, taskId),
            eq(taskAssignment.memberId, actor.id),
            eq(taskAssignment.isShadow, false),
          ),
        );
      if (holding) {
        throw new ConflictError(
          "You stand automatically while this endorsement round is open. To step back instead, mark yourself as outgoing",
        );
      }
    }

    await tx.delete(endorsement).where(eq(endorsement.browseInterestId, browseInterestId));
    await tx.delete(browseInterest).where(eq(browseInterest.id, browseInterestId));
  });
}

export async function listCandidacies(actor: Member, taskId: string) {
  await requireTaskInCommunity(actor, taskId);

  const candidacies = await db
    .select()
    .from(browseInterest)
    .where(eq(browseInterest.taskId, taskId))
    .orderBy(desc(browseInterest.expressedAt));
  if (candidacies.length === 0) {
    return [];
  }

  const counts = await db
    .select({ browseInterestId: endorsement.browseInterestId, value: count() })
    .from(endorsement)
    .where(
      inArray(
        endorsement.browseInterestId,
        candidacies.map((c) => c.id),
      ),
    )
    .groupBy(endorsement.browseInterestId);
  const countById = new Map(counts.map((c) => [c.browseInterestId, c.value]));

  return candidacies.map((c) => ({ ...c, endorsementCount: countById.get(c.id) ?? 0 }));
}

// Which of the given candidacies has the actor already endorsed — for
// the detail view to show "Endorsed" instead of an Endorse button.
export async function listMyEndorsements(actor: Member, browseInterestIds: string[]) {
  if (browseInterestIds.length === 0) {
    return new Set<string>();
  }
  const rows = await db
    .select({ browseInterestId: endorsement.browseInterestId })
    .from(endorsement)
    .where(
      and(eq(endorsement.endorsedBy, actor.id), inArray(endorsement.browseInterestId, browseInterestIds)),
    );
  return new Set(rows.map((r) => r.browseInterestId));
}

// The scheduled counterpart to the eager confirm-on-endorsement check
// above: a candidacy that never cleared its threshold before the
// browse window closed is a real gap, not a silent nothing — see
// docs/spec.md's "one that doesn't [clear the threshold], doesn't
// [convert] — the same honest treatment any other unfilled critical
// task already gets." Reuses src/lib/scheduler (see src/instrumentation.ts),
// same as the attention-level job.
export async function resolveBrowsePeriods() {
  const expired = await db
    .select({ id: browseInterest.id })
    .from(browseInterest)
    .innerJoin(task, eq(browseInterest.taskId, task.id))
    .where(
      and(
        eq(browseInterest.status, "open"),
        lt(task.browsePeriodEnd, new Date()),
        // A round's candidacies close with the round (objections.ts), not with the
        // task's own browse window.
        isNull(browseInterest.objectionRoundId),
      ),
    );

  if (expired.length === 0) {
    return { checked: 0, failed: 0 };
  }

  await db
    .update(browseInterest)
    .set({ status: "failed" })
    .where(
      inArray(
        browseInterest.id,
        expired.map((e) => e.id),
      ),
    );

  return { checked: expired.length, failed: expired.length };
}
