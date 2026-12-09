// What goes inside a push, and the one rule about where a click may land.
//
// A push is a doorbell (docs/plans/push-notifications-plan.md): a title, a line
// of text, and a path to the page where the thing already lives. It carries no
// action and no data that exists only in the push. The text shows on a lock
// screen, so callers pass what they are happy for a bystander to read.

export const DEFAULT_CLICK_PATH = "/dashboard";

const MAX_TITLE = 80;
const MAX_BODY = 240;
const MAX_PATH = 500;

export type PushMessage = {
  title: string;
  body: string;
  // A path on this app, e.g. "/tasks/123". Anything else becomes the dashboard.
  url?: string | null;
  // Notifications with the same tag replace each other instead of stacking, so
  // a burst about one thing is one notification. It is also what stands in for
  // "don't ring if the app is in front": WebKit forces every push to show.
  tag?: string | null;
};

// Same-origin paths only. "//evil.example" and "/\evil.example" are
// protocol-relative in a browser, and `javascript:` or an absolute URL are not
// paths at all; every one of those falls back to the dashboard. public/sw.js
// applies the same rule again on click, because the worker must not trust what
// arrived over the network any more than the server trusts what a browser sent.
export function sanitizeClickPath(path: string | null | undefined): string {
  if (typeof path !== "string") return DEFAULT_CLICK_PATH;
  if (path.length === 0 || path.length > MAX_PATH) return DEFAULT_CLICK_PATH;
  if (!path.startsWith("/") || path.startsWith("//") || path.startsWith("/\\")) return DEFAULT_CLICK_PATH;
  if (/[\u0000-\u001f\u007f]/.test(path)) return DEFAULT_CLICK_PATH;
  return path;
}

function clip(text: string, max: number): string {
  const trimmed = text.trim();
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1).trimEnd()}…`;
}

// The wire form. Kept far under the ~4 KB a push service accepts.
export function buildPushPayload(message: PushMessage): string {
  return JSON.stringify({
    title: clip(message.title, MAX_TITLE) || "Notification",
    body: clip(message.body, MAX_BODY),
    url: sanitizeClickPath(message.url),
    ...(message.tag ? { tag: message.tag.slice(0, 64) } : {}),
  });
}
