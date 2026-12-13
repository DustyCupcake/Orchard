import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { agentToken, community, member } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { AppError, ForbiddenError, NotFoundError } from "../errors";
import { requireAdmins } from "../settings/admins";
import { recordSettingChanges } from "../settings/history";
import { generateToken, hashToken } from "../token";
import { hasLeft } from "../members/leave";
import { AGENT_AREAS, AGENT_AREA_WRITES, AGENT_AREA_LABELS, areasOpenToAgents, parseScope, scopeOf, type AgentArea } from "./areas";

type Member = typeof memberTable.$inferSelect;
type AgentTokenRow = typeof agentToken.$inferSelect;
type CommunityRow = typeof community.$inferSelect;

// Personal access tokens for connected agents (docs/plans/mcp-interface-plan.md D2).
//
// A token is a member's own credential. It is accepted on /api/mcp and
// nowhere else, carries no authority of its own, and is stored only as the
// HMAC of its raw value, like a session. The raw value is returned once, by
// createAgentToken, and cannot be recovered afterwards.

/** Greppable, so a token pasted somewhere it shouldn't be is findable. */
export const AGENT_TOKEN_PREFIX = "orch_";
export const DEFAULT_TOKEN_DAYS = 30;
export const MAX_TOKEN_DAYS = 365;
/** A member's live tokens. A cap keeps the profile list and the Admin's readable. */
export const MAX_LIVE_TOKENS_PER_MEMBER = 10;

const DAY_MS = 24 * 60 * 60 * 1000;

export const createAgentTokenInput = z.object({
  label: z.string().trim().min(1, "Give the connection a name you will recognise").max(60, "Keep the name under 60 characters"),
  areas: z.array(z.enum(AGENT_AREAS)).min(1, "Choose at least one area for the agent to read"),
  // The areas the token may also write in (D3: writes are off unless chosen).
  // Each must be one of `areas`; writing always includes reading.
  writeAreas: z.array(z.enum(AGENT_AREAS)).default([]),
  expiresInDays: z.number().int().min(1).max(MAX_TOKEN_DAYS).default(DEFAULT_TOKEN_DAYS),
  // The version of the community's notice on the form the member ticked. It
  // must still be the current one, so nobody acknowledges wording that was
  // changed under them.
  acknowledgedNoticeVersion: z.number().int(),
  acknowledged: z.literal(true, { message: "Tick the box to confirm you have read the notice" }),
});
export type CreateAgentTokenInput = z.input<typeof createAgentTokenInput>;

export type AgentTokenStatus =
  /** Works now. */
  | "active"
  | "expired"
  | "revoked"
  /** Valid but waiting for the member to confirm the community's changed notice. */
  | "paused_notice"
  /** Valid but the community has agent access off. */
  | "paused_off";

export function agentTokenStatus(
  token: Pick<AgentTokenRow, "revokedAt" | "expiresAt" | "acknowledgedNoticeVersion">,
  communityRow: Pick<CommunityRow, "agentAccess" | "agentNoticeRequiredVersion">,
  now: Date = new Date(),
): AgentTokenStatus {
  if (token.revokedAt) return "revoked";
  if (token.expiresAt <= now) return "expired";
  if (communityRow.agentAccess === "off") return "paused_off";
  if (token.acknowledgedNoticeVersion < communityRow.agentNoticeRequiredVersion) return "paused_notice";
  return "active";
}

async function loadCommunity(communityId: string): Promise<CommunityRow> {
  const [row] = await db.select().from(community).where(eq(community.id, communityId));
  if (!row) throw new NotFoundError("Community not found");
  return row;
}

/**
 * Make a token. Returns the row and the raw value; the raw value is shown to
 * the member once and is not stored anywhere.
 *
 * Refused unless the community has turned agent access on and opened the
 * areas asked for (D13), and unless the member ticked the community's current
 * notice. The areas become `<area>:read` scopes, and `writeAreas` add
 * `<area>:write` ones, only where the community allows writing at all.
 */
export async function createAgentToken(actor: Member, rawInput: CreateAgentTokenInput) {
  const input = createAgentTokenInput.parse(rawInput);
  const communityRow = await loadCommunity(actor.communityId);

  if (hasLeft(actor)) throw new ForbiddenError("A member who has left can't connect an agent");
  if (communityRow.agentAccess === "off") {
    throw new ForbiddenError("This community hasn't turned on connected agents. An Admin can do that in Settings, under Connected agents.");
  }
  const open = new Set<AgentArea>(areasOpenToAgents(communityRow));
  const refused = input.areas.find((a) => !open.has(a));
  if (refused) throw new ForbiddenError(`This community hasn't opened the ${refused} area to agents`);
  const notInAreas = input.writeAreas.find((a) => !input.areas.includes(a));
  if (notInAreas) throw new AppError(`To let an agent write in ${AGENT_AREA_LABELS[notInAreas]} it has to be able to read there too`);
  for (const area of input.writeAreas) {
    if (!AGENT_AREA_WRITES[area]) throw new AppError(`Agents can't write in ${AGENT_AREA_LABELS[area]} yet`);
  }
  if (input.writeAreas.length > 0 && communityRow.agentAccess !== "read_write") {
    throw new ForbiddenError("This community lets agents read but not write. An Admin can change that in Settings, under Connected agents.");
  }
  if (input.acknowledgedNoticeVersion !== communityRow.agentNoticeVersion) {
    throw new AppError("The community's notice was changed while you were making this. Read it again and tick the box once more.", 409);
  }

  const live = await db
    .select({ id: agentToken.id })
    .from(agentToken)
    .where(and(eq(agentToken.memberId, actor.id), isNull(agentToken.revokedAt)));
  if (live.length >= MAX_LIVE_TOKENS_PER_MEMBER) {
    throw new AppError(`You already have ${MAX_LIVE_TOKENS_PER_MEMBER} connections. Revoke one you no longer use first.`, 409);
  }

  const secret = generateToken();
  const raw = `${AGENT_TOKEN_PREFIX}${secret}`;
  const [row] = await db
    .insert(agentToken)
    .values({
      communityId: actor.communityId,
      memberId: actor.id,
      label: input.label,
      tokenHash: hashToken(raw),
      prefix: `${AGENT_TOKEN_PREFIX}${secret.slice(0, 6)}`,
      scopes: [...input.areas.map((a) => scopeOf(a, "read")), ...input.writeAreas.map((a) => scopeOf(a, "write"))],
      expiresAt: new Date(Date.now() + input.expiresInDays * DAY_MS),
      acknowledgedNoticeVersion: communityRow.agentNoticeVersion,
    })
    .returning();
  return { token: row, raw };
}

