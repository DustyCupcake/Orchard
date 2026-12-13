import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import * as schema from "@/db/schema";
import { TOOLS } from "@/lib/mcp/registry";
import { AGENT_AREAS, AGENT_AREA_WRITES } from "@/lib/agents/areas";
import { createProposalInput } from "@/lib/proposals";
import { addCommentInput } from "@/lib/tasks/notes";

// docs/plans/mcp-interface-plan.md D6: enforcement is structural, in the
// shape tests/api-write-guard.test.ts gives the View-as rule. "Remember to call
// the check" decays; these read the source and fail the build instead.
//
// No database: static checks of the source tree, plus the registry as loaded.

const read = (file: string) => readFileSync(file, "utf8");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return files(full);
    return /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}

const rel = (f: string) => f.split(path.sep).join("/");

describe("the tool registry", () => {
  it("finds the tools (guards against every check below passing on nothing)", () => {
    expect(TOOLS.length).toBeGreaterThanOrEqual(5);
  });

  it("every tool has a unique snake_case name, an area, a verb, a schema and annotations", () => {
    const names = new Set<string>();
    for (const t of TOOLS) {
      expect(t.name, t.name).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(names.has(t.name), `duplicate ${t.name}`).toBe(false);
      names.add(t.name);
      expect(["meta", ...AGENT_AREAS], t.name).toContain(t.area);
      expect(["read", "write", "act"], t.name).toContain(t.verb);
      expect(t.input, t.name).toBeDefined();
      expect(t.description.length, t.name).toBeGreaterThan(20);
      expect(typeof t.annotations.readOnlyHint, t.name).toBe("boolean");
    }
  });

  it("every tool is built by defineReadTool/defineWriteTool, which is what marks it guarded", () => {
    for (const t of TOOLS) expect(t.guarded, t.name).toBe(true);
  });

  it("a tool that is not read-only is annotated as such, and a read tool never is", () => {
    for (const t of TOOLS) expect(t.annotations.readOnlyHint, t.name).toBe(t.verb === "read");
  });

  it("a meta tool can only read", () => {
    for (const t of TOOLS.filter((t) => t.area === "meta")) expect(t.verb, t.name).toBe("read");
  });

  it("every tool defined in src/lib/mcp/tools is in the registry, and is defined with a builder", () => {
    const sources = files("src/lib/mcp/tools");
    expect(sources.length).toBeGreaterThan(0);
    let defined = 0;
    for (const file of sources) {
      const source = read(file);
      const builders = [...source.matchAll(/\bdefine(Read|Write)Tool\(/g)].length;
      defined += builders;
      // Nothing declares a tool by writing the object by hand.
      expect(source, rel(file)).not.toMatch(/\bguarded\s*:/);
    }
    expect(defined).toBe(TOOLS.length);
  });
});

describe("the guard cannot be bypassed", () => {
  const execute = read("src/lib/mcp/execute.ts");

  it("executeTool runs requireMcpScope before it ever calls a handler", () => {
    const scope = execute.indexOf("requireMcpScope(");
    const handler = execute.indexOf(".handler(");
    expect(scope).toBeGreaterThan(-1);
    expect(handler).toBeGreaterThan(scope);
  });

  it("no tool's handler is called from anywhere but executeTool", () => {
    const offenders = files("src")
      .filter((f) => rel(f) !== "src/lib/mcp/execute.ts")
      .filter((f) => /\.handler\(/.test(read(f)))
      .map(rel);
    expect(offenders).toEqual([]);
  });

  it("requireMcpScope checks the token afresh, the rate limit, the ceiling, the area and the token's own scope", () => {
    const scope = read("src/lib/agents/scope.ts");
    for (const needle of ["reloadAgentContext(", "isOverRateLimit(", "agentAccess", "agentAreas", "reachableAreas("]) {
      expect(scope, needle).toContain(needle);
    }
    // The reserved verb is refused here, not left to a tool to remember.
    expect(scope).toMatch(/verb === "act"/);
  });

  it("the route admits a request only through Origin, then the bearer token, then the SDK", () => {
    const route = read("src/app/api/mcp/route.ts");
    const origin = route.indexOf("isOriginAllowed(");
    const auth = route.indexOf("authenticateAgentToken(");
    const sdk = route.indexOf("mcpHandler.fetch(");
    expect(origin).toBeGreaterThan(-1);
    expect(auth).toBeGreaterThan(origin);
    expect(sdk).toBeGreaterThan(auth);
  });

  it("the MCP route reads no session cookie: no ambient authority from a browser tab", () => {
    for (const file of ["src/app/api/mcp/route.ts", ...files("src/lib/mcp"), ...files("src/lib/agents")].map(rel)) {
      const source = read(file);
      expect(source, file).not.toMatch(/from "next\/headers"/);
      expect(source, file).not.toMatch(/\bcookies\(/);
      expect(source, file).not.toMatch(/getCurrentMember|getCurrentSession|requireMember|requireWriteMember|SESSION_COOKIE/);
    }
  });

  it("the token is accepted on /api/mcp and nowhere else", () => {
    const users = files("src")
      .filter((f) => /authenticateAgentToken|reloadAgentContext|@\/lib\/mcp\//.test(read(f)))
      .map(rel)
      .filter((f) => !f.startsWith("src/lib/mcp/") && !f.startsWith("src/lib/agents/"))
      .sort();
    expect(users).toEqual(["src/app/api/mcp/route.ts"]);
    // And no other route even reads an Authorization header.
    const readers = files("src/app/api")
      .filter((f) => /["']authorization["']/i.test(read(f)))
      .map(rel);
    expect(readers).toEqual(["src/app/api/mcp/route.ts"]);
  });
});

// The never-exposed list (plan D7): what no tool may reach, however the
// community's settings are ticked. Not tools to leave out of the registry by
// habit, but modules the tool layer cannot import at all.
describe("the never-exposed list", () => {
  // Alias form; a prefix matches the module and everything under it.
  const FORBIDDEN_MODULES: Record<string, string> = {
    "@/lib/settings": "settings and settings history",
    "@/lib/permissions": "permission grants and open-module switches",
    "@/lib/permission-holds": "who held what authority",
    "@/lib/tier-requests": "tier confirmation",
    "@/lib/members": "member removal and edits",
    "@/lib/sign-in": "sign-in accounts and removal",
    "@/lib/view-as": "View-as",
    "@/lib/emergency-access": "emergency access",
    "@/lib/session": "sessions",
    "@/lib/magic-link": "sign-in links",
    "@/lib/token": "credentials",
    "@/lib/oidc": "single sign-on",
    "@/lib/zitadel": "single sign-on provisioning",
    "@/lib/profile-questions": "other members' profile answers",
    "@/lib/sensitive-data": "restricted answers",
    "@/lib/consent": "other members' consent",
    "@/lib/member-data": "member data",
    "@/lib/contact-methods": "contact details",
    "@/lib/conflict": "conflict reports",
    "@/lib/recruitment": "every Recruitment surface, including invites and admission",
    "@/lib/accompaniment": "accompaniment",
    "@/lib/accompaniment-access": "accompaniment",
    "@/lib/accompaniment-check-ins": "accompaniment",
    "@/lib/accompaniment-offers": "accompaniment",
  };

  // Tables whose rows are the most sensitive things in the schema. The tool
  // layer has no business naming them even through the schema import.
  const FORBIDDEN_TABLES = [
    "conflictReport",
    "profileAnswer",
    "profileAnswerRuleConsent",
    "sensitiveFieldAccessRule",
    "memberIdentity",
    "contactMethod",
    "magicLinkToken",
    "viewAsLog",
    "emergencyAccessLog",
    "tierRequest",
  ];

  // Everything a tool can import from: the tool layer itself and the reads and writes it calls.
  const SCANNED = [...files("src/lib/mcp"), ...files("src/lib/agents/reads"), ...files("src/lib/agents/writes")];

  const resolveSpecifier = (from: string, spec: string): string => {
    if (spec.startsWith("@/")) return spec;
    if (!spec.startsWith(".")) return spec;
    const abs = path.posix.normalize(path.posix.join(path.posix.dirname(rel(from)), spec));
    return abs.startsWith("src/") ? `@/${abs.slice(4)}` : abs;
  };

  const importsOf = (file: string): string[] => {
    const source = read(file);
    const specs = [...source.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]);
    return specs.map((s) => resolveSpecifier(file, s));
  };

  it("scans the tool layer (guards against scanning nothing)", () => {
    expect(SCANNED.length).toBeGreaterThan(8);
  });

  it("no forbidden module path is stale", () => {
    for (const spec of Object.keys(FORBIDDEN_MODULES)) {
      const p = `src/${spec.slice(2)}`;
      expect(existsSync(`${p}.ts`) || existsSync(p), `${spec} no longer exists; update the list`).toBe(true);
    }
    for (const t of FORBIDDEN_TABLES) expect(t in schema, `${t} is not a schema export`).toBe(true);
  });

  it("nothing in the tool layer imports a forbidden module", () => {
    const offenders: string[] = [];
    for (const file of SCANNED) {
      for (const spec of importsOf(file)) {
        for (const [forbidden, why] of Object.entries(FORBIDDEN_MODULES)) {
          if (spec === forbidden || spec.startsWith(`${forbidden}/`)) offenders.push(`${rel(file)} imports ${spec} (${why})`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("nothing in the tool layer names a restricted table", () => {
    const offenders: string[] = [];
    for (const file of SCANNED) {
      const source = read(file);
      for (const table of FORBIDDEN_TABLES) {
        if (new RegExp(`\\b${table}\\b`).test(source)) offenders.push(`${rel(file)} names ${table}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("the settings tab and token code are not importable by a tool either way round", () => {
    // The tools may import lib functions that read; they may not import the code that writes the ceiling or mints tokens.
    for (const file of SCANNED) {
      for (const spec of importsOf(file)) {
        expect(spec, rel(file)).not.toMatch(/@\/lib\/agents\/(settings|tokens)$/);
        expect(spec, rel(file)).not.toMatch(/@\/app\//);
      }
    }
  });
});

// Plan §9 S2: the first real write tools. What S1's guards pinned on
// stand-ins is pinned here on what is actually registered.
describe("the write tools", () => {
  const writes = TOOLS.filter((t) => t.verb !== "read");

  it("finds write tools (guards against every check below passing on nothing)", () => {
    expect(writes.map((t) => t.name).sort()).toEqual(["add_comment", "propose_task"]);
  });

  it("none is reserved `act`, none is a meta tool, none is annotated destructive", () => {
    for (const t of writes) {
      expect(t.verb, t.name).toBe("write");
      expect(t.area, t.name).not.toBe("meta");
      expect(t.annotations.destructiveHint, t.name).toBe(false);
      expect(t.annotations.readOnlyHint, t.name).toBe(false);
    }
  });

  it("each sits in an area that says what writing there does (the token form offers nothing else)", () => {
    for (const t of writes) {
      expect(AGENT_AREA_WRITES[t.area as keyof typeof AGENT_AREA_WRITES], t.name).toBeTruthy();
    }
  });

  it("every write through the lib records which token made it (D4)", () => {
    // A write tool that created something without `viaTokenId` would be an
    // agent's work that looks like the member's own. Count the calls against
    // the marks, so a new one cannot be added without one.
    let calls = 0;
    let marked = 0;
    for (const file of files("src/lib/agents/writes")) {
      const source = read(file);
      calls += [...source.matchAll(/await (createProposal|addComment)\(/g)].length;
      marked += [...source.matchAll(/viaTokenId:\s*ctx\.token\.id/g)].length;
    }
    expect(calls).toBeGreaterThan(0);
    expect(marked).toBe(calls);
  });

  it("provenance cannot be claimed from a request body: it is not in the schemas the app parses", () => {
    for (const schema of [createProposalInput, addCommentInput]) {
      const parsed = schema.parse({ title: "t", body: "b", createdViaTokenId: "11111111-1111-4111-8111-111111111111", viaTokenId: "x" });
      expect(JSON.stringify(parsed)).not.toMatch(/via/i);
    }
  });

  it("the tool layer reaches the writes only through the wrappers that add provenance", () => {
    for (const file of files("src/lib/mcp/tools")) {
      expect(read(file), rel(file)).not.toMatch(/@\/lib\/(proposals|tasks)/);
    }
  });

  it("the web UI shows which comments and proposals an agent wrote", () => {
    expect(read("src/app/(app)/tasks/[id]/page.tsx")).toContain("viaTokenLabel");
    expect(read("src/app/(app)/proposals/ProposalCard.tsx")).toContain("viaTokenLabel");
    expect(read("src/app/(app)/proposals/page.tsx")).toContain("listProposals");
  });
});
