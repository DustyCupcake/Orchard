import type { community as communityTable, member as memberTable } from "@/db/schema";
import { isModuleEnabled } from "../modules";

type Member = typeof memberTable.$inferSelect;
type Community = typeof communityTable.$inferSelect;

export type StoredFilePurpose = "public_site";

// What each feature that stores files decides for itself. The store
// (./index.ts) knows how to keep bytes; it doesn't know who may add them or
// when they stop being needed, and shouldn't.
export type PurposeRule = {
  /** Who may upload a file for this purpose. */
  canUpload(actor: Member, community: Community): boolean;
  /** Whether an upload must carry the uploader's consent confirmation. */
  requiresConsent: boolean;
  /** The ids of this community's files the feature still uses. Everything
   *  else of this purpose is a candidate for clean-up. */
  referencedFileIds(communityId: string): Promise<Set<string>>;
  /** How long a file may sit unused before the clean-up job deletes it. */
  retentionDays: number;
};

export const PURPOSE_RULES: Record<StoredFilePurpose, PurposeRule> = {
  // docs/plans/public-site-plan.md §5: any member may upload while the
  // module is on, and a photo needs the uploader's consent confirmation.
  //
  // A file is in use while the site's draft or any of its versions names it,
  // so restoring an old version never finds its photos gone.
  public_site: {
    canUpload: (_actor, community) => isModuleEnabled(community, "public_site"),
    requiresConsent: true,
    referencedFileIds: async (communityId) => (await import("../public-site")).referencedSiteFileIds(communityId),
    retentionDays: 30,
  },
};

export function isStoredFilePurpose(value: string): value is StoredFilePurpose {
  return Object.prototype.hasOwnProperty.call(PURPOSE_RULES, value);
}
