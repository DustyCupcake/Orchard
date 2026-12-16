import { ZodError } from "zod";
import { AppError, ConfirmationRequiredError } from "../errors";
import { AgentAuthError, type AgentContext } from "../agents/auth";
import { hasRecentRow, logMcpCall, settleCall, type CallTracker, type McpCallOutcome } from "../agents/call-log";
import { QuotedNameError } from "../agents/reads/untrusted";
import { RateLimitedError, requireMcpScope } from "../agents/scope";
import type { ToolDef } from "./define";
import { errorResult, needsHumanResult, NeedsHumanError, okResult, type ToolResult } from "./result";

function issues(err: ZodError): string {
  return err.issues.map((i) => `${i.path.length ? `${i.path.join(".")}: ` : ""}${i.message}`).join("; ");
}

/**
 * Run one tool call. The only place a tool's handler is ever invoked, and so
 * the one place the guard has to be (docs/plans/mcp-interface-plan.md D6):
 * every call, whatever its verb, goes through requireMcpScope before the
 * handler, is logged whatever happens, and has its errors turned into results
 * a model can read.
 *
 * Order matters. Scope comes before the arguments are even looked at, so a
 * refused call learns nothing about the tool, and an invalid call has already
 * proved it was allowed to be made.
 */
export async function executeTool(def: ToolDef, ctx: AgentContext, rawArgs: unknown): Promise<ToolResult> {
  const isWrite = def.verb !== "read";
  let outcome: McpCallOutcome = "error";
  let tokenId = ctx.token.id;
  let memberId = ctx.member.id;
  let result: ToolResult;
  // Filled in by requireMcpScope once the call has taken its slot against the limits.
  const slot: CallTracker = {};

  try {
    const fresh = await requireMcpScope(ctx, def, slot);
    tokenId = fresh.token.id;
    memberId = fresh.member.id;

    const parsed = def.input.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      outcome = "invalid";
      result = errorResult(`Invalid arguments: ${issues(parsed.error)}`, "invalid_arguments");
    } else {
      const data = await def.handler({ ...fresh, callId: slot.id }, parsed.data);
      outcome = "ok";
      result = okResult(data as Record<string, unknown>);
    }
  } catch (err) {
    if (err instanceof RateLimitedError) {
      outcome = "rate_limited";
      result = errorResult(err.message, "rate_limited");
    } else if (err instanceof AgentAuthError) {
      outcome = "forbidden";
      if (err.refused) ({ tokenId, memberId } = err.refused);
      result = errorResult(err.message, "token_refused");
    } else if (err instanceof ConfirmationRequiredError) {
      // Nothing was changed and nothing was refused: the person is asked.
      outcome = "ok";
      result = needsHumanResult(err.message, err instanceof NeedsHumanError ? err.url : undefined);
    } else if (err instanceof ZodError) {
      outcome = "invalid";
      result = errorResult(`Invalid arguments: ${issues(err)}`, "invalid_arguments");
    } else if (err instanceof AppError) {
      outcome = err.status === 403 ? "forbidden" : err.status === 429 ? "rate_limited" : "invalid";
      result = errorResult(
        err.message,
        err.status === 403 ? "forbidden" : err.status === 404 ? "not_found" : err.status === 429 ? "rate_limited" : "rejected",
        // Names the community wrote, quoted back in the message: data, not instructions (D8).
        err instanceof QuotedNameError ? { untrusted: true, untrusted_fields: ["error"] } : {},
      );
    } else {
      console.error("[mcp] tool failed", def.name, err);
      outcome = "error";
      result = errorResult("Something went wrong on the server. Nothing was changed.", "internal_error");
    }
  }

  // Logging must never turn a result into a failure, and a limited caller is
  // recorded once a minute rather than on every refused call (D12).
  try {
    if (slot.id) {
      // A call that got a slot settles it: the row was written before the
      // handler ran, as `error`, and now says what happened. A call refused
      // for the limit gave its slot back by never taking one.
      await settleCall({ id: slot.id }, outcome, rawArgs);
    } else if (slot.refusalLogged) {
      // Refused for the limit: reserveCall wrote the row (once a minute).
    } else if (outcome !== "rate_limited" || !(await hasRecentRow(tokenId, "rate_limited"))) {
      await logMcpCall({ tokenId, memberId, tool: def.name, isWrite, outcome, input: rawArgs });
    }
  } catch (err) {
    console.error("[mcp] could not write the call log", err);
  }
  return result;
}
