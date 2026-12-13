import type { z, ZodType } from "zod";
import type { AgentContext } from "../agents/auth";
import type { AgentArea, AgentVerb } from "../agents/areas";

// The tool registry's shape (docs/plans/mcp-interface-plan.md D5, D6).
//
// A tool is declared once, with where it sits in the permission model (an
// area and a verb) and what it takes (a zod schema), and is only ever run by
// executeTool (./execute.ts), which puts every call through requireMcpScope
// first. There is deliberately no other way to run one: the handler is not
// exported anywhere a route could reach, and tests/mcp-tool-guard.test.ts
// fails if that stops being true.

export type ToolAnnotations = {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
};

export type ToolSpec<S extends ZodType> = {
  /** snake_case, unique. What the model sees. */
  name: string;
  title: string;
  /** Says what it returns and, for anything member-written, that it is untrusted. */
  description: string;
  area: AgentArea | "meta";
  input: S;
  handler: (ctx: AgentContext, input: z.infer<S>) => Promise<unknown>;
};

export type ToolDef = {
  name: string;
  title: string;
  description: string;
  area: AgentArea | "meta";
  verb: AgentVerb;
  input: ZodType;
  annotations: ToolAnnotations;
  handler: (ctx: AgentContext, input: unknown) => Promise<unknown>;
  /** Set only by the two builders below, which is the point of them. */
  guarded: true;
};

/** A tool that only reads. Annotated read-only, so a client can let it run without asking. */
export function defineReadTool<S extends ZodType>(spec: ToolSpec<S>): ToolDef {
  return {
    ...spec,
    verb: "read",
    input: spec.input,
    handler: spec.handler as ToolDef["handler"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    guarded: true,
  };
}

/**
 * A tool that changes something. `write` shapes shared structures; `act` takes
 * a personal commitment in the member's name and is reserved (D3): requireMcpScope
 * refuses it whatever the token says. No area is `meta`: a meta tool cannot write.
 *
 * Not used by any tool in this version. It exists so the first write tool
 * (plan §9 S2) has nowhere to go but through the guard, and so the guard has
 * a shape to be tested against.
 */
export function defineWriteTool<S extends ZodType>(
  spec: Omit<ToolSpec<S>, "area"> & { area: AgentArea; verb: "write" | "act"; idempotent?: boolean; destructive?: boolean },
): ToolDef {
  const { verb, idempotent, destructive, ...rest } = spec;
  return {
    ...rest,
    verb,
    input: spec.input,
    handler: spec.handler as ToolDef["handler"],
    annotations: { readOnlyHint: false, destructiveHint: destructive ?? false, idempotentHint: idempotent ?? false, openWorldHint: false },
    guarded: true,
  };
}
