import { describe, expect, it } from "vitest";
import { calendarReturnHref } from "@/app/(app)/calendar/return-href";

describe("calendarReturnHref", () => {
  it("returns to the view the form was opened from", () => {
    expect(calendarReturnHref("tab=upcoming&month=2027-03&off=c%3Abirthdays")).toBe(
      "/calendar?tab=upcoming&month=2027-03&off=c%3Abirthdays",
    );
    expect(calendarReturnHref(undefined)).toBe("/calendar");
  });

  it("lands a saved entry on the tab that lists it", () => {
    expect(calendarReturnHref("tab=month&month=2027-03", { tab: "your-events", notice: "created" })).toBe(
      "/calendar?tab=your-events&month=2027-03&notice=created",
    );
  });

  it("takes nothing but the calendar's own view from the link", () => {
    expect(calendarReturnHref("https://elsewhere.example/?error=Nope&notice=deleted")).toBe("/calendar");
  });
});
