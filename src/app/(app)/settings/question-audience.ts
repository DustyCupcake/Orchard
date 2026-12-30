import type { profileQuestion, sensitiveFieldAccessRule } from "@/db/schema";
import { PERMISSION_MODULE_LABELS } from "@/lib/permissions";

export type Rule = typeof sensitiveFieldAccessRule.$inferSelect;
export type NameMaps = { ruleTaskNameById: Map<string, string>; tierNameById: Map<string, string> };

/** One rule, as the sentence an admin would say out loud.
 *
 *  Every branch falls back rather than asserting. The write side refuses a
 *  rule carrying two routes, but the database is editable by hand, and a
 *  broken row should be named rather than rendered as "undefined".
 */
export function ruleRoute(r: Rule, maps: NameMaps): string {
  if (r.unlockedByTaskId) {
    return `anyone holding “${maps.ruleTaskNameById.get(r.unlockedByTaskId) ?? "a task not in this community"}”`;
  }
  if (r.unlockedByTierId) {
    return `anyone in Tier “${maps.tierNameById.get(r.unlockedByTierId) ?? "—"}”`;
  }
  if (r.unlockedByGrantModuleKey) {
    return `anyone holding a ${PERMISSION_MODULE_LABELS[r.unlockedByGrantModuleKey]} grant`;
  }
  if (r.unlockedByAccompaniment) {
    return "the accompanier of whoever answered, for an answer they chose to share with them";
  }
  return "nobody — this rule has no unlock route";
}

/** Who can read this question. */
export function audienceLine(q: typeof profileQuestion.$inferSelect, ownRules: Rule[], maps: NameMaps) {
  if (!q.sensitive) {
    return "Readable by the whole community.";
  }
  if (ownRules.length === 0) {
    // A restricted question with no rule resolves to nobody-but-the-owner,
    // which reads as broken rather than as private unless it is said.
    return "Readable by the person who answered, and by whoever activates Emergency access on their page. Nobody else.";
  }
  return `Also readable by ${ownRules.map((r) => ruleRoute(r, maps)).join("; ")}.`;
}
