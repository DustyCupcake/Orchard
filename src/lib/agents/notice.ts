// The notice a member sees, and ticks, when they create an agent token
// (docs/plans/mcp-interface-plan.md D13 point 3). A community can replace it
// with its own words in settings; null in `community.agent_notice` means this.
//
// TODO(product owner): THE WORDING BELOW IS A PLACEHOLDER. This is consent
// copy and wants the product owner's own words (plan §10, D13 choice (c)); it
// was written only so the form has something honest to show. It states the one
// fact the code cannot change, and nothing about the community's position.
// Replace it, and bump nothing: the version only counts changes an Admin makes
// in settings, not a change to this constant.
export const DEFAULT_AGENT_NOTICE =
  "[PLACEHOLDER WORDING, TO BE REPLACED BY THE PRODUCT OWNER] " +
  "Anything an agent reads through this connection leaves Orchard and is processed by whichever AI service you connected it to. " +
  "Orchard cannot see, limit or take it back once it has gone. " +
  "The agent can only see what you could see yourself, and only the areas ticked below. " +
  "You can revoke the connection on your profile at any time.";

export function effectiveAgentNotice(community: { agentNotice: string | null }): string {
  const own = community.agentNotice?.trim();
  return own ? own : DEFAULT_AGENT_NOTICE;
}
