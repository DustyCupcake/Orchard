import { and, eq, gt, isNull, lte } from "drizzle-orm";
import { db } from "@/db";
import { notInClosedEvent } from "../cycles/open-filter";
import { shiftOccurrence, shiftSeries, shiftSignup } from "@/db/schema";
import { notify } from "../notifications/dispatch";

// How far ahead of a shift's start the reminder goes out. One fixed hour: long
// enough to finish what you are doing and walk over, short enough not to be
// forgotten. A member-chosen lead time is a later feature, not a setting here.
export const SHIFT_REMINDER_LEAD_MS = 60 * 60 * 1000;

// Scheduled job (see src/instrumentation.ts): tells each member whose shift
// starts within the next hour, once. The marker on the sign-up is claimed in the
// same statement that checks it, before anything is sent, so two overlapping runs
// can't both send and a failed send isn't retried every five minutes. Only a
// sign-up still `signed_up` on an unarchived series counts, and a shift that has
// already started is never reminded: the window is (now, now + lead], so the
// first run after a deploy cannot reach back at old shifts.
//
// It names the shift and not its time. A time belongs to the member's own
// clock, which the server doesn't format here, and the page it opens shows it.
export async function remindUpcomingShifts() {
  const now = new Date();
  const horizon = new Date(now.getTime() + SHIFT_REMINDER_LEAD_MS);

  const due = await db
    .select({ signupId: shiftSignup.id, memberId: shiftSignup.memberId, title: shiftSeries.title })
    .from(shiftSignup)
    .innerJoin(shiftOccurrence, eq(shiftOccurrence.id, shiftSignup.occurrenceId))
    .innerJoin(shiftSeries, eq(shiftSeries.id, shiftOccurrence.seriesId))
    .where(
      and(
        eq(shiftSignup.status, "signed_up"),
        isNull(shiftSignup.remindedAt),
        isNull(shiftSeries.archivedAt),
        notInClosedEvent(shiftSeries.cycleId),
        gt(shiftOccurrence.startsAt, now),
        lte(shiftOccurrence.startsAt, horizon),
      ),
    );

  let reminded = 0;
  for (const row of due) {
    const [claimed] = await db
      .update(shiftSignup)
      .set({ remindedAt: now })
      .where(and(eq(shiftSignup.id, row.signupId), eq(shiftSignup.status, "signed_up"), isNull(shiftSignup.remindedAt)))
      .returning({ id: shiftSignup.id });
    if (!claimed) continue;

    await notify({
      category: "shift_starting_soon",
      recipientIds: [row.memberId],
      push: {
        title: "Your shift starts soon",
        body: row.title,
        url: "/shifts",
        tag: `shift:${row.signupId}`,
      },
    });
    reminded++;
  }
  return { checked: due.length, reminded };
}
