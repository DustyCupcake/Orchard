// Its own module so the cycle code can use it without importing the getting-started
// checklist, which imports the cycle code.

/** "3 – 7 August", for an event's date line. */
export function formatEventDates(start: string | null, end: string | null) {
  if (!start) return null;
  const fmt = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
  return end && end !== start ? `${fmt(start)} – ${fmt(end)}` : fmt(start);
}
