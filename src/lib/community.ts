import { db } from "@/db";
import { community } from "@/db/schema";
import { openCurationForNewCommunity } from "./curation";

// Single-tenant deployment (see CONTRIBUTING.md's "Architecture"
// section) — exactly one Community per install. There's no setup UI
// yet (that's Phase 9), so the first request that needs a Community
// just creates the row.
export async function getOrCreateCommunity() {
  const [existing] = await db.select().from(community).limit(1);
  if (existing) {
    return existing;
  }

  const [created] = await db
    .insert(community)
    .values({ name: process.env.COMMUNITY_NAME || "My Community" })
    .returning();
  // Curation starts open, like every existing community, until the founding
  // setup walkthrough exists (docs/plans/permissions-overhaul-plan.md §4,
  // slice 8).
  await openCurationForNewCommunity(created.id);
  return created;
}
