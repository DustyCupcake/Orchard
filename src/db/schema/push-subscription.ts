import { index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { member } from "./member";

// One row per browser-on-a-device that a member has agreed to be rung on:
// their phone's home-screen app, their laptop's Chrome, and so on. A member
// has several, which is why this is a table and not a column on `member`.
// See docs/plans/push-notifications-plan.md (D3).
//
// `endpoint` is a bearer capability. Whoever holds it and the two keys can
// push to that device, so it is never shown in the UI, never logged and never
// returned from an API (the device list shows `label` and dates; the browser
// recognises its own row by a short hash of the endpoint, see
// src/lib/notifications/push-subscriptions.ts). It is unique across the whole
// table, not per member: a browser hands the same subscription to whoever
// uses it next, so registering an existing endpoint moves it to the new
// member instead of keeping a copy for the old one.
//
// Cascades with the member: a push address for a person who no longer exists
// is only a way to reach a stranger's phone.
export const pushSubscription = pgTable(
  "push_subscription",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => member.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    // "iPhone · Home Screen app". Derived from the user agent, and only a
    // label: nothing reads it for a decision.
    label: text("label").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // The last time the push service accepted a message for this device.
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    // The last failure that was not "this subscription is gone", and how many
    // sends in a row have failed that way. Both reset on a success. They are
    // what lets the device list say "not reaching this device".
    lastError: text("last_error"),
    failureCount: integer("failure_count").notNull().default(0),
  },
  (t) => [index("push_subscription_member_idx").on(t.memberId)],
);
