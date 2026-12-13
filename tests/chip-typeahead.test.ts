import { describe, expect, it } from "vitest";
import { filterChipOptions, type ChipOption } from "@/components/ui/ChipTypeahead";

const options: ChipOption[] = [
  { value: "kitchen", label: "Kitchen", hint: "Plan meals and shop" },
  { value: "budget", label: "Budget", hint: "Edit the money lines" },
  { value: "rooms", label: "Rooms", hint: "Assign beds", disabled: true, disabledReason: "Admin only" },
];

describe("filterChipOptions", () => {
  it("offers everything unselected for an empty query", () => {
    expect(filterChipOptions(options, [], "").map((o) => o.value)).toEqual(["kitchen", "budget", "rooms"]);
  });
  it("hides options already selected", () => {
    expect(filterChipOptions(options, ["kitchen"], "").map((o) => o.value)).toEqual(["budget", "rooms"]);
  });
  it("matches label or hint, case-insensitively", () => {
    expect(filterChipOptions(options, [], "  KIT ").map((o) => o.value)).toEqual(["kitchen"]);
    expect(filterChipOptions(options, [], "money").map((o) => o.value)).toEqual(["budget"]);
  });
  it("keeps disabled options so the list can explain them", () => {
    expect(filterChipOptions(options, [], "beds")[0]?.disabledReason).toBe("Admin only");
  });
  it("honours the limit", () => {
    expect(filterChipOptions(options, [], "", 2)).toHaveLength(2);
  });
});
