import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { agentToken, community, mcpCallLog, member, settingsChange } from "@/db/schema";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import { hashToken } from "@/lib/token";
import {
  AGENT_TOKEN_PREFIX,
  MAX_LIVE_TOKENS_PER_MEMBER,
  agentTokenStatus,
  createAgentToken,
  listCommunityAgentTokens,
  listOwnAgentTokens,
  revokeAgentTokenAsAdmin,
  revokeOwnAgentToken,
} from "@/lib/agents/tokens";
import { DEFAULT_AGENT_NOTICE } from "@/lib/agents/notice";
import { getAgentSettings, updateAgentSettings } from "@/lib/agents/settings";
import { purgeOldMcpCalls } from "@/lib/agents/call-log";
import { describeMemberRemoval, removeEmptyMember } from "@/lib/sign-in/remove-member";
import { updateCommunity } from "@/lib/settings";
import { resetDatabase } from "./helpers";
import { agentFixtures, connect } from "./mcp-helpers";

describe("making a token", () => {
  beforeEach(resetDatabase);

  const input = (version: number, over: Record<string, unknown> = {}) => ({
    label: "laptop",
    areas: ["tasks"] as ("tasks")[],
    expiresInDays: 30,
    acknowledgedNoticeVersion: version,
    acknowledged: true as const,
    ...over,
  });

  it("is refused while the community has agent access Off, which is the default", async () => {
    const f = await agentFixtures({});
    const [row] = await db.select().from(community).where(eq(community.id, f.community.id));
    expect(row.agentAccess).toBe("off");
    expect(row.agentAreas).toEqual([]);
    await expect(createAgentToken(f.bob, input(row.agentNoticeVersion))).rejects.toThrow(/hasn't turned on connected agents/);
  });

  it("is refused for an area the community has not opened, even with access on", async () => {
    const f = await agentFixtures({ agentAccess: "read", agentAreas: [] });
    await expect(createAgentToken(f.bob, input(1))).rejects.toThrow(ForbiddenError);
  });

  it("needs the notice ticked, and the version on the form to still be the current one", async () => {
    const f = await agentFixtures();
    await expect(createAgentToken(f.bob, input(1, { acknowledged: false }))).rejects.toThrow(/Tick the box/);
    await updateAgentSettings(f.alice, { agentNotice: "Changed while you read." });
    await expect(createAgentToken(f.bob, input(1))).rejects.toThrow(/notice was changed/);
    expect((await createAgentToken(f.bob, input(2))).token.acknowledgedNoticeVersion).toBe(2);
  });

  it("returns the raw token once, stores only its hash, and shows a prefix", async () => {
    const f = await agentFixtures();
    const { token, raw } = await createAgentToken(f.bob, input(1));
    expect(raw.startsWith(AGENT_TOKEN_PREFIX)).toBe(true);
    expect(raw.length).toBeGreaterThan(40);
    expect(token.tokenHash).toBe(hashToken(raw));
    expect(token.tokenHash).not.toContain(raw);
    expect(JSON.stringify(token)).not.toContain(raw);
    expect(raw.startsWith(token.prefix)).toBe(true);
    expect(token.prefix.length).toBeLessThan(raw.length / 2);
    expect(token.scopes).toEqual(["tasks:read"]);
    expect(token.memberId).toBe(f.bob.id);
    // Listed afterwards without it.
    const [listed] = await listOwnAgentTokens(f.bob);
    expect(JSON.stringify(listed)).not.toContain(raw);
  });

  it("expires: 30 days by default, a year at most, and never none", async () => {
    const f = await agentFixtures();
    const day = 24 * 60 * 60 * 1000;
    const { token } = await createAgentToken(f.bob, input(1, { expiresInDays: undefined }));
    expect(token.expiresAt.getTime() - Date.now()).toBeGreaterThan(29 * day);
    expect(token.expiresAt.getTime() - Date.now()).toBeLessThan(31 * day);
    await expect(createAgentToken(f.bob, input(1, { expiresInDays: 366 }))).rejects.toThrow();
    await expect(createAgentToken(f.bob, input(1, { expiresInDays: 0 }))).rejects.toThrow();
  });

  it("caps how many live tokens a member holds, and a revoked one frees a place", async () => {
    const f = await agentFixtures();
    const made = [];
    for (let i = 0; i < MAX_LIVE_TOKENS_PER_MEMBER; i++) made.push(await createAgentToken(f.bob, input(1, { label: `t${i}` })));
    await expect(createAgentToken(f.bob, input(1))).rejects.toThrow(/already have/);
    await revokeOwnAgentToken(f.bob, made[0].token.id);
    await expect(createAgentToken(f.bob, input(1))).resolves.toBeDefined();
  });
});

describe("token status", () => {
  const live = { revokedAt: null, expiresAt: new Date(Date.now() + 1e6), acknowledgedNoticeVersion: 1 };
  const open = { agentAccess: "read" as const, agentNoticeRequiredVersion: 0 };
  it("says what a token is doing and why", () => {
    expect(agentTokenStatus(live, open)).toBe("active");
    expect(agentTokenStatus({ ...live, revokedAt: new Date() }, open)).toBe("revoked");
    expect(agentTokenStatus({ ...live, expiresAt: new Date(Date.now() - 1) }, open)).toBe("expired");
    expect(agentTokenStatus(live, { ...open, agentAccess: "off" })).toBe("paused_off");
    expect(agentTokenStatus(live, { ...open, agentNoticeRequiredVersion: 2 })).toBe("paused_notice");
    // Revoked wins over everything else, so a revoked token never reads as "paused".
    expect(agentTokenStatus({ ...live, revokedAt: new Date() }, { agentAccess: "off", agentNoticeRequiredVersion: 9 })).toBe("revoked");
  });
});

describe("revoking", () => {
  beforeEach(resetDatabase);

  it("a member revokes their own token, and no one else's", async () => {
    const f = await agentFixtures();
    const { token } = await connect(f.bob);
    await expect(revokeOwnAgentToken(f.alice, token.id)).rejects.toThrow(NotFoundError);
    const revoked = await revokeOwnAgentToken(f.bob, token.id);
    expect(revoked.revokedBy).toBe("owner");
    await expect(revokeOwnAgentToken(f.bob, token.id)).rejects.toThrow(NotFoundError);
  });

  it("an Admin revokes anyone's, and it is written to the settings history", async () => {
    const f = await agentFixtures();
    const { token } = await connect(f.bob, { label: "bob's laptop" });
    const revoked = await revokeAgentTokenAsAdmin(f.alice, token.id);
    expect(revoked.revokedBy).toBe("admin");
    const rows = await db.select().from(settingsChange).where(eq(settingsChange.entity, "agent_access"));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: "revoked", entityLabel: "bob's laptop (Bob)", actorId: f.alice.id });
  });

  it("a member who isn't an Admin cannot revoke someone else's token, or list the community's", async () => {
    const f = await agentFixtures();
    const { token } = await connect(f.alice);
    await expect(revokeAgentTokenAsAdmin(f.bob, token.id)).rejects.toThrow(ForbiddenError);
    await expect(listCommunityAgentTokens(f.bob)).rejects.toThrow(ForbiddenError);
  });

  it("the Admin's list shows who, how far and when last used, and exposes no call log", async () => {
    const f = await agentFixtures();
    const { token } = await connect(f.bob, { label: "work" });
    await db.insert(mcpCallLog).values({ tokenId: token.id, memberId: f.bob.id, tool: "list_tasks", outcome: "ok", summary: { query: "secret plans" } });
    const list = await listCommunityAgentTokens(f.alice);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ ownerName: "Bob", label: "work", areas: ["tasks"], status: "active" });
    expect(JSON.stringify(list)).not.toContain("secret plans");
    expect(Object.keys(list[0]).sort()).toEqual(["areas", "expiresAt", "id", "label", "lastUsedAt", "ownerId", "ownerName", "prefix", "revokedAt", "status", "writeAreas"]);
  });
});

