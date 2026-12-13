// The transport spec requires a server to validate Origin, against DNS
// rebinding (docs/plans/mcp-interface-plan.md D2). A request with no Origin
// header is a command-line or desktop client, which is who this endpoint is
// for. A request that has one came from a browser page, and is allowed only if
// that page is Orchard's own origin or one the operator listed.
//
// Allowed: the origin of APP_URL when set, otherwise the request's own host;
// plus anything in MCP_ALLOWED_ORIGINS (comma-separated, for instance a local
// MCP Inspector in a browser).
export function isOriginAllowed(request: Request, env: Record<string, string | undefined> = process.env): boolean {
  const origin = request.headers.get("origin");
  if (origin === null) return true;

  const allowed = new Set<string>();
  const appUrl = env.APP_URL;
  if (appUrl) {
    try {
      allowed.add(new URL(appUrl).origin);
    } catch {
      // A malformed APP_URL allows nothing extra.
    }
  } else {
    const host = request.headers.get("host");
    if (host) {
      allowed.add(`http://${host}`);
      allowed.add(`https://${host}`);
    }
  }
  for (const entry of (env.MCP_ALLOWED_ORIGINS ?? "").split(",")) {
    const trimmed = entry.trim();
    if (trimmed) allowed.add(trimmed.replace(/\/+$/, ""));
  }
  return allowed.has(origin);
}
