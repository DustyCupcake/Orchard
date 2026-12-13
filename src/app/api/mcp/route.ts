import { NextResponse } from "next/server";
import { AgentAuthError, authenticateAgentToken, bearerToken } from "@/lib/agents/auth";
import { hasRecentRow, logMcpCall } from "@/lib/agents/call-log";
import { isOriginAllowed } from "@/lib/mcp/origin";
import { authInfoFor, mcpHandler } from "@/lib/mcp/server";

export const dynamic = "force-dynamic";

// The MCP endpoint (docs/plans/mcp-interface-plan.md D2, D11): stateless
// Streamable HTTP, one URL, a member's personal access token as the bearer.
//
// What is deliberately not here:
//   - no session cookie. This route never reads one, so a browser tab holding
//     a signed-in Orchard session has no authority here (no confused deputy, no
//     CSRF path), and View-as — which lives on a session — cannot be involved;
//   - no use of the token anywhere else. Every other route still takes only the
//     cookie, so adding this did not create a second, token-authenticated REST API;
//   - no write of any kind. What the tools can do is decided in src/lib/mcp.
//
// Order: Origin, then the bearer, then the SDK. Per-tool limits and scope are
// applied inside the SDK's call, by executeTool.

const RESOURCE = "Orchard MCP";

function refuse(status: number, message: string, challenge?: string) {
  return NextResponse.json(
    { error: message },
    { status, headers: challenge ? { "WWW-Authenticate": challenge } : undefined },
  );
}

export async function POST(request: Request) {
  if (!isOriginAllowed(request)) {
    return refuse(403, "This origin isn't allowed to use the MCP endpoint");
  }

  const raw = bearerToken(request.headers.get("authorization"));
  let ctx;
  try {
    ctx = await authenticateAgentToken(raw);
  } catch (err) {
    if (!(err instanceof AgentAuthError)) throw err;
    // A token we issued that was refused goes in its member's own log, once a
    // minute at most (D4: refused calls of any kind).
    if (err.refused) {
      try {
        if (!(await hasRecentRow(err.refused.tokenId, "forbidden"))) {
          await logMcpCall({ ...err.refused, tool: "(connect)", isWrite: false, outcome: "forbidden" });
        }
      } catch (logErr) {
        console.error("[mcp] could not write the call log", logErr);
      }
    }
    const challenge =
      err.code === "unauthorized"
        ? `Bearer realm="${RESOURCE}"`
        : err.code === "invalid_token"
          ? `Bearer realm="${RESOURCE}", error="invalid_token"`
          : undefined;
    return refuse(err.status, err.message, challenge);
  }

  return mcpHandler.fetch(request, { authInfo: authInfoFor(ctx, raw!) });
}

// Stateless: there is no session to resume (GET) or end (DELETE).
function notAllowed() {
  return NextResponse.json({ error: "Method not allowed" }, { status: 405, headers: { Allow: "POST" } });
}
export async function GET() {
  return notAllowed();
}
export async function DELETE() {
  return notAllowed();
}