export type OwnAgentToken = AgentTokenRow & { status: AgentTokenStatus };

/** The member's own tokens, newest first, with what each is doing right now. */
export async function listOwnAgentTokens(actor: Member): Promise<OwnAgentToken[]> {
  const communityRow = await loadCommunity(actor.communityId);
  const rows = await db
    .select()
    .from(agentToken)
    .where(eq(agentToken.memberId, actor.id))
    .orderBy(desc(agentToken.createdAt));
  const now = new Date();
  return rows.map((r) => ({ ...r, status: agentTokenStatus(r, communityRow, now) }));
}

/** A member revokes their own token. Revoked is final; make another to reconnect. */
export async function revokeOwnAgentToken(actor: Member, tokenId: string) {
  const [row] = await db
    .update(agentToken)
    .set({ revokedAt: new Date(), revokedBy: "owner" })
    .where(and(eq(agentToken.id, tokenId), eq(agentToken.memberId, actor.id), isNull(agentToken.revokedAt)))
    .returning();
  if (!row) throw new NotFoundError("Connection not found");
  return row;
}

export type CommunityAgentToken = {
  id: string;
  ownerId: string;
  ownerName: string;
  label: string;
  prefix: string;
  areas: AgentArea[];
  /** The areas it may also write in. Empty for a read-only token. */
  writeAreas: AgentArea[];
  lastUsedAt: Date | null;
  expiresAt: Date;
  revokedAt: Date | null;
  status: AgentTokenStatus;
};

/**
 * The Admin's list of connected agents: that they exist, whose, how far and
 * when last used (D4, D13 point 5). Deliberately has no way to read what an
 * agent did — the call log is the member's own and no function here returns
 * another member's.
 */
export async function listCommunityAgentTokens(actor: Member): Promise<CommunityAgentToken[]> {
  await requireAdmins(actor);
  const communityRow = await loadCommunity(actor.communityId);
  const rows = await db
    .select({ token: agentToken, ownerName: member.name })
    .from(agentToken)
    .innerJoin(member, eq(agentToken.memberId, member.id))
    .where(eq(agentToken.communityId, actor.communityId))
    .orderBy(desc(agentToken.createdAt));
  const now = new Date();
  return rows.map(({ token, ownerName }) => ({
    id: token.id,
    ownerId: token.memberId,
    ownerName,
    label: token.label,
    prefix: token.prefix,
    areas: [...new Set(token.scopes.flatMap((s) => {
      const parsed = parseScope(s);
      return parsed ? [parsed.area] : [];
    }))],
    writeAreas: token.scopes.flatMap((s) => {
      const parsed = parseScope(s);
      return parsed?.verb === "write" ? [parsed.area] : [];
    }),
    lastUsedAt: token.lastUsedAt,
    expiresAt: token.expiresAt,
    revokedAt: token.revokedAt,
    status: agentTokenStatus(token, communityRow, now),
  }));
}

/** An Admin revokes anyone's token (D4). Written to the settings history. */
export async function revokeAgentTokenAsAdmin(actor: Member, tokenId: string) {
  await requireAdmins(actor);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ token: agentToken, ownerName: member.name })
      .from(agentToken)
      .innerJoin(member, eq(agentToken.memberId, member.id))
      .where(and(eq(agentToken.id, tokenId), eq(agentToken.communityId, actor.communityId)));
    if (!row) throw new NotFoundError("Connection not found");
    if (row.token.revokedAt) return row.token;
    const [updated] = await tx
      .update(agentToken)
      .set({ revokedAt: new Date(), revokedBy: "admin" })
      .where(eq(agentToken.id, tokenId))
      .returning();
    await recordSettingChanges(tx, {
      actor,
      entity: "agent_access",
      action: "revoked",
      entityId: tokenId,
      entityLabel: `${row.token.label} (${row.ownerName})`,
      current: { token: "active" },
      changes: { token: "revoked" },
    });
    return updated;
  });
}

/**
 * The member says they have read the community's current notice, which
 * un-pauses every one of their tokens that was waiting on it (D13 point 3).
 */
export async function acknowledgeAgentNotice(actor: Member, version: number) {
  const communityRow = await loadCommunity(actor.communityId);
  if (version !== communityRow.agentNoticeVersion) {
    throw new AppError("The community's notice was changed while you were reading it. Read it again and confirm once more.", 409);
  }
  const rows = await db
    .update(agentToken)
    .set({ acknowledgedNoticeVersion: communityRow.agentNoticeVersion })
    .where(and(eq(agentToken.memberId, actor.id), isNull(agentToken.revokedAt)))
    .returning({ id: agentToken.id });
  return { confirmed: rows.length };
}
