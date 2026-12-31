import { z } from "zod";
import { AppError } from "../errors";
import { instantFromZoned } from "../dates/timezone";

// Turning "when" into dated slots: a weekly pattern or an explicit list, the
// two ways a batch of shifts gets its dates. Pure, so both adding dates to a
// series (./occurrences.ts) and creating one with its dates (./series.ts) use
// it without importing each other.

// Guards against an obvious fat-finger (e.g. an end year typed where an
// end date was meant) rather than any real design limit — a coordinator
// who genuinely needs more can just call this more than once.
const MAX_OCCURRENCES_PER_CALL = 366;

const weeklyPatternInput = z.object({
  mode: z.literal("weekly"),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the first day"),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the last day"),
  daysOfWeek: z.array(z.number().int().min(0).max(6)).min(1, "Choose at least one day of the week"),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, "Choose a start time"),
  durationMinutes: z.number().int().positive(),
});

const explicitSlotInput = z
  .object({ startsAt: z.string().datetime(), endsAt: z.string().datetime() })
  .refine((s) => new Date(s.endsAt) > new Date(s.startsAt), {
    message: "A shift has to end after it starts",
    path: ["endsAt"],
  });
const explicitListInput = z.object({
  mode: z.literal("explicit"),
  slots: z.array(explicitSlotInput).min(1, "Add at least one date"),
});

export const generateShiftOccurrencesInput = z.discriminatedUnion("mode", [
  weeklyPatternInput,
  explicitListInput,
]);
export type GenerateShiftOccurrencesInput = z.infer<typeof generateShiftOccurrencesInput>;

// startTime is a wall-clock at the venue, so each date is resolved
// against the event's zone rather than as UTC. That is what makes a weekly
// 09:00 shift stay at 09:00 across a clock change: the instants are
// computed per date, not by adding seven days to the first one. The dates
// themselves are plain days, so the weekday is read off the date directly
// and doesn't depend on any zone.
function computeWeeklySlots(input: z.infer<typeof weeklyPatternInput>, timeZone: string) {
  const daysSet = new Set(input.daysOfWeek);
  const slots: { startsAt: Date; endsAt: Date }[] = [];

  const cursor = new Date(`${input.startDate}T00:00:00.000Z`);
  const end = new Date(`${input.endDate}T00:00:00.000Z`);
  if (Number.isNaN(cursor.getTime()) || Number.isNaN(end.getTime())) {
    throw new AppError("The first or last day isn't a real date");
  }
  if (cursor > end) {
    throw new AppError("The last day can't be before the first day");
  }

  while (cursor <= end) {
    if (daysSet.has(cursor.getUTCDay())) {
      const day = cursor.toISOString().slice(0, 10);
      const startsAt = instantFromZoned(`${day}T${input.startTime}`, timeZone);
      slots.push({ startsAt, endsAt: new Date(startsAt.getTime() + input.durationMinutes * 60_000) });
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return slots;
}

/** The dated slots an input describes, on the venue's clock. Throws when there are none, or far too many. */
export function computeShiftSlots(input: GenerateShiftOccurrencesInput, timeZone: string) {
  const slots =
    input.mode === "weekly"
      ? computeWeeklySlots(input, timeZone)
      : input.slots.map((s) => ({ startsAt: new Date(s.startsAt), endsAt: new Date(s.endsAt) }));

  if (slots.length === 0) {
    throw new AppError("None of the chosen weekdays fall between the first and last day");
  }
  if (slots.length > MAX_OCCURRENCES_PER_CALL) {
    throw new AppError(
      `That would add ${slots.length} shifts at once. Choose a shorter range (at most ${MAX_OCCURRENCES_PER_CALL} at a time)`,
    );
  }
  return slots;
}

/** One shift typed as a day and two times. An end at or before the start is the next day's. */
export function slotFromDayAndTimes(day: string, start: string, end: string, timeZone: string) {
  const startsAt = instantFromZoned(`${day}T${start}`, timeZone);
  let endDay = day;
  if (end <= start) {
    const next = new Date(`${day}T00:00:00.000Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    endDay = next.toISOString().slice(0, 10);
  }
  return { startsAt: startsAt.toISOString(), endsAt: instantFromZoned(`${endDay}T${end}`, timeZone).toISOString() };
}

/** Minutes from one clock time to the next time the clock reads the other. */
export function minutesBetween(start: string, end: string): number {
  const at = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  return (at(end) - at(start) + 1440) % 1440 || 1440;
}
