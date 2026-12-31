// The notice a member sees, and ticks, when they create an agent token
// (docs/plans/mcp-interface-plan.md D13 point 3). A community can replace it
// with its own words in settings; null in `community.agent_notice` means this.
//
// The wording is the product owner's (approved 2026-12-30, plan §10): change it
// only with their say. It has to stay true of what agents can do, so a slice
// that lets them do more (AGENT_AREA_WRITES in ./areas) has to look at it again.
// The version only counts changes an Admin makes in settings, not a change to
// this constant.
export const DEFAULT_AGENT_NOTICE = [
  "Anything an agent reads through this connection leaves Orchard and goes to the AI service you connect it to. " +
    "That can include other members' names and what they have written. " +
    "Orchard can't control what that service does with it, or get it back.",
  "The agent can only see what you can see yourself, in the areas you choose. " +
    "If you also let it write, it can propose, create and change tasks and comment on them in your name, wherever you could. " +
    "It can't claim, finish or delete tasks. You answer for what it does.",
  "You can revoke the connection on your profile at any time. " +
    "That stops the agent, but it doesn't bring back what it has already read.",
].join("\n\n");

export function effectiveAgentNotice(community: { agentNotice: string | null }): string {
  const own = community.agentNotice?.trim();
  return own ? own : DEFAULT_AGENT_NOTICE;
}
