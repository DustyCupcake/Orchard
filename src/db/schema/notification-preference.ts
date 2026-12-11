import { boolean, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { member } from "./member";

// What a member has *changed* about how they are told things, and nothing else.
// A row says "for this category, on this channel, I want it on (or off)"; no
// row means "whatever the catalogue's default is" (src/lib/notifications/
// catalogue.ts). Stored sparsely on purpose: adding a category needs no
// backfill, and changing a default moves everyone who never touched it, which
// is the intent. Saving the matrix deletes a row whenever the member's choice
// matches the default again, so a row always means a real departure from it.
// See docs/plans/push-notifications-plan.md (D4).
//
// `category` and `channel` are plain text, not enums: the catalogue is code and
// grows with it, and an unknown key left behind by a removed category is simply
// never read. Cascades with the member.
export const notificationPreference = pgTable(
  "notification_preference",
  {
    memberId: uuid("member_id")
      .notNull()
      .references(() => member.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
    // "push" | "email"
    channel: text("channel").notNull(),
    enabled: boolean("enabled").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.memberId, t.category, t.channel] })],
);
