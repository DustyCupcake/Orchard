import { eq } from "drizzle-orm";
import { db } from "@/db";
import { community, taskAssignment } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { createAgentToken } from "@/lib/agents/tokens";
import type { AgentArea } from "@/lib/agents/areas";
import { POST } from "@/app/api/mcp/route";
import { createFixtures, grantPermission, insertTask } from "./helpers";

type Member = typeof memberTable.$inferSelect;

/** The usual two members and a branch, with Alice a real Admin and Bob not. */
export async function agentFixtures(
  settings: Partial<typeof community.$inferInsert> = { agentAccess: "read", agentAreas: ["tasks"] },
) {
  const f = await createFixtures();
  const adminsTask = await insertTask(f.community.id, f.branch.id, f.alice.id, {
    title: "Admins",
    openness: "community_endorsed",
  });
  await grantPermission(f.community.id, "admin", adminsTask.id);
  await db.insert(taskAssignment).values({ taskId: adminsTask.id, memberId: f.alice.id });
  await db.update(community).set({ adminsEverClaimed: true, ...settings }).where(eq(community.id, f.community.id));
  return f;
}

export async function connect(owner: Member, opts: { label?: string; areas?: AgentArea[]; expiresInDays?: number } = {}) {
  const [row] = await db.select().from(community).where(eq(community.id, owner.communityId));
  return createAgentToken(owner, {
    label: opts.label ?? "test connection",
    areas: opts.areas ?? ["tasks"],
    expiresInDays: opts.expiresInDays ?? 30,
    acknowledgedNoticeVersion: row.agentNoticeVersion,
    acknowledged: true,
  });
}

/** The response body of a JSON-RPC call: the SDK frames it as one SSE `data:` line. */
function parseBody(text: string): unknown {
  const data = text.split("\n").find((l) => l.startsWith("data:"));
  if (data) return JSON.parse(data.slice(5).trim());
  return text ? JSON.parse(text) : null;
}

/** Call the real route handler with a real Request, as an MCP client would. */
export async function rpc(
  raw: string | null,
  method: string,
  params?: unknown,
  headers: Record<string, string> = {},
) {
  const response = await POST(
    new Request("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-06-18",
        ...(raw ? { authorization: `Bearer ${raw}` } : {}),
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  const text = await response.text();
  // Loosely typed on purpose: the tests read whatever shape the tool under test returns.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: response.status, headers: response.headers, body: parseBody(text) as any };
}

export async function callTool(raw: string, name: string, args: Record<string, unknown> = {}) {
  const res = await rpc(raw, "tools/call", { name, arguments: args });
  const result = res.body?.result;
  return {
    status: res.status,
    rpcError: res.body?.error,
    isError: Boolean(result?.isError),
    data: result?.structuredContent ?? (result?.content?.[0]?.text ? JSON.parse(result.content[0].text) : undefined),
  };
}

/** POST an exact body to the route, as a client that does not frame its own JSON-RPC. */
export async function rawPost(raw: string | null, body: string, headers: Record<string, string> = {}) {
  const response = await POST(
    new Request("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-06-18",
        ...(raw ? { authorization: `Bearer ${raw}` } : {}),
        ...headers,
      },
      body,
    }),
  );
  const text = await response.text();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: response.status, text, body: parseBody(text) as any };
}
