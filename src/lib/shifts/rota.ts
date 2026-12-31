import { and, asc, eq, gte, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import { db } from "@/db";
import { shiftOccurrence, shiftSeries } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";

type Member = typeof memberTable.$inferSelect;

// What /shifts/rota reads (docs/plans/shift-cards-and-avatars-plan.md §2). Unlike
// the browse list (listUpcomingShiftOccurrences) it keeps shifts that have
// started or ended, because the rota answers "who is on", not "what can I join".
// The days and colours it lays out are pure, in ./rota-days.ts.

const inScope = (actor: Member, cycleId: string | null) =>
  and(
    eq(shiftSeries.communityId, actor.communityId),
    cycleId === null ? isNull(shiftSeries.cycleId) : eq(shiftSeries.cycleId, cycleId),
    isNull(shiftSeries.archivedAt),
    // A proposal nobody has confirmed isn't on the roster yet.
    isNotNull(shiftSeries.confirmedAt),
  );

/** The series on a scope's roster (an event's, or the standing ones), oldest first. */
export async function listRosterSeries(actor: Member, cycleId: string | null) {
  return db.select().from(shiftSeries).where(inScope(actor, cycleId)).orderBy(asc(shiftSeries.createdAt), asc(shiftSeries.id));
}

/** When each of these series' shifts starts, past ones included, soonest first. */
export async function listShiftStarts(seriesIds: string[]): Promise<Date[]> {
  if (seriesIds.length === 0) return [];
  const rows = await db
    .select({ startsAt: shiftOccurrence.startsAt })
    .from(shiftOccurrence)
    .where(inArray(shiftOccurrence.seriesId, seriesIds))
    .orderBy(asc(shiftOccurrence.startsAt));
  return rows.map((r) => r.startsAt);
}

/** These series' shifts that start in [from, to), soonest first. */
export async function listShiftsStartingBetween(seriesIds: string[], from: Date, to: Date) {
  if (seriesIds.length === 0) return [];
  return db
    .select()
    .from(shiftOccurrence)
    .where(and(inArray(shiftOccurrence.seriesId, seriesIds), gte(shiftOccurrence.startsAt, from), lt(shiftOccurrence.startsAt, to)))
    .orderBy(asc(shiftOccurrence.startsAt), asc(shiftOccurrence.id));
}
