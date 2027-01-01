// docs/plans/public-site-plan.md §3.2: the extra pages' addresses,
// /<prefix>/<slug>, where the community chooses the prefix. Next's routes
// are fixed when the app is built, so the prefix can't be a folder: the proxy
// (src/proxy.ts) rewrites /<prefix>/<slug> to the one internal route,
// /public-page/<slug>. This file is the rules, with no database, so the proxy
// and the tests can read them as they are.

export const DEFAULT_PAGES_PREFIX = "info";

/** 2 to 24 characters, lowercase letters, digits and hyphens, starting with a letter. Rules out a UUID and anything with a dot. */
export const PAGES_PREFIX = /^[a-z][a-z0-9-]{1,23}$/;

/**
 * Every first segment of a path the app itself answers. A prefix may not be
 * one of these, and the proxy never looks anything up for them, which is
 * nearly all traffic. tests/public-site-prefix.test.ts reads the folders under
 * src/app and src/app/(app) and fails if one is missing here.
 */
export const RESERVED_TOP_LEVEL_SEGMENTS: readonly string[] = [
  // src/app
  "admission", "api", "apply", "getting-started", "inquiry", "invite", "left", "login", "member-invite",
  "nomination-response", "pair", "privacy", "public-page", "public-site", "setup", "support", "welcome",
  // src/app/(app)
  "applications", "assemblies", "board", "budget", "calendar", "communication", "community", "community-check",
  "conflict-reports", "contribution", "coordination", "cycles", "dashboard", "documentation", "escalation",
  "feedback", "input-rounds", "invites", "kitchen", "manage-events", "members", "messages", "participation",
  "profile", "proposals", "propose", "questions", "recruitment", "schedule", "scheduling-polls", "settings",
  "shifts", "spatial-planning", "task-packs", "tasks", "voice",
  // Not folders: the event scope's keyword ([cycleScope]) and Next's own.
  "active", "_next",
];

const RESERVED = new Set(RESERVED_TOP_LEVEL_SEGMENTS);

export function isReservedSegment(segment: string): boolean {
  return RESERVED.has(segment);
}

/** Why a prefix can't be used, or null if it can. */
export function prefixProblem(prefix: string): string | null {
  if (!PAGES_PREFIX.test(prefix)) {
    return "Use 2 to 24 characters: lowercase letters, digits and hyphens, starting with a letter.";
  }
  if (isReservedSegment(prefix)) return `“${prefix}” is one of the app's own addresses. Choose another.`;
  return null;
}

// The page slug's shape (PAGE_SLUG in document.ts, repeated so the proxy
// doesn't load the site's document); anything else is left to 404.
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;

export type PrefixState = { prefix: string; previous: readonly string[] };

export type PrefixRoute = { kind: "page"; slug: string } | { kind: "redirect"; to: string };

/**
 * What the proxy does with a path: show an extra page, send an old prefix's
 * address to the current one, or leave it to the app (null). The app's own
 * segments always win, so a prefix that became reserved stops resolving
 * rather than taking an app route over.
 */
export function routeForPath(pathname: string, state: PrefixState): PrefixRoute | null {
  const segments = pathname.split("/").filter(Boolean);
  const first = segments[0];
  if (!first || isReservedSegment(first) || !PAGES_PREFIX.test(first)) return null;
  if (first === state.prefix) {
    return segments.length === 2 && SLUG.test(segments[1]) ? { kind: "page", slug: segments[1] } : null;
  }
  if (state.previous.includes(first) && !isReservedSegment(state.prefix)) {
    return { kind: "redirect", to: "/" + [state.prefix, ...segments.slice(1)].join("/") };
  }
  return null;
}

/** The request header the proxy sets on its rewrite, naming the slug. The proxy removes any a visitor sends. */
export const PUBLIC_PAGE_HEADER = "x-orchard-public-page";
