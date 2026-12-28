import type { Duty } from "./compute";

/**
 * Where a duty's list is. `cycleId` is the granting task's own event: the budget's
 * pages carry it in their address, the others follow the event switcher.
 */
export function dutyHref(duty: Duty, t: { id: string; cycleId: string | null }): string {
  const budget = t.cycleId ? `/${t.cycleId}/budget` : "/budget/fund";
  switch (duty) {
    case "programme_proposals":
      return "/schedule";
    case "kitchen_ideas":
      return "/kitchen?tab=suggestions";
    case "placement_changes":
      return "/spatial-planning";
    case "budget_proposals":
      return `${budget}/projects`;
    case "budget_entries":
      return `${budget}/money`;
    case "joining":
      return "/recruitment";
    case "shift_marks":
      return "/shifts";
    // On this task, or on one its coordination covers: the Dashboard lists both.
    case "join_requests":
      return "/dashboard";
  }
}
