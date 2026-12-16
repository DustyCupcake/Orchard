import { inArray } from "drizzle-orm";
import { db } from "@/db";
import { branch, cycle } from "@/db/schema";
import { resolveCurationReach } from "@/lib/curation";
import type { member as memberTable } from "@/db/schema";

type Member = typeof memberTable.$inferSelect;

// What the member's curation lets an agent do, in the shape whoami reports it
// (docs/plans/mcp-interface-plan.md §4, §9 S4a) and the token form reads out.
//
// It is the gate's own answer (src/lib/curation.ts resolveCurationReach, built
// from resolveCurationCoverage and isAdmin), not a copy of its rule. The
// founder's stand-in is community-wide coverage, so it reads as "everything",
// which is what it is. `open` is "curation is open to everyone here", which is
// also everything: it is reported separately because it is the state existing
// communities start in, and an agent and its member should be told that is why.
export type CurationSummary = {
  open: boolean;
  covers: "everything" | { branches: string[]; events: string[] };
  admin_fallback: boolean;
};

export async function resolveCurationSummary(member: Member): Promise<CurationSummary> {
  const { coverage, adminFallback } = await resolveCurationReach(member);
  if (coverage.open || coverage.communityWide) {
    return { open: coverage.open, covers: "everything", admin_fallback: adminFallback };
  }
  const [branches, events] = await Promise.all([
    coverage.branchIds.size > 0
      ? db.select({ name: branch.name }).from(branch).where(inArray(branch.id, [...coverage.branchIds]))
      : Promise.resolve([]),
    coverage.cycleIds.size > 0
      ? db.select({ name: cycle.name }).from(cycle).where(inArray(cycle.id, [...coverage.cycleIds]))
      : Promise.resolve([]),
  ]);
  return {
    open: false,
    covers: { branches: branches.map((b) => b.name).sort(), events: events.map((e) => e.name).sort() },
    admin_fallback: adminFallback,
  };
}

/**
 * The sentence for the token form: the member's current curation, read out, so
 * that ticking "write" is a choice made knowing what it lets an agent do
 * (D3, §9 S4a). Names are the community's own words and are shown as plain
 * text, never spliced into anything a model reads.
 */
export function describeCurationForMember(summary: CurationSummary): string {
  if (summary.open) {
    return "Curation is open to everyone in your community, so this also lets the agent create and change tasks anywhere.";
  }
  if (summary.covers === "everything") {
    return "You curate the whole community, so this also lets the agent create and change tasks anywhere.";
  }
  const parts: string[] = [];
  if (summary.covers.branches.length > 0) parts.push(summary.covers.branches.join(", "));
  if (summary.covers.events.length > 0) parts.push(`${summary.covers.events.join(", ")} (the whole event)`);
  if (parts.length > 0) {
    return `You curate ${parts.join(" and ")}, so this also lets the agent create and change tasks there.${
      summary.admin_fallback ? " You are also an Admin, whose curation reaches everywhere." : ""
    }`;
  }
  if (summary.admin_fallback) {
    return "You are an Admin, and Admins can curate anywhere, so this also lets the agent create and change tasks anywhere.";
  }
  return "You don't curate any part of the community right now, so this doesn't yet let the agent create or change tasks. It can still propose them.";
}
