import { and, asc, eq, gt, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { ACCOMPANIMENT_OFFER_MAX, accompaniment, accompanimentOffer, cycle, taskAssignment } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { AppError, NotFoundError } from "./errors";
import { requireCycleOpen } from "./cycles";

type Member = typeof memberTable.$inferSelect;

// docs/plans/getting-started-plan.md D8. A member's own say about how many
// newcomers they could accompany at an event. It puts names forward and
// nothing more: nobody is assigned from it, and the accompaniment plan's rule
// that suggestions carry no ranking still holds (accompaniment-plan.md §3.4).

export async function getMyAccompanimentOffer(actor: Member, cycleId: string) {
  const [row] = await db
    .select()
    .from(accompanimentOffer)
    .where(and(eq(accompanimentOffer.cycleId, cycleId), eq(accompanimentOffer.memberId, actor.id)));
  return row ?? null;
}

/** Record or change an offer. 0 is a real answer ("not this time"). */
export async function setMyAccompanimentOffer(actor: Member, cycleId: string, capacity: number) {
  if (!Number.isInteger(capacity) || capacity < 0 || capacity > ACCOMPANIMENT_OFFER_MAX) {
    throw new AppError(`Choose a number from 0 to ${ACCOMPANIMENT_OFFER_MAX}`);
  }
  const [cycleRow] = await db
    .select()
    .from(cycle)
    .where(and(eq(cycle.id, cycleId), eq(cycle.communityId, actor.communityId)));
  if (!cycleRow) throw new NotFoundError("Event not found");
  requireCycleOpen(cycleRow);
  const now = new Date();
  const [row] = await db
    .insert(accompanimentOffer)
    .values({ cycleId, memberId: actor.id, capacity, updatedAt: now })
    .onConflictDoUpdate({
      target: [accompanimentOffer.cycleId, accompanimentOffer.memberId],
      set: { capacity, updatedAt: now },
    })
    .returning();
  return row;
}

/**
 * Who offered to accompany at this event and still has room: their offer's
 * capacity is more than the open accompaniments they hold right now (any
 * event's — an hour a week is an hour a week). Someone at capacity is simply
 * not put forward; they can still take one on by choice, like any task.
 */
export async function listOfferersWithRoom(cycleId: string): Promise<string[]> {
  const holding = db
    .select({ memberId: taskAssignment.memberId, held: sql<number>`count(*)::int`.as("held") })
    .from(accompaniment)
    .innerJoin(taskAssignment, and(eq(taskAssignment.taskId, accompaniment.taskId), eq(taskAssignment.isShadow, false)))
    .where(isNull(accompaniment.endedAt))
    .groupBy(taskAssignment.memberId)
    .as("holding");
  const rows = await db
    .select({ memberId: accompanimentOffer.memberId })
    .from(accompanimentOffer)
    .leftJoin(holding, eq(holding.memberId, accompanimentOffer.memberId))
    .where(
      and(
        eq(accompanimentOffer.cycleId, cycleId),
        gt(accompanimentOffer.capacity, sql`coalesce(${holding.held}, 0)`),
      ),
    )
    .orderBy(asc(accompanimentOffer.createdAt));
  return rows.map((r) => r.memberId);
}

/**
 * The event whose offers count for an arrival: the one they were admitted
 * for, else the next open event with a start date still ahead, else none.
 */
export async function offerEventFor(arrival: { cycleId: string | null; communityId: string }, today: string): Promise<string | null> {
  if (arrival.cycleId) return arrival.cycleId;
  const [next] = await db
    .select({ id: cycle.id })
    .from(cycle)
    .where(
      and(
        eq(cycle.communityId, arrival.communityId),
        isNull(cycle.closedAt),
        isNotNull(cycle.startDate),
        sql`${cycle.startDate} >= ${today}`,
      ),
    )
    .orderBy(asc(cycle.startDate))
    .limit(1);
  return next?.id ?? null;
}
