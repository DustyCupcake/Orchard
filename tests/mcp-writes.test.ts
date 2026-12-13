import { beforeEach, describe, expect, it } from "vitest";
import { and, count, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { agentToken, community, mcpCallLog, task, taskComment, taskProposal } from "@/db/schema";
import { authenticateAgentToken } from "@/lib/agents/auth";
import { WRITE_CALLS_PER_MINUTE } from "@/lib/agents/call-log";
import { updateAgentSettings } from "@/lib/agents/settings";
import { createAgentToken, listCommunityAgentTokens } from "@/lib/agents/tokens";
import { ConfirmationRequiredError } from "@/lib/errors";
import { anonymiseMember } from "@/lib/members/leave";
import { defineWriteTool } from "@/lib/mcp/define";
import { executeTool } from "@/lib/mcp/execute";
import { NeedsHumanError } from "@/lib/mcp/result";
import { createProposal, listProposals } from "@/lib/proposals";
import { addComment, getTaskNotes, listComments } from "@/lib/tasks";
import { createFixtures, insertTask, resetDatabase } from "./helpers";
import { agentFixtures, callTool, connect } from "./mcp-helpers";

// docs/plans/mcp-interface-plan.md §9 S2: propose_task and add_comment, the
// first two writes, against a real database and through the real route. What
// each test pins is named in its title; the refusals come first because they
// are the point of the guard.

type Fixtures = Awaited<ReturnType<typeof agentFixtures>>;

const READ_WRITE = { agentAccess: "read_write" as const, agentAreas: ["tasks"] };

/** A token that was given write in tasks, for a community that has said Read and write. */
async function writer(f: Fixtures, owner = f.bob, label = "writing connection") {
  const [row] = await db.select().from(community).where(eq(community.id, owner.communityId));
  return createAgentToken(owner, {
    label,
    areas: ["tasks"],
    writeAreas: ["tasks"],
    expiresInDays: 30,
    acknowledgedNoticeVersion: row.agentNoticeVersion,
    acknowledged: true,
  });
}

const proposalCount = async () => (await db.select({ n: count() }).from(taskProposal))[0].n;
const commentCount = async () => (await db.select({ n: count() }).from(taskComment))[0].n;
const logFor = (tool: string) => db.select().from(mcpCallLog).where(eq(mcpCallLog.tool, tool));

describe("giving a token write", () => {
  beforeEach(resetDatabase);

  it("a token is read-only unless the member chose to give it write", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { token } = await connect(f.bob);
    expect(token.scopes).toEqual(["tasks:read"]);
  });

  it("write is a separate choice, and always brings read with it", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { token } = await writer(f);
    expect(token.scopes.sort()).toEqual(["tasks:read", "tasks:write"]);
  });

  it("a community that is Read-only will not issue a write token at all", async () => {
    const f = await agentFixtures({ agentAccess: "read", agentAreas: ["tasks"] });
    await expect(writer(f)).rejects.toThrow(/read but not write/);
    expect(await db.select().from(agentToken)).toHaveLength(0);
  });

  it("an Admin sees that a token may write, but still never what it did", async () => {
    const f = await agentFixtures(READ_WRITE);
    await writer(f);
    await connect(f.bob, { label: "read only" });
    const list = await listCommunityAgentTokens(f.alice);
    expect(list.find((t) => t.label === "writing connection")).toMatchObject({ areas: ["tasks"], writeAreas: ["tasks"] });
    expect(list.find((t) => t.label === "read only")).toMatchObject({ areas: ["tasks"], writeAreas: [] });
  });
});

