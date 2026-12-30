import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { AGENT_ACCESS_LEVELS, community } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { AppError, NotFoundError } from "../errors";
import { requireNotOnsiteLocked } from "../onsite-mode";
import { requireAdmins } from "../settings/admins";
import { recordSettingChanges } from "../settings/history";
import { AGENT_AREAS, areasCommunityCouldOpen } from "./areas";
import { DEFAULT_AGENT_NOTICE, effectiveAgentNotice } from "./notice";

type Member = typeof memberTable.$inferSelect;

// The Connected agents settings tab (docs/plans/mcp-interface-plan.md D13).
// Its own file and its own input rather than another set of fields on
// updateCommunityInput, because it is a different kind of setting: it is the
// ceiling on a credential, written to the history under its own entity, and
// it must stay out of the generic settings path that other tabs resubmit.

export const updateAgentSettingsInput = z.object({
  agentAccess: z.enum(AGENT_ACCESS_LEVELS).optional(),
  agentAreas: z.array(z.enum(AGENT_AREAS)).optional(),
  // The community's own words. Empty, or the shipped default unchanged, means
  // "use the default" (stored as null).
  agentNotice: z.string().max(4000, "The notice is too long — keep it under 4,000 characters").nullable().optional(),
  // Only means anything alongside a changed notice: it makes the new wording
  // something members must acknowledge again, pausing their tokens until they do.
  requireReconfirm: z.boolean().optional(),
});
export type UpdateAgentSettingsInput = z.infer<typeof updateAgentSettingsInput>;

export type AgentSettings = {
  access: (typeof AGENT_ACCESS_LEVELS)[number];
  /** What the Admin ticked. Includes an area whose module has since been switched off. */
  areas: string[];
  /** The areas that could be ticked now (module on). */
  tickable: readonly (typeof AGENT_AREAS)[number][];
  notice: string;
  /** True when the community has not written its own. */
  noticeIsDefault: boolean;
  noticeVersion: number;
  noticeRequiredVersion: number;
};

export function agentSettingsOf(row: typeof community.$inferSelect): AgentSettings {
  return {
    access: row.agentAccess,
    areas: row.agentAreas,
    tickable: areasCommunityCouldOpen(row),
    notice: effectiveAgentNotice(row),
    noticeIsDefault: !row.agentNotice?.trim(),
    noticeVersion: row.agentNoticeVersion,
    noticeRequiredVersion: row.agentNoticeRequiredVersion,
  };
}

export async function getAgentSettings(actor: Member): Promise<AgentSettings> {
  const [row] = await db.select().from(community).where(eq(community.id, actor.communityId));
  if (!row) throw new NotFoundError("Community not found");
  return agentSettingsOf(row);
}

/**
 * Admins change the community's stance on connected agents. Every change
 * lands in the settings history in the same transaction (the same rule every
 * other setting follows), so there is no change without its record.
 */
export async function updateAgentSettings(actor: Member, input: UpdateAgentSettingsInput) {
  await requireAdmins(actor);
  const [current] = await db.select().from(community).where(eq(community.id, actor.communityId));
  if (!current) throw new NotFoundError("Community not found");
  requireNotOnsiteLocked(current);

  const next: Partial<typeof community.$inferInsert> = {};
  if (input.agentAccess !== undefined) next.agentAccess = input.agentAccess;

  // An area can only be ticked if the community has the module for it.
  if (input.agentAreas) {
    const tickable = new Set<string>(areasCommunityCouldOpen(current));
    const bad = input.agentAreas.filter((a) => !tickable.has(a));
    if (bad.length > 0) throw new AppError(`The ${bad[0]} area isn't available: its module is switched off`);
    // Keep a tick the Admin already made for an area whose module is off at
    // the moment: the form can't show it, so it can't resubmit it, and
    // dropping it silently would lose the choice if the module comes back.
    const kept = current.agentAreas.filter((a) => !tickable.has(a));
    const ticked = new Set<string>([...input.agentAreas, ...kept]);
    next.agentAreas = [...AGENT_AREAS.filter((a) => ticked.has(a)), ...kept.filter((a) => !(AGENT_AREAS as readonly string[]).includes(a))];
  }

  const changes: Record<string, unknown> = { ...next };

  if (input.agentNotice !== undefined) {
    // A browser sends a textarea's line breaks as CRLF, which would make the
    // default, or the notice already saved, look like new words.
    const plain = (text: string | null | undefined) => (text ?? "").replace(/\r\n/g, "\n").trim();
    const trimmed = plain(input.agentNotice);
    // Saving the default wording back unchanged is "no notice of our own".
    const wanted = trimmed === "" || trimmed === DEFAULT_AGENT_NOTICE ? null : trimmed;
    if ((wanted ?? "") !== plain(current.agentNotice)) {
      const version = current.agentNoticeVersion + 1;
      next.agentNotice = wanted;
      next.agentNoticeVersion = version;
      changes.agentNotice = wanted;
      if (input.requireReconfirm) {
        next.agentNoticeRequiredVersion = version;
        changes.agentNoticeRequiredVersion = version;
      }
    }
  }

  if (Object.keys(next).length === 0) return current;

  return db.transaction(async (tx) => {
    const [updated] = await tx.update(community).set(next).where(eq(community.id, actor.communityId)).returning();
    await recordSettingChanges(tx, {
      actor,
      entity: "agent_access",
      action: "updated",
      entityId: actor.communityId,
      entityLabel: "Connected agents",
      current,
      changes,
    });
    return updated;
  });
}
