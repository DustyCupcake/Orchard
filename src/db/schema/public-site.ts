import { boolean, pgTable, timestamp, uuid } from "drizzle-orm/pg-core";
import { community } from "./community";
import { member } from "./member";

// docs/plans/public-site-plan.md §4.4 and §6: what the public site keeps that
// isn't content. The content itself is the content document `site`
// (content-document.ts); this row is the switch that puts its published
// version on the internet. Slice D adds the extra-pages prefix here.
//
// A row is made the first time the site goes live. No row means not live.
export const publicSite = pgTable("public_site", {
  communityId: uuid("community_id")
    .primaryKey()
    .references(() => community.id),
  // Going live is its own confirmed step, apart from publishing (§6): the
  // first publish doesn't put anything on the internet.
  isLive: boolean("is_live").notNull().default(false),
  // Who last took the site live or offline, and when. The member is null only if they
  // member has since been removed from the database.
  liveChangedBy: uuid("live_changed_by").references(() => member.id, { onDelete: "set null" }),
  liveChangedAt: timestamp("live_changed_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type PublicSite = typeof publicSite.$inferSelect;
