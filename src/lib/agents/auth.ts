import { and, eq, isNull, lt, or } from "drizzle-orm";
import { db } from "@/db";
import { agentToken, community, member } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { hashToken } from "../token";
import { hasLeft } from "../members/leave";
import { AGENT_TOKEN_PREFIX } from "./tokens";
import { areasOpenToAgents, parseScope, type AgentArea, type AgentVerb } from "./areas";

type Member = typeof memberTable.$inferSelect;

// Who an MCP call is, and whether the community and the token still allow it
// (docs/plans/mcp-interface-plan.md D1, D2, D13). Everything here is read at
// call time. Nothing is cached on the token: a member who stops holding a task
// loses what it granted, a community that switches agents off stops every
// token at once, and neither needs anything to be deleted.

/** What a call carries once its token has been checked. */
export type AgentContext = {
  token: typeof agentToken.$inferSelect;
  member: Member;
  community: typeof community.$inferSelect;
  /** Set by executeTool: this call's own row in the call log, where a retried write keeps its result. */
  callId?: string;
};

export type AgentAuthCode =
  /** No token, or one we have never issued. Nothing to log against. */
  | "unauthorized"
  /** A token we issued, no longer good: revoked or expired. */
  | "invalid_token"
  /** A good token the community, the member's standing or the notice currently stops. */
  | "forbidden";

/**
 * A token was refused. `token` and `memberId` are set whenever the token was
 * one we issued, so the refusal can be written to that member's own log (D4:
 * refused calls of any kind).
 */
export class AgentAuthError extends Error {
  constructor(
    public code: AgentAuthCode,
    message: string,
    public refused?: { tokenId: string; memberId: string },
  ) {
    super(message);
  }

  get status() {
    return this.code === "forbidden" ? 403 : 401;
  }
}

/** The bearer value out of an Authorization header, or null. */
export function bearerToken(header: string | null): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return match ? match[1] : null;
}

type Loaded = {
  token: typeof agentToken.$inferSelect;
  member: Member;
  community: typeof community.$inferSelect;
};

async function validate(loaded: Loaded | undefined, now: Date): Promise<AgentContext> {
  if (!loaded) throw new AgentAuthError("unauthorized", "That token isn't recognised");
  const { token, member: owner, community: communityRow } = loaded;
  const refused = { tokenId: token.id, memberId: owner.id };

  if (token.revokedAt) throw new AgentAuthError("invalid_token", "This token was revoked", refused);
  if (token.expiresAt <= now) throw new AgentAuthError("invalid_token", "This token has expired. Make a new one on your Orchard profile.", refused);
  // Defence in depth: leaving revokes the token in the same transaction
  // (members/leave.ts), but a member who has left must never act whatever the
  // state of that row.
  if (hasLeft(owner)) throw new AgentAuthError("forbidden", "This member has left the community", refused);
  if (communityRow.agentAccess === "off") {
    throw new AgentAuthError("forbidden", "Connected agents are switched off in this community", refused);
  }
  if (token.acknowledgedNoticeVersion < communityRow.agentNoticeRequiredVersion) {
    throw new AgentAuthError(
      "forbidden",
      "The community changed its notice about connected agents. This token is paused until you confirm it again on your Orchard profile.",
      refused,
    );
  }
  return { token, member: owner, community: communityRow };
}

async function loadBy(where: ReturnType<typeof eq>): Promise<Loaded | undefined> {
  const [row] = await db
    .select({ token: agentToken, member, community })
    .from(agentToken)
    .innerJoin(member, eq(agentToken.memberId, member.id))
    .innerJoin(community, eq(agentToken.communityId, community.id))
    .where(where);
  return row;
}

/**
 * Check a raw bearer token. Throws AgentAuthError with the reason; otherwise
 * returns who is calling. Marks the token as used (at most once a minute, so
 * a busy agent doesn't make a write per call).
 */
export async function authenticateAgentToken(raw: string | null, now: Date = new Date()): Promise<AgentContext> {
  if (!raw || !raw.startsWith(AGENT_TOKEN_PREFIX)) {
    throw new AgentAuthError("unauthorized", "Send your Orchard token as a Bearer token");
  }
  const ctx = await validate(await loadBy(eq(agentToken.tokenHash, hashToken(raw))), now);
  const stale = new Date(now.getTime() - 60_000);
  await db
    .update(agentToken)
    .set({ lastUsedAt: now })
    .where(and(eq(agentToken.id, ctx.token.id), or(isNull(agentToken.lastUsedAt), lt(agentToken.lastUsedAt, stale))));
  return ctx;
}

/** The same checks again from the token's id: for the moment a tool is about to run. */
export async function reloadAgentContext(tokenId: string, now: Date = new Date()): Promise<AgentContext> {
  return validate(await loadBy(eq(agentToken.id, tokenId)), now);
}

/** The areas this call may reach right now, and with which verbs. */
export function reachableAreas(ctx: AgentContext): Map<AgentArea, Set<AgentVerb>> {
  const open = new Set<AgentArea>(areasOpenToAgents(ctx.community));
  const out = new Map<AgentArea, Set<AgentVerb>>();
  for (const scope of ctx.token.scopes) {
    const parsed = parseScope(scope);
    if (!parsed || !open.has(parsed.area)) continue;
    const verbs = out.get(parsed.area) ?? new Set<AgentVerb>();
    // The community's ceiling: read-only turns every write verb off whatever
    // the token was scoped for. `act` is reserved and never reachable in v1.
    if (parsed.verb === "read") verbs.add("read");
    else if (parsed.verb === "write" && ctx.community.agentAccess === "read_write") verbs.add("write");
    out.set(parsed.area, verbs);
  }
  return out;
}

/** Whether this call may read an area right now: ticked, module on, in the token's scopes. */
export function canReadArea(ctx: AgentContext, area: AgentArea): boolean {
  return reachableAreas(ctx).get(area)?.has("read") ?? false;
}
