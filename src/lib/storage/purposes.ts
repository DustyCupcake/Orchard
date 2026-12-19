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
  // Slice A ships the store before the module exists, so the module key isn't
  // in MODULE_DEFINITIONS yet and no community can turn it on: uploads are
  // refused everywhere until slice B adds it. Likewise nothing references a
  // file until slice B adds drafts and versions, so this returns an empty set;
  // slice B replaces it with the ids its drafts and versions name.
  public_site: {
    canUpload: (_actor, community) => isModuleEnabled(community, "public_site"),
    requiresConsent: true,
    referencedFileIds: async () => new Set<string>(),
    retentionDays: 30,
  },
};

export function isStoredFilePurpose(value: string): value is StoredFilePurpose {
  return Object.prototype.hasOwnProperty.call(PURPOSE_RULES, value);
}
