import { integer, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { community } from "./community";
import { conflictReport } from "./conflict-report";
import { member } from "./member";
import { task } from "./task";

// Objections to a task holder — docs/plans/permissions-overhaul-plan.md §2.8
// (option E) and src/lib/tasks/objections.ts. A member objects either to the
// WORK ("not doing it", "not a good fit") or to CONDUCT or safety, and the two
// kinds go to different places.
export const holderObjectionKindEnum = pgEnum("holder_objection_kind", ["work", "conduct"]);

export const holderObjectionStatusEnum = pgEnum("holder_objection_status", ["open", "resolved", "withdrawn"]);

// Where it went. `round` is the work route (an endorsement round on the task);
// the other three are the conduct route, in the order they are tried: the
// conflict team, then the recruitment mediation body, then admins.
export const holderObjectionRouteEnum = pgEnum("holder_objection_route", [
  "round",
  "conflict_team",
  "mediation",
  "admins",
]);

// How it ended, set when status becomes `resolved`.
export const holderObjectionOutcomeEnum = pgEnum("holder_objection_outcome", [
  // A work objection: the holder was endorsed again in the round and continues.
  "answered_by_round",
  // A work objection: the holder was not endorsed and became outgoing.
  "holder_replaced",
  // The holder let go of the task before the round closed.
  "holder_left",
  // A conduct objection settled by whoever handled it.
  "handled",
]);

// A round of endorsement opened on a task because enough work objections were
// raised against its holder(s). It is a ONE-OFF round: it does not change the
// task's openness (a task need not be `community_endorsed` to have one), and it
// carries its own window and threshold. Candidacies in it are browse_interest
// rows with objection_round_id set; the holder stands automatically.
export const objectionRound = pgTable("objection_round", {
  id: uuid("id").primaryKey().defaultRandom(),
  communityId: uuid("community_id")
    .notNull()
    .references(() => community.id),
  taskId: uuid("task_id")
    .notNull()
    .references(() => task.id),
  openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
  closesAt: timestamp("closes_at", { withTimezone: true }).notNull(),
  // Endorsements a candidate (the holder included) needs, fixed when it opens.
  threshold: integer("threshold").notNull(),
  closedAt: timestamp("closed_at", { withTimezone: true }),
});

export const holderObjection = pgTable("holder_objection", {
  id: uuid("id").primaryKey().defaultRandom(),
  communityId: uuid("community_id")
    .notNull()
    .references(() => community.id),
  taskId: uuid("task_id")
    .notNull()
    .references(() => task.id),
  holderMemberId: uuid("holder_member_id")
    .notNull()
    .references(() => member.id),
  // The shield at rest, like community_check_concern.raised_by_id: only the
  // objector and whoever settles the objection ever read it. The holder never
  // does (see canSeeObjector in src/lib/tasks/objections.ts).
  raisedBy: uuid("raised_by")
    .notNull()
    .references(() => member.id),
  kind: holderObjectionKindEnum("kind").notNull(),
  reason: text("reason").notNull(),
  raisedAt: timestamp("raised_at", { withTimezone: true }).notNull().defaultNow(),
  status: holderObjectionStatusEnum("status").notNull().default("open"),
  routedTo: holderObjectionRouteEnum("routed_to").notNull(),
  // The conduct route through the conflict team files an ordinary conflict
  // report (with the holder excluded from it) and links it here.
  conflictReportId: uuid("conflict_report_id").references(() => conflictReport.id),
  roundId: uuid("round_id").references(() => objectionRound.id),
  outcome: holderObjectionOutcomeEnum("outcome"),
  resolution: text("resolution"),
  resolvedBy: uuid("resolved_by").references(() => member.id),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  // The grant pause a handler put on the holder because of this objection
  // (the live state is on task_assignment.grants_paused_*; this is the record).
  pausedAt: timestamp("paused_at", { withTimezone: true }),
  pausedBy: uuid("paused_by").references(() => member.id),
  pausedReason: text("paused_reason"),
  resumedAt: timestamp("resumed_at", { withTimezone: true }),
  resumedBy: uuid("resumed_by").references(() => member.id),
});
