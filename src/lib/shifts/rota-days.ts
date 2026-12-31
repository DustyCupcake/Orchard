import { PALETTE_KEYS, isPaletteKey, type PaletteKey } from "@/lib/palette";
import { addDaysToDay, type ShiftViewRow } from "./views";

// The rota's own pure logic: which days it pages through, what a day's heading
// counts, and which colour each series gets. No database, so the client
// component and the tests read the same functions.

/** The most days side by side (a desktop); narrower screens show the first one or two. */
export const ROTA_MAX_DAYS = 3;

/** Empty days in a row that are still shown, before the rota skips to the next day with shifts. */
const MAX_EMPTY_DAYS = 2;

/**
 * The days the rota pages through. A day off inside an event is worth seeing
 * as empty; the weeks between two work weekends, or between two dates of a
 * weekly standing shift, are not.
 */
export function rotaDays(daysWithShifts: string[]): string[] {
  const days = [...new Set(daysWithShifts)].sort();
  const out: string[] = [];
  for (const day of days) {
    const last = out[out.length - 1];
    if (last !== undefined) {
      const gap: string[] = [];
      let next = addDaysToDay(last, 1);
      while (next < day && gap.length <= MAX_EMPTY_DAYS) {
        gap.push(next);
        next = addDaysToDay(next, 1);
      }
      if (gap.length <= MAX_EMPTY_DAYS) out.push(...gap);
    }
    out.push(day);
  }
  return out;
}

/**
 * The first day to show: the one asked for, or today, moved on to the next day
 * the rota has. Past the end it is the last day.
 */
export function rotaStartIndex(days: string[], wanted: string): number {
  const i = days.findIndex((d) => d >= wanted);
  return i === -1 ? Math.max(0, days.length - 1) : i;
}

/** A shift as the rota draws it. */
export interface RotaRow extends ShiftViewRow {
  /** It has started, so nobody can join or leave it any more. */
  started: boolean;
  color: PaletteKey;
}

/** Places still free on a day's coming shifts; null when none are left to come. */
export function freePlaces(rows: Pick<RotaRow, "started" | "capacity" | "signups">[]): number | null {
  const coming = rows.filter((r) => !r.started);
  if (coming.length === 0) return null;
  return coming.reduce((sum, r) => sum + Math.max(0, r.capacity - r.signups), 0);
}

/**
 * A colour per series. One its manager chose is kept, and several series may
 * share it (that is how "all the kitchen shifts" get one colour). The rest go by
 * their place in the order the series were added, stepping past colours already
 * in use, so adding a series or choosing a colour for one leaves the others as
 * people know them. Past ten, colours repeat.
 */
export function assignSeriesColors(series: { id: string; color: string | null }[]): Map<string, PaletteKey> {
  const chosen = new Set(series.map((s) => s.color).filter(isPaletteKey));
  const used = new Set<PaletteKey>(chosen);
  const out = new Map<string, PaletteKey>();
  series.forEach((s, i) => {
    const from = i % PALETTE_KEYS.length;
    const inOrder = [...PALETTE_KEYS.slice(from), ...PALETTE_KEYS.slice(0, from)];
    const color = isPaletteKey(s.color)
      ? s.color
      : (inOrder.find((k) => !used.has(k)) ?? inOrder.find((k) => !chosen.has(k)) ?? inOrder[0]);
    used.add(color);
    out.set(s.id, color);
  });
  return out;
}