describe("the write tools: what is refused", () => {
  beforeEach(resetDatabase);

  it("a read-only token (no write scope) is refused, in a community that allows writing, and nothing is created", async () => {
    const f = await agentFixtures(READ_WRITE);
    const t = await insertTask(f.community.id, f.branch.id, f.alice.id);
    const { raw } = await connect(f.bob);

    const proposed = await callTool(raw, "propose_task", { title: "Plant a tree" });
    expect(proposed.isError).toBe(true);
    expect(proposed.data.error).toMatch(/doesn't have write access/);
    const commented = await callTool(raw, "add_comment", { task_id: t.id, body: "hello" });
    expect(commented.isError).toBe(true);

    expect(await proposalCount()).toBe(0);
    expect(await commentCount()).toBe(0);
    const [log] = await logFor("propose_task");
    expect(log).toMatchObject({ isWrite: true, outcome: "forbidden" });
  });

  it("a community set to Read-only refuses a write even for a token that holds the scope", async () => {
    const f = await agentFixtures(READ_WRITE);
    const t = await insertTask(f.community.id, f.branch.id, f.alice.id);
    const { raw } = await writer(f);
    // The ceiling is read afresh on every call: the Admin lowers it after the token was made.
    await updateAgentSettings(f.alice, { agentAccess: "read" });

    const proposed = await callTool(raw, "propose_task", { title: "Plant a tree" });
    expect(proposed.isError).toBe(true);
    expect(proposed.data.error).toMatch(/read but not write/);
    expect((await callTool(raw, "add_comment", { task_id: t.id, body: "hello" })).isError).toBe(true);
    expect(await proposalCount()).toBe(0);
    expect(await commentCount()).toBe(0);
    expect((await logFor("add_comment"))[0]).toMatchObject({ isWrite: true, outcome: "forbidden" });

    // Reads still work, and switching back restores the writes, undeleted.
    expect((await callTool(raw, "list_tasks")).isError).toBe(false);
    await updateAgentSettings(f.alice, { agentAccess: "read_write" });
    expect((await callTool(raw, "propose_task", { title: "Plant a tree" })).isError).toBe(false);
    expect(await proposalCount()).toBe(1);
  });

  it("an area the Admin has not opened refuses a write for a token that holds the scope", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { raw } = await writer(f);
    await updateAgentSettings(f.alice, { agentAreas: [] });
    expect((await callTool(raw, "propose_task", { title: "Plant a tree" })).isError).toBe(true);
    expect(await proposalCount()).toBe(0);
  });

  it("a revoked or departed member's write token writes nothing", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { raw, token } = await writer(f);
    await db.update(agentToken).set({ revokedAt: new Date() }).where(eq(agentToken.id, token.id));
    expect((await callTool(raw, "propose_task", { title: "x" })).status).toBe(401);

    const g = await agentFixtures(READ_WRITE);
    const second = await writer(g);
    await anonymiseMember(g.bob, { keepName: false });
    expect((await callTool(second.raw, "propose_task", { title: "x" })).status).toBe(401);
    expect(await proposalCount()).toBe(0);
  });

  it("a member without the authority gets Forbidden from the lib, even with a write-scoped token", async () => {
    // Proposals and comments are open to every member in the app, so nothing in
    // them can refuse a member for lack of authority. The path is the guard's
    // all the same: a write tool whose lib function does check (here, the Admin
    // settings) must come back as a Forbidden result and a `forbidden` log row,
    // and must change nothing.
    const f = await agentFixtures(READ_WRITE);
    const { raw } = await writer(f);
    const ctx = await authenticateAgentToken(raw);
    const tool = defineWriteTool({
      name: "stand_in_admin_write",
      title: "s",
      description: "stands in for a write the member needs authority for",
      area: "tasks",
      verb: "write",
      input: z.object({}),
      handler: async (c) => updateAgentSettings(c.member, { agentAccess: "off" }),
    });
    const result = await executeTool(tool, ctx, {});
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0].text).code).toBe("forbidden");
    const [log] = await logFor("stand_in_admin_write");
    expect(log).toMatchObject({ isWrite: true, outcome: "forbidden", memberId: f.bob.id });
    const [row] = await db.select().from(community).where(eq(community.id, f.community.id));
    expect(row.agentAccess).toBe("read_write");

    // The same tool for the Admin, with the same kind of token, is allowed: it is the member's authority that decided.
    const adminToken = await writer(f, f.alice, "admin writer");
    const adminResult = await executeTool(tool, await authenticateAgentToken(adminToken.raw), {});
    expect(adminResult.isError).toBeUndefined();
  });

  it("a task in another community is not found, and nothing is written", async () => {
    const f = await agentFixtures(READ_WRITE);
    const other = await createFixtures();
    const foreign = await insertTask(other.community.id, other.branch.id, other.alice.id);
    const { raw } = await writer(f);
    const result = await callTool(raw, "add_comment", { task_id: foreign.id, body: "hello" });
    expect(result.isError).toBe(true);
    expect(result.data.code).toBe("not_found");
    expect(await commentCount()).toBe(0);
  });

  it("invalid arguments are refused and logged, and nothing is written", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { raw } = await writer(f);
    expect((await callTool(raw, "propose_task", { title: "   " })).data.code).toBe("invalid_arguments");
    expect((await callTool(raw, "propose_task", {})).data.code).toBe("invalid_arguments");
    expect((await callTool(raw, "add_comment", { task_id: "not-a-uuid", body: "x" })).data.code).toBe("invalid_arguments");
    expect((await callTool(raw, "propose_task", { title: "x", effort: "ongoing" })).isError).toBe(true);
    expect(await proposalCount()).toBe(0);
    expect((await logFor("propose_task")).map((l) => l.outcome)).toEqual(["invalid", "invalid", "invalid"]);
  });

  it("writes have a tighter rate limit than reads", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { raw, token } = await writer(f);
    await db.insert(mcpCallLog).values(
      Array.from({ length: WRITE_CALLS_PER_MINUTE }, () => ({ tokenId: token.id, memberId: f.bob.id, tool: "propose_task", isWrite: true, outcome: "ok" as const })),
    );
    const result = await callTool(raw, "propose_task", { title: "one too many" });
    expect(result.data.code).toBe("rate_limited");
    expect(await proposalCount()).toBe(0);
    // A read is counted separately and still goes through.
    expect((await callTool(raw, "list_tasks")).isError).toBe(false);
  });
});