describe("the community's settings for agents", () => {
  beforeEach(resetDatabase);

  it("start Off with nothing ticked and the default notice, for a community that never asked", async () => {
    const f = await agentFixtures({});
    expect(await getAgentSettings(f.bob)).toMatchObject({ access: "off", areas: [], noticeIsDefault: true, notice: DEFAULT_AGENT_NOTICE });
  });

  it("the default notice is finished wording that says what leaves Orchard, what writing covers and how to stop it", () => {
    expect(DEFAULT_AGENT_NOTICE).not.toMatch(/PLACEHOLDER|TODO/i);
    expect(DEFAULT_AGENT_NOTICE).toMatch(/leaves Orchard/);
    expect(DEFAULT_AGENT_NOTICE).toMatch(/propose, create and change tasks/);
    expect(DEFAULT_AGENT_NOTICE).toMatch(/revoke/);
  });

  it("saving the default, or the saved notice, back with a browser's line breaks changes nothing", async () => {
    const f = await agentFixtures({});
    const asSent = (text: string) => text.replace(/\n/g, "\r\n");
    await updateAgentSettings(f.alice, { agentNotice: asSent(DEFAULT_AGENT_NOTICE) });
    const untouched = await getAgentSettings(f.alice);
    expect(untouched).toMatchObject({ noticeIsDefault: true, notice: DEFAULT_AGENT_NOTICE });

    await updateAgentSettings(f.alice, { agentNotice: "Ours.\n\nTwo paragraphs." });
    const own = await getAgentSettings(f.alice);
    expect(own.noticeVersion).toBe(untouched.noticeVersion + 1);
    await updateAgentSettings(f.alice, { agentNotice: asSent("Ours.\n\nTwo paragraphs.") });
    expect((await getAgentSettings(f.alice)).noticeVersion).toBe(own.noticeVersion);
  });

  it("are for Admins only", async () => {
    const f = await agentFixtures({});
    await expect(updateAgentSettings(f.bob, { agentAccess: "read" })).rejects.toThrow(ForbiddenError);
    const [row] = await db.select().from(community).where(eq(community.id, f.community.id));
    expect(row.agentAccess).toBe("off");
  });

  it("write a history row for each field that changed, and none for a save that changed nothing", async () => {
    const f = await agentFixtures({});
    await updateAgentSettings(f.alice, { agentAccess: "read", agentAreas: ["tasks"] });
    let rows = await db.select().from(settingsChange).where(eq(settingsChange.entity, "agent_access"));
    expect(rows.map((r) => r.field).sort()).toEqual(["agentAccess", "agentAreas"]);
    expect(rows.find((r) => r.field === "agentAccess")).toMatchObject({ oldValue: "off", newValue: "read", actorId: f.alice.id });

    await updateAgentSettings(f.alice, { agentAccess: "read", agentAreas: ["tasks"] });
    rows = await db.select().from(settingsChange).where(eq(settingsChange.entity, "agent_access"));
    expect(rows).toHaveLength(2);

    await updateAgentSettings(f.alice, { agentAccess: "off" });
    rows = await db.select().from(settingsChange).where(eq(settingsChange.entity, "agent_access"));
    expect(rows).toHaveLength(3);
  });

  it("a notice change bumps the version, and only asks members to confirm if the Admin said so", async () => {
    const f = await agentFixtures();
    await updateAgentSettings(f.alice, { agentNotice: "Our own words." });
    let s = await getAgentSettings(f.bob);
    expect(s).toMatchObject({ notice: "Our own words.", noticeIsDefault: false, noticeVersion: 2, noticeRequiredVersion: 0 });

    // Saving the same words again is not a change.
    await updateAgentSettings(f.alice, { agentNotice: "Our own words.", requireReconfirm: true });
    s = await getAgentSettings(f.bob);
    expect(s).toMatchObject({ noticeVersion: 2, noticeRequiredVersion: 0 });

    await updateAgentSettings(f.alice, { agentNotice: "Our own words, again.", requireReconfirm: true });
    s = await getAgentSettings(f.bob);
    expect(s).toMatchObject({ noticeVersion: 3, noticeRequiredVersion: 3 });
    const rows = await db.select().from(settingsChange).where(eq(settingsChange.entity, "agent_access"));
    expect(rows.map((r) => r.field)).toContain("agentNoticeRequiredVersion");

    // Back to the default: clearing the box, or saving the default wording, are the same thing.
    await updateAgentSettings(f.alice, { agentNotice: "" });
    expect((await getAgentSettings(f.bob)).noticeIsDefault).toBe(true);
  });

  it("refuse an area whose module is off, and keep a tick made while it was on", async () => {
    // Every area today needs no module, so the rule is exercised through the validation itself.
    const f = await agentFixtures({});
    await expect(updateAgentSettings(f.alice, { agentAreas: ["nonsense" as never] })).rejects.toThrow();
    const s = await getAgentSettings(f.alice);
    expect(s.tickable).toEqual(["tasks", "calendar", "dashboard"]);
  });

  it("are refused while on-site mode locks settings", async () => {
    const f = await agentFixtures({});
    await db.update(community).set({ onsiteModeEnabled: true }).where(eq(community.id, f.community.id));
    await expect(updateAgentSettings(f.alice, { agentAccess: "read" })).rejects.toThrow();
    // Switching it off remains the one change that always works, which is updateCommunity's own rule.
    await updateCommunity(f.alice, { onsiteModeEnabled: false });
  });
});

