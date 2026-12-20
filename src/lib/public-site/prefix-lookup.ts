import { db } from "@/db";
import { publicSite } from "@/db/schema/public-site";
import { DEFAULT_PAGES_PREFIX, type PrefixState } from "./prefix-rules";

// ─── for the proxy ───
//
// The proxy asks on every request whose first segment isn't the app's. One
// install is one community, so the state is the one row (or the default),
// kept in memory for 30 seconds, so a changed prefix takes up to that long to
// apply: the proxy is bundled apart from the server actions, so clearing the
// cache from a settings change reaches only that bundle's copy (tests, and
// pages in the same bundle), not the proxy's.

const CACHE_MS = 30_000;
let cached: { state: PrefixState; at: number } | null = null;

export function forgetPrefixState() {
  cached = null;
}

export async function currentPrefixState(): Promise<PrefixState> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.state;
  const [row] = await db.select({ prefix: publicSite.pagesPrefix, previous: publicSite.previousPrefixes }).from(publicSite).limit(1);
  const state = { prefix: row?.prefix ?? DEFAULT_PAGES_PREFIX, previous: row?.previous ?? [] };
  cached = { state, at: Date.now() };
  return state;
}
