import { isNotNull, isNull, notInArray, or, type AnyColumn, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { cycle } from "@/db/schema";

// "Not from a closed event": true for a row with no event at all
// (cycle-less, evergreen work) and for one whose event is still open.
// Closing an event locks it read-only (docs/spec.md's Closing a Cycle), so
// nothing tied to it is an action item any more: every needs-action list
// the dashboard, the nav badges and the reminder jobs read applies this to
// the row's own event column. The rows themselves are never touched, so a
// closed event's history stays exactly where it was, reachable by narrowing
// the view scope to that event.
//
// Kept free of any other lib import so any module can use it without
// creating an import cycle.
export function notInClosedEvent(cycleIdColumn: AnyColumn): SQL {
  return or(
    isNull(cycleIdColumn),
    notInArray(cycleIdColumn, db.select({ id: cycle.id }).from(cycle).where(isNotNull(cycle.closedAt))),
  )!;
}
