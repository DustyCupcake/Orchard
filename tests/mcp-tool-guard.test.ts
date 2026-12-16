import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import * as schema from "@/db/schema";
import { TOOLS } from "@/lib/mcp/registry";
import { AGENT_AREAS, AGENT_AREA_WRITES } from "@/lib/agents/areas";
import { createProposalInput } from "@/lib/proposals";
import { addTaskDependencyInput, createRequirementInput, createTaskInput, createTaskMilestoneInput, splitSubtaskInput, updateTaskInput } from "@/lib/tasks";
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

// ── scanners for the checks below. They take source text so they can be tried
// on bad examples as well as run over the tree.

type Import = { names: string[]; from: string };

/** Value imports (not `import type`, not `type X` members) with their module as an alias path. */
function importsWithNames(file: string, source: string): Import[] {
  const out: Import[] = [];
  for (const m of source.matchAll(/import\s+(type\s+)?\{([^}]*)\}\s+from\s+["']([^"']+)["']/g)) {
    if (m[1]) continue;
    const names = m[2]
      .split(",")
      .map((n) => n.trim())
      .filter((n) => n && !n.startsWith("type "))
      .map((n) => n.split(/\s+as\s+/)[0].trim());
    let from = m[3];
    if (from.startsWith(".")) {
      const abs = path.posix.normalize(path.posix.join(path.posix.dirname(file), from));
      from = abs.startsWith("src/") ? `@/${abs.slice(4)}` : abs;
    }
    out.push({ names, from });
  }
  return out;
}

/** Imports from the app's lib that are not the tool layer's own, nor errors: what a tool calls into. */
const libImports = (file: string, source: string) =>
  importsWithNames(file, source).filter(
    (i) => i.from.startsWith("@/lib/") && !i.from.startsWith("@/lib/agents/") && !i.from.startsWith("@/lib/mcp/") && i.from !== "@/lib/errors",
  );

const READ_NAME = /^(get|list|find|search|count|is|has|can|resolve|compute|format)[A-Z]/;
/**
 * Constants and error classes are not calls that change anything. Nor is
 * `holdsGrants`, the permissions overhaul's one authority predicate: an SQL
 * condition (a constant), which a read of the member's authority must use
 * rather than its own copy of the rule (src/lib/grant-pause.ts). Nor are
 * `effectiveTimeZone` and `effectiveCapacity`: pure functions of values already
 * read (which clock a time reads on; how many places a shift has), which the
 * Programme and Shifts pages use and a read must use rather than copy. Nor are
 * `attendanceForMeal` and `effectiveHeadCount` (pure), `loadAttendanceContext` (a read
 * of who is coming, for a count) and `publishedAskOf` (pure), which the Kitchen and
 * Budget pages use.
 */
const NOT_A_CALL = /^([A-Z][A-Z0-9_]+|[A-Z][A-Za-z]*Error|holdsGrants|effectiveTimeZone|effectiveCapacity|attendanceForMeal|effectiveHeadCount|loadAttendanceContext|publishedAskOf)$/;

/** What a read tool's code may not do: call a lib function that is not a read, write a table, or reach the writes. */
function readSideViolations(file: string, source: string): string[] {
  const bad: string[] = [];
  for (const imp of libImports(file, source)) {
    for (const name of imp.names) {
      if (!READ_NAME.test(name) && !NOT_A_CALL.test(name)) bad.push(`imports ${name} from ${imp.from}, which is not named as a read`);
    }
  }
  for (const imp of importsWithNames(file, source)) {
    if (imp.from.startsWith("@/lib/agents/writes")) bad.push(`imports the write wrappers (${imp.from})`);
  }
  if (directTableWrites(source).length > 0) bad.push("writes a table directly");
  return bad;
}