describe("propose_task", () => {
  beforeEach(resetDatabase);

  it("makes a pending proposal in the member's name, records the token, and logs the write", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { raw, token } = await writer(f);
    const taskCount = async () => (await db.select({ n: count() }).from(task))[0].n;
    const before = await taskCount();

    const res = await callTool(raw, "propose_task", {
      title: "Build a compost corner",
      description: "x".repeat(200),
      branch: "fruit",
      effort: "one_off",
      duration: "half_day",
      tags: ["garden"],
      capacity: 2,
      critical: false,
      due_date: "2027-03-01",
    });
    expect(res.isError).toBe(false);
    expect(res.data.proposal).toMatchObject({ title: "Build a compost corner", status: "pending", via_agent: true });
    expect(res.data.proposal.url).toMatch(/\/proposals$/);

    const [row] = await db.select().from(taskProposal);
    expect(row).toMatchObject({
      submittedBy: f.bob.id,
      communityId: f.community.id,
      status: "pending",
      createdViaTokenId: token.id,
      suggestedBranchId: f.branch.id,
      suggestedEffort: "one_off",
      suggestedEffortMagnitude: { duration: "half_day" },
      suggestedTags: ["garden"],
      suggestedCapacity: 2,
      suggestedDueDate: "2027-03-01",
      wantsToClaim: false,
    });
    // A proposal is not a task.
    expect(await taskCount()).toBe(before);

    const [log] = await logFor("propose_task");
    expect(log).toMatchObject({ isWrite: true, outcome: "ok", tokenId: token.id, memberId: f.bob.id });
    // The log keeps what was asked, bounded: not the whole description.
    expect(JSON.stringify(log.summary)).not.toContain("x".repeat(100));
    expect((log.summary as Record<string, unknown>).title).toBe("Build a compost corner");
  });

  it("a person reviewing the queue is told which proposals an agent wrote, and by which connection", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { raw } = await writer(f, f.bob, "laptop Claude Code");
    await callTool(raw, "propose_task", { title: "By the agent" });
    await createProposal(f.bob, { title: "By hand" });

    const queue = await listProposals(f.alice);
    expect(queue.find((p) => p.title === "By the agent")?.viaTokenLabel).toBe("laptop Claude Code");
    expect(queue.find((p) => p.title === "By hand")?.viaTokenLabel).toBeNull();
  });

  it("the provenance survives the token being revoked", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { raw, token } = await writer(f, f.bob, "old laptop");
    await callTool(raw, "propose_task", { title: "By the agent" });
    await db.update(agentToken).set({ revokedAt: new Date(), revokedBy: "owner" }).where(eq(agentToken.id, token.id));
    expect((await listProposals(f.alice))[0].viaTokenLabel).toBe("old laptop");
  });

  it("goes through the lib's own validation and permissions: an event or branch must exist in this community", async () => {
    const f = await agentFixtures(READ_WRITE);
    const other = await createFixtures();
    const { raw } = await writer(f);
    const unknown = await callTool(raw, "propose_task", { title: "x", branch: "Nope" });
    expect(unknown.isError).toBe(true);
    expect(unknown.data.code).toBe("not_found");
    // Another community's branch, by its exact name and by its id, is no more reachable.
    const foreign = await callTool(raw, "propose_task", { title: "x", branch: other.branch.id });
    expect(foreign.isError).toBe(true);
    expect(await proposalCount()).toBe(0);
  });

  it("cannot claim for the member or name another member: those fields are not on the tool", async () => {
    const f = await agentFixtures(READ_WRITE);
    const { raw } = await writer(f);
    await callTool(raw, "propose_task", { title: "x", wantsToClaim: true, wants_to_claim: true, suggestedMemberId: f.alice.id });
    const [row] = await db.select().from(taskProposal);
    expect(row.wantsToClaim).toBe(false);
    expect(row.suggestedMemberId).toBeNull();
  });
});

