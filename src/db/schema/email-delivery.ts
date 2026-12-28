import { index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { admission } from "./admission";
import { community } from "./community";
import { member } from "./member";

// An email owed to one person about one thing (docs/plans/community-voice-plan.md
// §4.4, step E4). Written before the first attempt, so neither a mail provider
// that is down nor a restart in the middle loses it: src/lib/email/delivery.ts
// sends it and tries again a few times.
//
// It is not an outbox: what the email says is never stored, nor any link in it.
// The row holds the kind and the ids the kind is rebuilt from
// (src/lib/email/rebuild.ts), and nobody is shown the rows. A failure is told as
// a fact, that an email didn't arrive, to whoever it matters to.
export const emailDelivery = pgTable(
  "email_delivery",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    communityId: uuid("community_id")
      .notNull()
      .references(() => community.id),
    // An EmailKindId (src/lib/email/kinds.ts).
    kind: text("kind").notNull(),
    // Who it is to: a member, or a person still joining. The address is looked up
    // at each attempt, so a corrected one is used by the next.
    memberId: uuid("member_id").references(() => member.id, { onDelete: "cascade" }),
    arrivalId: uuid("arrival_id").references(() => admission.id, { onDelete: "cascade" }),
    // The ids and plain facts the kind needs. Never a token, a link or a text.
    params: jsonb("params").notNull().default({}),
    // pending: still to be sent, or being sent. dropped: no longer worth sending
    // (the question was answered, the event closed), or no mail provider is set up.
    status: text("status", { enum: ["pending", "sent", "failed", "dropped"] }).notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    // While an attempt runs this is when another may take over, in case the
    // process stopped in the middle.
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull(),
    settledAt: timestamp("settled_at", { withTimezone: true }),
    // Somebody has seen that it failed and dealt with it.
    dealtWithAt: timestamp("dealt_with_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("email_delivery_due_idx").on(t.status, t.nextAttemptAt),
    index("email_delivery_member_idx").on(t.memberId),
    index("email_delivery_arrival_idx").on(t.arrivalId),
  ],
);
