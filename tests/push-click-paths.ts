// Shared by push-endpoints.test.ts (the server's rule) and push-service-worker.test.ts
// (the worker's copy of it), so the two rules cannot drift apart.
export const CLICK_PATH_CASES: [string, string | null | undefined, string][] = [
  ["an ordinary path", "/tasks/123", "/tasks/123"],
  ["a path with a query", "/shifts?week=3", "/shifts?week=3"],
  ["the root", "/", "/"],
  ["an absolute URL", "https://evil.example/phish", "/dashboard"],
  ["a protocol-relative URL", "//evil.example/phish", "/dashboard"],
  ["a backslash trick", "/\\evil.example", "/dashboard"],
  ["a javascript: URL", "javascript:alert(1)", "/dashboard"],
  ["a relative path", "tasks/123", "/dashboard"],
  ["a control character", "/tasks/\n123", "/dashboard"],
  ["an overlong path", `/${"a".repeat(600)}`, "/dashboard"],
  ["an empty string", "", "/dashboard"],
  ["null", null, "/dashboard"],
  ["undefined", undefined, "/dashboard"],
];

