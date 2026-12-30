// The entry form screens carry the calendar view they were opened from as
// `?from=<query string>`. Only the view's own params are taken from it, so a
// hand-made link can't send anyone anywhere but the calendar.
const VIEW_PARAMS = ["tab", "month", "on", "off"];

export function calendarReturnHref(from: string | undefined, set: Record<string, string> = {}): string {
  const given = new URLSearchParams(from ?? "");
  const params = new URLSearchParams();
  for (const key of VIEW_PARAMS) {
    const value = given.get(key);
    if (value) params.set(key, value);
  }
  for (const [key, value] of Object.entries(set)) params.set(key, value);
  const query = params.toString();
  return query ? `/calendar?${query}` : "/calendar";
}
