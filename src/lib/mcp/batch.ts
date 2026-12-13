// docs/plans/mcp-interface-plan.md D12. A JSON-RPC batch is a JSON array of
// calls in one request. The SDK's legacy stateless mode accepts up to 100 of
// them and dispatches them without waiting for each other, which would put 100
// tool calls in flight on one HTTP request. Nothing needs that: the
// 2025-06-18 transport removed batching, and the clients this is for send one
// call per request. So the route refuses an array outright.

/**
 * Whether the request body is a JSON array. Reads a copy, and never more than
 * `maxBytes` of it: a body over the cap is not looked at (the SDK refuses it
 * on size), so this cannot be made to hold a large body in memory.
 */
export async function isJsonRpcBatch(request: Request, maxBytes: number): Promise<boolean> {
  const copy = request.clone();
  if (!copy.body) return false;
  const reader = copy.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > maxBytes) return false;
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } finally {
    reader.cancel().catch(() => undefined);
  }
  // A JSON array starts with `[` after any whitespace; checking that is enough
  // and does not depend on the rest parsing.
  return /^\s*\[/.test(text);
}
