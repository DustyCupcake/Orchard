import { canReadArea, type AgentContext } from "../auth";
import { isAgentArea } from "../areas";

// docs/plans/mcp-interface-plan.md D13: the ticks bound everything an agent is
// told. Calendar and Dashboard are read layers over dates and obligations that
// belong to other areas (a milestone is a task's, a shift is Shifts', a budget
// deadline is Budget's), so each item is shown only if the area it comes from
// is ticked, open and in the token's scopes.
//
// An item names its source by area *name*, a string, and not by AgentArea,
// because the module slices (plan §9 S3) are built one at a time and this has
// to be written before some of them exist. A name that is not yet an area is
// not reachable, so such items stay out until the slice that adds the area (in
// src/lib/agents/areas.ts) lights them up with no further change here.
export type SourceArea = "tasks" | "programme" | "shifts" | "kitchen" | "budget";

export function canReadSource(ctx: AgentContext, source: SourceArea | null): boolean {
  if (source === null) return true;
  return isAgentArea(source) && canReadArea(ctx, source);
}