describe("add_comment", () => {
  beforeEach(resetDatabase);

  it("posts the comment as the member, records the token, and logs the write", async () => {
    const f = await agentFixtures(READ_WRITE);
    const t = await insertTask(f.community.id, f.branch.id, f.alice.id);
    const { raw, token } = await writer(f, f.bob, "laptop Claude Code");

    const res = await callTool(raw, "add_comment", { task_id: t.id, body: "I can bring the ladder." });
    expect(res.isError).toBe(false);
    expect(res.data.comment).toMatchObject({ task_id: t.id, via_agent: true });

    const [row] = await db.select().from(taskComment);
    expect(row).toMatchObject({ taskId: t.id, memberId: f.bob.id, body: "I can bring the ladder.", createdViaTokenId: token.id });

    const [log] = await logFor("add_comment");
    expect(log).toMatchObject({ isWrite: true, outcome: "ok", tokenId: token.id, memberId: f.bob.id });
    expect((log.summary as Record<string, unknown>).task_id).toBe(t.id);
  });

  it("the thread tells a reader which comments an agent wrote; the member's own carry no mark", async () => {
    const f = await agentFixtures(READ_WRITE);
    const t = await insertTask(f.community.id, f.branch.id, f.alice.id);
    const { raw } = await writer(f, f.bob, "laptop Claude Code");
    await callTool(raw, "add_comment", { task_id: t.id, body: "From the agent" });
    await addComment(f.bob, t.id, { body: "By hand" });

    const { comments } = await getTaskNotes(f.alice, t.id);
    expect(comments.find((c) => c.body === "From the agent")?.viaTokenLabel).toBe("laptop Claude Code");
    expect(comments.find((c) => c.body === "By hand")?.viaTokenLabel).toBeNull();
    // The REST thread (listComments) carries the same column, and nothing the app's own forms send can set it.
    const rest = await listComments(f.alice, t.id);
    expect(rest.filter((c) => c.createdViaTokenId !== null)).toHaveLength(1);
  });

  it("the provenance survives the token being deleted: the comment stays", async () => {
    const f = await agentFixtures(READ_WRITE);
    const t = await insertTask(f.community.id, f.branch.id, f.alice.id);
    const { raw, token } = await writer(f);
    await callTool(raw, "add_comment", { task_id: t.id, body: "From the agent" });
    await db.delete(agentToken).where(eq(agentToken.id, token.id));
    const [row] = await db.select().from(taskComment).where(and(eq(taskComment.taskId, t.id)));
    expect(row.body).toBe("From the agent");
    expect(row.createdViaTokenId).toBeNull();
  });
});

describe("needs_human (D10)", () => {
  beforeEach(resetDatabase);

  it("a write that would need a person's confirmation in the app returns needs_human, not an error, and changes nothing", async () => {
    // Neither propose_task nor add_comment has a confirmation step in the app,
    // so this is shown on stand-ins that stop where the app's own confirmations
    // do (the 428 the lib throws for a self-assign, a cycle, an open module).
    const f = await agentFixtures(READ_WRITE);
    const { raw } = await writer(f);
    const ctx = await authenticateAgentToken(raw);

    const plain = defineWriteTool({
      name: "stand_in_confirm",
      title: "s",
      description: "stands in for a write the app asks about first",
      area: "tasks",
      verb: "write",
      input: z.object({}),
      handler: async () => {
        throw new ConfirmationRequiredError("You coordinate this task's scope: confirm before self-assigning it");
      },
    });
    const result = await executeTool(plain, ctx, {});
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toMatchObject({ needs_human: true, message: expect.stringContaining("confirm") });
    expect(result.structuredContent).not.toHaveProperty("url");

    const linked = defineWriteTool({
      name: "stand_in_confirm_link",
      title: "s",
      description: "stands in for a write the app asks about first",
      area: "tasks",
      verb: "write",
      input: z.object({}),
      handler: async () => {
        throw new NeedsHumanError("Confirm this on the task page", "https://example.test/tasks/abc");
      },
    });
    const linkedResult = await executeTool(linked, ctx, {});
    expect(linkedResult.structuredContent).toMatchObject({ needs_human: true, url: "https://example.test/tasks/abc" });

    // Both are logged as writes that were not refused. A client is told to ask a person; nothing was confirmed for them.
    expect((await logFor("stand_in_confirm"))[0]).toMatchObject({ isWrite: true, outcome: "ok" });
    expect((await logFor("stand_in_confirm_link"))[0]).toMatchObject({ isWrite: true, outcome: "ok" });
  });

  it("is still behind the guard: a read-only community gets a refusal, not a needs_human", async () => {
    const f = await agentFixtures({ agentAccess: "read", agentAreas: ["tasks"] });
    const { raw, token } = await connect(f.bob);
    await db.update(agentToken).set({ scopes: ["tasks:read", "tasks:write"] }).where(eq(agentToken.id, token.id));
    const ctx = await authenticateAgentToken(raw);
    const tool = defineWriteTool({
      name: "stand_in_confirm",
      title: "s",
      description: "stands in for a write the app asks about first",
      area: "tasks",
      verb: "write",
      input: z.object({}),
      handler: async () => {
        throw new ConfirmationRequiredError("confirm first");
      },
    });
    const result = await executeTool(tool, ctx, {});
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
  });
});
