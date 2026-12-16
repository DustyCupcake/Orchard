import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { community } from "./community";
import { member } from "./member";

// Connected agents (docs/plans/mcp-interface-plan.md §7).
//
// A row here is a member's own credential for an MCP client: not an account,
// not a role. It carries no authority of its own — what a call may do is the
// member's current authority, narrowed by `scopes`, narrowed again by the
// community's ceiling on community.agent_access/agent_areas (D1), all read at
// call time. Nothing here is a copy of any of them.
//
// Named for what it is rather than for the protocol (the plan's working name),
// so a later OAuth door can mint the same row.
export const agentToken = pgTable("agent_token", {
  id: uuid("id").primaryKey().defaultRandom(),
  communityId: uuid("community_id")
    .notNull()
    .references(() => community.id),
  // Cascade, deliberately: a token belongs to its member and means nothing
  // without them, and the removal check (src/lib/sign-in/remove-member.ts)
  // treats it as the member's own data. Leaving does not delete the row — it
  // revokes it in the same transaction (src/lib/members/leave.ts).
  memberId: uuid("member_id")
    .notNull()
    .references(() => member.id, { onDelete: "cascade" }),
  // The member's own name for it ("laptop Claude Code"). Shown to the Admin.
  label: text("label").notNull(),
  // HMAC of the raw token (src/lib/token.ts), exactly as a session's: a
  // database leak alone yields nothing usable. The raw value is shown once.
  tokenHash: text("token_hash").notNull().unique(),
  // The first few characters of the raw token, for telling one token from
  // another in a list. Not secret and not enough to use.
  prefix: text("prefix").notNull(),
  // `<area>:<verb>`, see src/lib/agents/areas.ts. Only ever narrows.
  scopes: text("scopes").array().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  // owner | admin | left. A reason rather than a member id: the Admin who
  // revoked it should not become a reason that member can never be removed.
  revokedBy: text("revoked_by"),
  // The community's notice version the member acknowledged when making this
  // token, or since (D13 point 3). A token whose version is below
  // community.agent_notice_required_version is paused until re-confirmed.
  acknowledgedNoticeVersion: integer("acknowledged_notice_version").notNull().default(0),
  // True for a token that already held `tasks:write` when direct task authoring
  // reached it (docs/plans/mcp-interface-plan.md D3, §10 Q7): its member is owed
  // one notification that the connection can now create and change tasks, and
  // the claim that clears this flag is what makes it one. Set once, by migration
  // 0148, for the tokens that existed then; never set by anything else, so a
  // token made later (whose form already said what it does) is never told.
  authoringNoticePending: boolean("authoring_notice_pending").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ok | forbidden (the token, the member, the ceiling or an area refused it) |
// invalid (the arguments were) | rate_limited | error (the tool failed).
export const mcpCallOutcomeEnum = pgEnum("mcp_call_outcome", ["ok", "forbidden", "invalid", "rate_limited", "error"]);

// What each tool call did, for the member who made it to read (D4) and for the
// rate limit (D12), which counts these rows rather than keeping a second store.
// Every call is logged, reads included: the plan's minimum was writes and
// refusals, but a limit needs a count of everything it limits. An Admin never
// reads another member's rows — no route returns them.
//
// Indexed on (token, time) because the rate limit's count runs on every call
// and this is the one table here that grows with use.
export const mcpCallLog = pgTable(
  "mcp_call_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tokenId: uuid("token_id")
      .notNull()
      .references(() => agentToken.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => member.id, { onDelete: "cascade" }),
    tool: text("tool").notNull(),
    isWrite: boolean("is_write").notNull().default(false),
    outcome: mcpCallOutcomeEnum("outcome").notNull(),
    // Bounded: the argument names and short scalar values, never member-written
    // text beyond a length cap (src/lib/agents/call-log.ts).
    summary: jsonb("summary"),
    // For the write tools that can be retried (create_task, plan_tasks): the
    // first call stores its result here under the client's key and a repeat
    // returns it. Unique per token while set (migration 0148), so two parallel
    // retries cannot both record it.
    idempotencyKey: text("idempotency_key"),
    result: jsonb("result"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("mcp_call_log_token_created_idx").on(t.tokenId, t.createdAt),
    uniqueIndex("mcp_call_log_token_idempotency_uidx")
      .on(t.tokenId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
  ],
);