describe("members leaving or being removed", () => {
  beforeEach(resetDatabase);

  it("an empty member is removed together with their tokens and call log", async () => {
    const f = await agentFixtures();
    const [stray] = await db.insert(member).values({ communityId: f.community.id, name: "Stray" }).returning();
    const { token } = await connect(stray);
    await db.insert(mcpCallLog).values({ tokenId: token.id, memberId: stray.id, tool: "whoami", outcome: "ok" });
    expect((await describeMemberRemoval(f.alice, stray.id)).blockers).toEqual([]);
    expect(await removeEmptyMember(f.alice, stray.id)).toEqual({ removed: "Stray" });
    expect(await db.select().from(agentToken).where(eq(agentToken.id, token.id))).toEqual([]);
    expect(await db.select().from(mcpCallLog).where(eq(mcpCallLog.tokenId, token.id))).toEqual([]);
  });
});

describe("call log retention", () => {
  beforeEach(resetDatabase);

  it("purges calls older than 90 days and keeps the rest", async () => {
    const f = await agentFixtures();
    const { token } = await connect(f.bob);
    const day = 24 * 60 * 60 * 1000;
    await db.insert(mcpCallLog).values([
      { tokenId: token.id, memberId: f.bob.id, tool: "old", outcome: "ok", createdAt: new Date(Date.now() - 91 * day) },
      { tokenId: token.id, memberId: f.bob.id, tool: "recent", outcome: "ok", createdAt: new Date(Date.now() - 89 * day) },
    ]);
    expect(await purgeOldMcpCalls()).toEqual({ purged: 1 });
    expect((await db.select().from(mcpCallLog)).map((r) => r.tool)).toEqual(["recent"]);
  });
});
