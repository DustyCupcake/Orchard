// What a tool hands back to the protocol. Structured content for clients that
// read it, the same JSON as text for the ones that only read content.

export type ToolResult = {
  content: { type: "text"; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

/** Over this many characters a result is refused rather than sent: the caller pays for tokens (D11). */
export const MAX_RESULT_CHARS = 200_000;

export function okResult(data: Record<string, unknown>): ToolResult {
  const text = JSON.stringify(data);
  if (text.length > MAX_RESULT_CHARS) {
    return errorResult("That result is too large to return. Ask for fewer items, or narrow the filters.", "too_large");
  }
  return { content: [{ type: "text", text }], structuredContent: data };
}

export function errorResult(message: string, code: string): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify({ error: message, code }) }], isError: true };
}

// docs/plans/mcp-interface-plan.md D10: "this needs you to confirm in the app"
// is an answer, not an exception, and a tool never confirms on anyone's behalf.
export function needsHumanResult(message: string, url?: string): ToolResult {
  const data = { needs_human: true, message, ...(url ? { url } : {}) };
  return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
}
