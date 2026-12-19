import { integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { community } from "./community";
import { member } from "./member";

// docs/plans/archive/existing-member-invites-plan.md — an administrator's personal,
// mailed invitation for somebody the community already knows. Nothing exists
// for the person until they use it: the member, the login identity and the
// sign-in provider's account are all made at redemption, never at send.
//
// Not a kind of `community_invite`, on purpose (plan D1): that table carries
// a lane, a cycle, the inviter's marks and a consent record, and a handful of
// readers would each need to learn to skip these rows.
//
// The token is stored HASHED (plan D3), unlike community_invite's plaintext
// one. Redeeming this link starts a session, which makes it a login
// credential, and this repo hashes those (magic links, sessions) so a copy of
// the database alone can't be used to sign in. The price is that a link can't
// be shown again; a resend makes a new one and the old one stops working.
export const existingMemberInvite = pgTable(
  "existing_member_invite",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    communityId: uuid("community_id")
      .notNull()
      .references(() => community.id),
    // The administrator who first sent it. A resend by somebody else doesn't
    // change this.
    createdBy: uuid("created_by")
      .notNull()
      .references(() => member.id),
    // Lower-cased. The address the link was mailed to and is bound to: the
    // account is made with exactly this one, so possession of the link is
    // possession of that inbox (plan D2).
    email: text("email").notNull(),
    // What the administrator called them, if they said. Prefills the
    // account-creation page; the person can change it.
    name: text("name"),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    // Null until a send succeeds. `lastSendError` says why the last attempt
    // didn't, for the administrator's list.
    lastSentAt: timestamp("last_sent_at", { withTimezone: true }),
    sendAttempts: integer("send_attempts").notNull().default(0),
    lastSendError: text("last_send_error"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    // Set by the atomic claim at redemption: of two simultaneous clicks, only
    // one gets it.
    redeemedAt: timestamp("redeemed_at", { withTimezone: true }),
    redeemedByMemberId: uuid("redeemed_by_member_id").references(() => member.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One open invitation per address (plan D11), enforced here so two
    // administrators sending at once can't both create one. An expired
    // invitation still occupies it — it is renewed by a resend, not
    // replaced — and only a redeemed or revoked one frees the address.
    uniqueIndex("existing_member_invite_open_email_uidx")
      .on(t.communityId, t.email)
      .where(sql`${t.redeemedAt} is null and ${t.revokedAt} is null`),
  ],
);
