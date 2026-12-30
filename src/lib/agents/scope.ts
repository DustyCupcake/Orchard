import { AppError, ForbiddenError } from "../errors";
import { reachableAreas, reloadAgentContext, AgentAuthError, type AgentContext } from "./auth";
import { AGENT_AREA_LABELS, type AgentArea, type AgentVerb } from "./areas";
import { reserveCall, type CallTracker } from "./call-log";

/** A tool's place in the permission model. `meta` tools need no area. */
export type ToolPlacement = { name: string; area: AgentArea | "meta"; verb: AgentVerb };

export class RateLimitedError extends AppError {
  constructor(reason: "minute" | "day" | "busy" = "minute") {
    super(
      reason === "day"
        ? "This member's connections have used their writes for the day, which they share. Older writes stop counting 24 hours after they were made; until then, ask the member to do it in Orchard."
        : reason === "busy"
          ? "This connection has too many calls waiting at once. Wait a moment and try again; nothing was changed."
          : "Too many calls in the last minute. Wait a moment and try again.",
      429,
    );
  }
}

/**
 * The one check every tool call passes before its handler runs, whatever its
 * verb (docs/plans/mcp-interface-plan.md D6). It re-reads the token, the
 * member and the community, so the answer is current rather than whatever the
 * HTTP request was admitted on, and then asks, in order:
 *
 *   - is the token still good, and the member still here (AgentAuthError);
 *   - is the call within the token's rate limit and, for a write, its daily
 *     budget. This *takes* the slot (call-log.ts reserveCall) rather than
 *     checking a count, so calls that arrive together cannot all pass;
 *   - does the community's ceiling allow the verb (read-only refuses writes);
 *   - has the community opened the area, and does its module exist;
 *   - does the token's own scope name `<area>:<verb>`.
 *
 * Each can only narrow. What the member's own authority allows is *not*
 * decided here: it is decided by the lib function the tool calls, which is the
 * same one the app uses (D1).
 *
 * Returns the freshly loaded context for the handler to use. `slot` is filled
 * in with the call's reserved log row as soon as one is taken, so the caller
 * can settle it whether or not a later check refuses the call.
 *
 * The meta tools pass the area checks below because they are how an agent
 * finds out what it can reach; what they *say* is cut to the areas it can
 * reach by the tools themselves (reads/whoami.ts, reads/describe.ts).
 */
export async function requireMcpScope(
  ctx: AgentContext,
  tool: ToolPlacement,
  slot: CallTracker = {},
): Promise<AgentContext> {
  const fresh = await reloadAgentContext(ctx.token.id);

  const taken = await reserveCall({
    tokenId: fresh.token.id,
    memberId: fresh.member.id,
    tool: tool.name,
    isWrite: tool.verb !== "read",
  });
  if (!taken.ok) {
    if (taken.reason !== "busy") slot.refusalLogged = true; // reserveCall wrote it, once a minute (a busy refusal took no slot and wrote nothing)
    throw new RateLimitedError(taken.reason);
  }
  slot.id = taken.slot.id;

  if (tool.area === "meta") return fresh;

  // Reserved (D3): no tool is registered under `act`, and if one ever were it
  // would not run until the slice that builds it lifts this.
  if (tool.verb === "act") throw new ForbiddenError("Agents can't take personal actions in this version");

  if (tool.verb === "write" && fresh.community.agentAccess !== "read_write") {
    throw new ForbiddenError("This community lets agents read but not write");
  }
  const reach = reachableAreas(fresh).get(tool.area);
  const label = AGENT_AREA_LABELS[tool.area];
  if (!fresh.community.agentAreas.includes(tool.area)) {
    throw new ForbiddenError(`This community hasn't opened ${label} to agents`);
  }
  if (!reach) {
    // Ticked but not reachable: its module is off, or this token was not
    // given the area.
    throw new ForbiddenError(`${label} isn't available to this token`);
  }
  if (!reach.has(tool.verb)) {
    throw new ForbiddenError(`This token doesn't have ${tool.verb} access to ${label}`);
  }
  return fresh;
}

export { AgentAuthError };