const directTableWrites = (source: string) =>
  [...source.matchAll(/\bdb\s*\.\s*(insert|update|delete|transaction|execute)\s*\(|\btx\s*\.\s*(insert|update|delete)\s*\(/g)].map((m) => m[0]);

/** Names the file imports from the lib that it calls, other than reads. */
function libCallNames(source: string, file = "src/lib/agents/writes/x.ts"): string[] {
  const names = libImports(file, source).flatMap((i) => i.names).filter((n) => !READ_NAME.test(n) && !NOT_A_CALL.test(n));
  return names.filter((n) => new RegExp(`\\b${n}\\s*\\(`).test(source.replace(/import[^;]*;/g, "")));
}

/** Every call text `name(...)` for the names above, with balanced parentheses. */
function libCalls(source: string, file?: string): { name: string; text: string }[] {
  const body = source.replace(/import[^;]*;/g, "");
  const out: { name: string; text: string }[] = [];
  for (const name of libCallNames(source, file)) {
    for (const m of body.matchAll(new RegExp(`\\b${name}\\s*\\(`, "g"))) {
      let depth = 0;
      let i = m.index! + m[0].length - 1;
      const start = i;
      for (; i < body.length; i++) {
        if (body[i] === "(") depth++;
        else if (body[i] === ")" && --depth === 0) break;
      }
      out.push({ name, text: body.slice(start, i + 1) });
    }
  }
  return out;
}

const unmarkedLibCalls = (source: string): string[] =>
  libCalls(source)
    .filter((c) => !/viaTokenId:\s*ctx\.token\.id/.test(c.text))
    .map((c) => c.name);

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

  // `meta` is the one area that skips the community's ticks and the token's
  // scopes (src/lib/agents/scope.ts): the meta tools are how an agent learns
  // what it can reach. That makes it the place a new tool is most tempting to
  // put and least safe to put without a thought, so the set is pinned. A tool
  // that wants to be here must be added to this list, in a change a reviewer
  // sees, with the reason; anything that reads an area's data belongs in that
  // area instead. The two below say only what the token may read
  // (src/lib/agents/reads/whoami.ts and describe.ts check each area they draw on).
  const META_TOOLS_AND_WHY: Record<string, string> = {
    whoami: "who this token is and what it can reach; every part drawn from an area is checked against that area",
    describe_community: "the community's name and the vocabulary of the areas the token can read, each part checked against its area",
  };

  it("the meta tools are exactly the ones on the list, each with a reason", () => {
    const metaNames = TOOLS.filter((t) => t.area === "meta").map((t) => t.name).sort();
    expect(metaNames).toEqual(Object.keys(META_TOOLS_AND_WHY).sort());
    for (const reason of Object.values(META_TOOLS_AND_WHY)) expect(reason.length).toBeGreaterThan(20);
  });

  it("a meta tool's handler checks the token's reach before it shows area data", () => {
    for (const file of ["src/lib/agents/reads/whoami.ts", "src/lib/agents/reads/describe.ts"]) {
      expect(read(file), file).toMatch(/canReadArea\(|reachableAreas\(/);
    }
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

// D6's other half. The verb on a tool is a declaration: nothing but these
// checks ties it to what the handler does. A tool declared as a read that
// writes would be callable in a read-only community with a read-only token, and
// clients auto-run read-only tools without asking, so a read tool is checked
// from the other side: what its code is able to call. (tests/mcp-read-tools-
// readonly.test.ts runs every read tool against a database and checks nothing
// in it changed.)
describe("a read tool reads", () => {
  const readFiles = [
    ...files("src/lib/agents/reads"),
    ...files("src/lib/mcp/tools").filter((f) => /\bdefineReadTool\(/.test(read(f))),
  ];

  it("scans the read side (guards against scanning nothing)", () => {
    expect(readFiles.map(rel)).toEqual(
      expect.arrayContaining(["src/lib/agents/reads/tasks.ts", "src/lib/agents/reads/whoami.ts", "src/lib/mcp/tools/tasks.ts", "src/lib/mcp/tools/meta.ts", "src/lib/agents/reads/calendar.ts", "src/lib/agents/reads/dashboard.ts", "src/lib/mcp/tools/calendar.ts", "src/lib/mcp/tools/dashboard.ts", "src/lib/agents/reads/programme.ts", "src/lib/agents/reads/shifts.ts", "src/lib/mcp/tools/programme.ts", "src/lib/mcp/tools/shifts.ts", "src/lib/agents/reads/kitchen.ts", "src/lib/agents/reads/budget.ts", "src/lib/mcp/tools/kitchen.ts", "src/lib/mcp/tools/budget.ts"]),
    );
  });

  it("nothing a read tool is built from calls a lib function that is not a read, writes a table, or reaches the writes", () => {
    const offenders = readFiles.flatMap((f) => readSideViolations(rel(f), read(f)).map((v) => `${rel(f)} ${v}`));
    expect(offenders).toEqual([]);
  });

  it("a file that defines read tools does not also define write tools", () => {
    for (const f of readFiles.filter((f) => f.includes("mcp/tools"))) expect(read(f), rel(f)).not.toMatch(/\bdefineWriteTool\(/);
  });

  it("the scan catches a read that writes, however it is declared", () => {
    const file = "src/lib/agents/reads/example.ts";
    expect(readSideViolations(file, 'import { createTask } from "@/lib/tasks/crud";')).toHaveLength(1);
    expect(readSideViolations(file, 'import { getTask, claimTask } from "@/lib/tasks/crud";')).toHaveLength(1);
    expect(readSideViolations(file, 'import { activateProposal as look } from "@/lib/proposals";')).toHaveLength(1);
    expect(readSideViolations(file, 'import { addComment } from "../../tasks/notes";')).toHaveLength(1); // a relative path is resolved first
    expect(readSideViolations(file, 'import { addComment } from "@/lib/tasks/notes";')).toHaveLength(1);
    expect(readSideViolations(file, 'import { addCommentForAgent } from "@/lib/agents/writes/tasks";')).toHaveLength(1);
    expect(readSideViolations(file, "await db.update(task).set({ title: 'x' });")).toHaveLength(1);
    expect(readSideViolations(file, "await db.transaction(async (tx) => {});")).toHaveLength(1);
    // Reads, errors, constants and types are fine.
    expect(
      readSideViolations(file, 'import { getTask, listTasks, searchThings } from "@/lib/tasks/crud";\nimport { AppError } from "@/lib/errors";\nimport type { createTask } from "@/lib/tasks/crud";\nawait db.select().from(task);'),
    ).toEqual([]);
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
    for (const needle of ["reloadAgentContext(", "reserveCall(", "agentAccess", "agentAreas", "reachableAreas("]) {
      expect(scope, needle).toContain(needle);
    }
    // The reserved verb is refused here, not left to a tool to remember.
    expect(scope).toMatch(/verb === "act"/);
  });

  it("the route admits a request only through Origin, then the bearer token, then the batch refusal, then the SDK", () => {
    const route = read("src/app/api/mcp/route.ts");
    const origin = route.indexOf("isOriginAllowed(");
    const auth = route.indexOf("authenticateAgentToken(");
    const batch = route.indexOf("isJsonRpcBatch(");
    const sdk = route.indexOf("mcpHandler.fetch(");
    expect(origin).toBeGreaterThan(-1);
    expect(auth).toBeGreaterThan(origin);
    expect(batch).toBeGreaterThan(auth);
    expect(sdk).toBeGreaterThan(batch);
  });

  it("the call that takes a slot against the limits does so in a transaction under a per-token lock", () => {
    const log = read("src/lib/agents/call-log.ts");
    expect(log).toMatch(/db\.transaction\(/);
    expect(log).toContain("pg_advisory_xact_lock");
    // And no count of the log is acted on outside that step.
    expect(log).not.toMatch(/export (async )?function isOverRateLimit/);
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
    expect(writes.map((t) => t.name).sort()).toEqual(
      ["add_comment", "add_dependency", "add_milestone", "add_requirement", "create_task", "plan_tasks", "propose_task", "remove_dependency", "split_subtask", "update_task"],
    );
  });

  it("none is reserved `act`, none is a meta tool, only remove_dependency is annotated destructive", () => {
    for (const t of writes) {
      expect(t.verb, t.name).toBe("write");
      expect(t.area, t.name).not.toBe("meta");
      expect(t.annotations.destructiveHint, t.name).toBe(t.name === "remove_dependency");
      expect(t.annotations.readOnlyHint, t.name).toBe(false);
    }
  });

  it("each sits in an area that says what writing there does (the token form offers nothing else)", () => {
    for (const t of writes) {
      expect(AGENT_AREA_WRITES[t.area as keyof typeof AGENT_AREA_WRITES], t.name).toBeTruthy();
    }
  });

  it("every write through the lib records which token made it (D4), whichever function it is", () => {
    // A write tool that created something without `viaTokenId` would be an
    // agent's work that looks like the member's own. This does not look for
    // two names: every call a write wrapper makes into the lib that is not a
    // read has to carry the mark, so a new write (createTask, say) cannot be
    // added without one. The scanner is itself tested below, on bad examples.
    let writeCalls = 0;
    for (const file of files("src/lib/agents/writes")) {
      const source = read(file);
      expect(unmarkedLibCalls(source), rel(file)).toEqual([]);
      expect(directTableWrites(source), `${rel(file)} writes a table itself instead of through the lib`).toEqual([]);
      writeCalls += libCalls(source).length;
    }
    expect(writeCalls).toBeGreaterThan(0);
  });

  it("the provenance scanner catches a write with no mark, a wrong mark, and a direct table write", () => {
    const head = 'import { createTask, getTask } from "@/lib/tasks/crud";\nimport { addComment } from "@/lib/tasks/notes";\n';
    expect(unmarkedLibCalls(`${head}await createTask(actor, input);`)).toEqual(["createTask"]);
    expect(unmarkedLibCalls(`${head}await addComment(a, id, i, { viaTokenId: "someone" });`)).toEqual(["addComment"]);
    expect(unmarkedLibCalls(`${head}await addComment(a, id, i, {\n  viaTokenId: ctx.token.id,\n});\nawait createTask(a, i, undefined);`)).toEqual(["createTask"]);
    expect(unmarkedLibCalls(`${head}await addComment(a, id, i, { viaTokenId: ctx.token.id });\nawait getTask(a, id);`)).toEqual([]);
    expect(directTableWrites("await db.update(task).set({ title })")).toHaveLength(1);
    expect(directTableWrites("await db.select().from(task)")).toEqual([]);
  });

  it("provenance cannot be claimed from a request body: it is not in the schemas the app parses", () => {
    for (const schema of [createProposalInput, addCommentInput]) {
      const parsed = schema.parse({ title: "t", body: "b", createdViaTokenId: "11111111-1111-4111-8111-111111111111", viaTokenId: "x" });
      expect(JSON.stringify(parsed)).not.toMatch(/via/i);
    }
  });

  // Plan §9 S4a: the task-writing functions take `viaTokenId` and `executor` in an
  // options argument, never in the schema a route parses, so a request body cannot
  // say which token made a task or hand the lib a transaction.
  it("provenance and the executor cannot be claimed from a request body for any task-writing input either", () => {
    const base = {
      branchId: "11111111-1111-4111-8111-111111111111",
      title: "t",
      effort: "one_off",
      effortMagnitude: {},
      type: "custom",
      value: { flag: "f" },
      label: "m",
      date: { type: "absolute", date: "2027-01-01" },
      dependsOnTaskId: "11111111-1111-4111-8111-111111111111",
    };
    const smuggled = { viaTokenId: "22222222-2222-4222-8222-222222222222", createdViaTokenId: "22222222-2222-4222-8222-222222222222", executor: {}, skipCurationGate: true };
    for (const [name, schema] of Object.entries({
      createTaskInput,
      updateTaskInput,
      splitSubtaskInput,
      createRequirementInput,
      createTaskMilestoneInput,
      addTaskDependencyInput,
    })) {
      const parsed = schema.parse({ ...base, ...smuggled });
      expect(JSON.stringify(parsed), name).not.toMatch(/via|executor|skipCurationGate/i);
    }
  });

  it("the token form's sentence for tasks:write says what writing now does, and keeps claiming out", () => {
    const sentence = AGENT_AREA_WRITES.tasks ?? "";
    expect(sentence).not.toMatch(/can't create, change/i);
    expect(sentence).toMatch(/create and change tasks/);
    expect(sentence).toMatch(/can't delete tasks, attach permissions to them, or claim, release or finish/);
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

  it("the task page marks a task an agent created, and an edit an agent made (S4a)", () => {
    const page = read("src/app/(app)/tasks/[id]/page.tsx");
    expect(page).toContain("Created by an agent");
    expect(page).toContain("viaAgentLabel");
  });
});
