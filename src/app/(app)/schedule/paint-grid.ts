import { effectiveTimeZone, type DayColumnHeading } from "@/lib/dates";
import { getDayLabeler } from "@/lib/day-labeler";
import { gridDays } from "@/lib/event-scheduling/availability";

export type PaintGrid = {
  start: string;
  end: string;
  timeZone: string;
  dayHeadings: Record<string, DayColumnHeading>;
};

/**
 * The days a proposal's times can be painted on. An event's own dates are the
 * honest source; without them there is nothing to show, and rather than invent
 * a window the form says what is missing (null). Headings are worked out here
 * because the painting grid is a client component and can't take the labeler.
 */
export async function loadPaintGrid(
  cycle: { id: string; startDate: string | null; endDate: string | null; timeZone: string | null } | null,
  community: Parameters<typeof effectiveTimeZone>[1],
): Promise<PaintGrid | null> {
  if (!cycle?.startDate || !cycle.endDate) return null;
  const labeler = await getDayLabeler();
  const dayHeadings: Record<string, DayColumnHeading> = {};
  for (const day of gridDays(cycle.startDate, cycle.endDate)) {
    dayHeadings[day] = labeler.columnHeading(day, { cycleId: cycle.id });
  }
  return { start: cycle.startDate, end: cycle.endDate, timeZone: effectiveTimeZone(cycle, community), dayHeadings };
}
