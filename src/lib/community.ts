import { db } from "@/db";
import { community } from "@/db/schema";

// Single-tenant deployment (see CONTRIBUTING.md's "Architecture"
// section) — exactly one Community per install. There's no setup UI
// yet (that's Phase 9), so the first request that needs a Community
// just creates the row.
//
// A community created here is a *founding* one (docs/plans/permissions-
// overhaul-plan.md §4, slice 8): curation starts CLOSED (no open rows, unlike
// every community that existed when migration 0139 ran), and
// `foundingBootstrap` makes its founder, the earliest member, stand in as
// admin and curator until someone holds those tasks (src/lib/founder.ts).
// The setup walkthrough at /setup creates the first tasks that hold them.
export async function getOrCreateCommunity() {
  const [existing] = await db.select().from(community).limit(1);
  if (existing) {
    return existing;
  }

  const [created] = await db
    .insert(community)
    .values({ name: process.env.COMMUNITY_NAME || "My Community", foundingBootstrap: true })
    .returning();
  return created;
}
