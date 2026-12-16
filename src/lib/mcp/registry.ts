import type { ToolDef } from "./define";
import { calendarTools } from "./tools/calendar";
import { dashboardTools } from "./tools/dashboard";
import { budgetTools } from "./tools/budget";
import { kitchenTools } from "./tools/kitchen";
import { programmeTools } from "./tools/programme";
import { shiftsTools } from "./tools/shifts";
import { metaTools } from "./tools/meta";
import { taskTools } from "./tools/tasks";
import { taskAuthorTools } from "./tools/tasks-author";
import { taskWriteTools } from "./tools/tasks-write";

// Every tool the server can offer, in one list (docs/plans/mcp-interface-plan.md
// D5: an explicit registry, not a proxy of the REST routes). A tool that is not
// listed here does not exist, and tests/mcp-tool-guard.test.ts counts the
// definitions in src/lib/mcp/tools against this list so one cannot be left out
// of it, or defined some other way.
export const TOOLS: readonly ToolDef[] = [...metaTools, ...taskTools, ...taskWriteTools, ...taskAuthorTools, ...calendarTools, ...dashboardTools, ...programmeTools, ...shiftsTools, ...kitchenTools, ...budgetTools];

export function getTool(name: string): ToolDef | undefined {
  return TOOLS.find((t) => t.name === name);
}
