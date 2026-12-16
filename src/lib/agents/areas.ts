import { isModuleEnabled, type ModuleKey } from "../modules";

// The areas an agent can be given (docs/plans/mcp-interface-plan.md D3, D7, D13).
//
// An area is a part of the app a token's scope can name and the community's
// checklist can open. Only the areas that have tools are listed: each of the
// module slices (plan §9 S3) adds its own here, in the same commit that adds
// its tools, so that an Admin is never offered a tick-box for something that
// does nothing and a member never holds a scope with no tool behind it.
export const AGENT_AREAS = ["tasks", "calendar", "dashboard", "programme", "shifts", "kitchen", "budget"] as const;
export type AgentArea = (typeof AGENT_AREAS)[number];

export const AGENT_AREA_LABELS: Record<AgentArea, string> = {
  tasks: "Tasks",
  calendar: "Calendar",
  dashboard: "Dashboard",
  programme: "Programme",
  shifts: "Shifts",
  kitchen: "Kitchen",
  budget: "Budget",
};

// One plain sentence on what reading the area lets an agent see, shown on the
// community's checklist and on the token form.
export const AGENT_AREA_READS: Record<AgentArea, string> = {
  tasks: "Task titles, descriptions, status, who holds them, requirements, milestones and what depends on what. Everything a member can already read on the board.",
  calendar:
    "The member's calendar: phase starts and ends, their own task milestones, their own calendar entries, input-round and assembly deadlines, scheduling polls, and the dates other areas the community has opened add. Never birthdays.",
  dashboard:
    "What is waiting on the member, as their Dashboard shows it: tasks they hold, check-ins due, join requests and nominations waiting on them, calendar invites and polls awaiting an answer. Items from an area that is not opened to agents are left out.",
  programme:
    "The Programme page: the published schedule, other members' open session proposals with interest counts, the member's own proposals, and, for the scheduling owner, the proposals awaiting review. Names behind interest are shown only where the page shows them.",
  shifts:
    "The Shifts page: upcoming shifts with capacity and who is signed up, the member's own sign-ups, and, for a shift manager, the placements waiting on them. Sign-ups are read only.",
  kitchen:
    "The Kitchen page: the menu and its meals with dishes, ingredients and head counts, the meal comments members have left, the member's own food suggestions and, for a kitchen holder, the suggestions waiting on them. Members' dietary needs and allergies are never included.",
  budget:
    "The Budget page for an event or the community's own budget: the plan by section, proposals with how many back them, the totals, the member's own expenses and payments, and for a shared budget the split. Other members' payments are shown only where the page shows them to the member.",
};

// One plain sentence on what *writing* in the area lets an agent do, or null
// when the area has no write tools yet. The token form offers a write tick only
// where this is set, so a token never holds a `write` scope nothing can use.
export const AGENT_AREA_WRITES: Record<AgentArea, string | null> = {
  tasks:
    "Propose tasks, comment on tasks, and create and change tasks wherever you could in Orchard, all in your name and marked as written by an agent. A proposal waits for a person to review it; a comment, a new task or a change to one appears at once. It can't delete tasks, attach permissions to them, or claim, release or finish them.",
  calendar: null,
  dashboard: null,
  programme: null,
  shifts: null,
  kitchen: null,
  budget: null,
};

// Areas that belong to a module the community can switch off. An area whose
// module is off is not reachable whatever the checklist says (D13 point 2:
// "limited to modules the community has enabled").
export const AGENT_AREA_MODULE: Record<AgentArea, ModuleKey | null> = {
  tasks: null,
  calendar: null,
  dashboard: null,
  programme: "event_scheduling",
  shifts: "shifts",
  kitchen: "kitchen",
  budget: "budget",
};

// read: fetch what the member could see. write: create or change shared
// structures. act: take personal commitments in the member's name — reserved
// and not exposed in v1 (D3), kept in the vocabulary so adding it later is a
// new slice and not a redesign.
export const AGENT_VERBS = ["read", "write", "act"] as const;
export type AgentVerb = (typeof AGENT_VERBS)[number];

export type AgentScope = `${AgentArea}:${AgentVerb}`;

export function scopeOf(area: AgentArea, verb: AgentVerb): AgentScope {
  return `${area}:${verb}`;
}

export function parseScope(scope: string): { area: AgentArea; verb: AgentVerb } | null {
  const [area, verb, ...rest] = scope.split(":");
  if (rest.length > 0) return null;
  if (!(AGENT_AREAS as readonly string[]).includes(area)) return null;
  if (!(AGENT_VERBS as readonly string[]).includes(verb)) return null;
  return { area: area as AgentArea, verb: verb as AgentVerb };
}

export function isAgentArea(value: string): value is AgentArea {
  return (AGENT_AREAS as readonly string[]).includes(value);
}

/** The areas the community has ticked that it also has the module for. */
export function areasOpenToAgents(community: { agentAreas: string[]; modulesEnabled: string[] }): AgentArea[] {
  return AGENT_AREAS.filter((area) => {
    if (!community.agentAreas.includes(area)) return false;
    const moduleKey = AGENT_AREA_MODULE[area];
    return moduleKey === null || isModuleEnabled(community, moduleKey);
  });
}

/** Every area the community could tick: those whose module is on. */
export function areasCommunityCouldOpen(community: { modulesEnabled: string[] }): AgentArea[] {
  return AGENT_AREAS.filter((area) => {
    const moduleKey = AGENT_AREA_MODULE[area];
    return moduleKey === null || isModuleEnabled(community, moduleKey);
  });
}
