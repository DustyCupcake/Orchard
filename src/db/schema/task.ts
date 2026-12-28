import {
  boolean,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { community } from "./community";
import { branch } from "./branch";
import { cycle } from "./cycle";
import { phase } from "./phase";
import { agentToken } from "./agent";
import { member } from "./member";
import { schedulingPoll } from "./scheduling-poll";
import type { AttentionReason } from "../../lib/attention/compute";

export const taskEffortEnum = pgEnum("task_effort", ["one_off", "ongoing", "owns_a_thing"]);
export const taskStatusEnum = pgEnum("task_status", ["unclaimed", "claimed", "waiting", "done"]);
export const taskOpennessEnum = pgEnum("task_openness", [
  "open",
  "request",
  "coordination_approved",
  "community_endorsed",
]);
export const taskAttentionLevelEnum = pgEnum("task_attention_level", [
  "ok",
  "soft",
  "hard",
  "escalated",
]);
export const taskSourcePollRoleEnum = pgEnum("task_source_poll_role", ["facilitate", "summary"]);

// The atomic unit of work. See docs/spec.md's "Task" section for the full
// field-by-field rationale.
export const task = pgTable("task", {
  id: uuid("id").primaryKey().defaultRandom(),
  communityId: uuid("community_id")
    .notNull()
    .references(() => community.id),
  branchId: uuid("branch_id")
    .notNull()
    .references(() => branch.id),
  cycleId: uuid("cycle_id").references(() => cycle.id),
  phaseId: uuid("phase_id").references(() => phase.id),
  parentTaskId: uuid("parent_task_id").references((): AnyPgColumn => task.id),
  clonedFromTaskId: uuid("cloned_from_task_id").references((): AnyPgColumn => task.id),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  tags: text("tags").array().notNull().default([]),
  effort: taskEffortEnum("effort").notNull(),
  // Duration bucket for one_off (under_hour · few_hours · half_day ·
  // multi_day), hours/week for ongoing/owns_a_thing — either a flat number
  // or a per-phase map ({phase_id: hours}). See "Effort magnitude".
  effortMagnitude: jsonb("effort_magnitude").notNull(),
  status: taskStatusEnum("status").notNull().default("unclaimed"),
  capacity: integer("capacity").default(1),
  openness: taskOpennessEnum("openness").notNull().default("request"),
  endorsementThreshold: integer("endorsement_threshold"),
  browsePeriodEnd: timestamp("browse_period_end", { withTimezone: true }),
  critical: boolean("critical").notNull().default(false),
  nextCheckinAt: timestamp("next_checkin_at", { withTimezone: true }),
  // "Holders confirm they are continuing" (permissions overhaul plan §2.6).
  // Off unless a curator turns it on for this task; the period falls back to
  // community.defaultConfirmationPeriodMonths when null. Structural fields:
  // changing them needs curation (src/lib/tasks/confirmation.ts).
  confirmationRequired: boolean("confirmation_required").notNull().default(false),
  confirmationPeriodMonths: integer("confirmation_period_months"),
  // Admin succession (src/lib/admin-succession.ts): set once, when a newer event's
  // admin-granting task first got a holder and this one, in an older event, stopped
  // conferring admin. It never clears, so editing event dates or moving the task
  // later cannot bring the old admins back.
  adminSupersededAt: timestamp("admin_superseded_at", { withTimezone: true }),
  waitingNote: text("waiting_note"),
  createdBy: uuid("created_by")
    .notNull()
    .references(() => member.id),
  // The connected-agent token that created this task directly, when one did
  // (docs/plans/mcp-interface-plan.md D4). The task page shows "Created by an
  // agent" from it. Null for every task made in the app, and for a task made
  // from an agent's proposal, which is marked through the proposal instead.
  // Set only by createTask's `viaTokenId` option, which no request body can
  // reach. SET NULL so a token's deletion (its member leaving) cannot block it.
  createdViaTokenId: uuid("created_via_token_id").references(() => agentToken.id, { onDelete: "set null" }),
  // Set only on the two tasks a SchedulingPoll auto-creates — see
  // docs/spec.md's "Facilitation and summary are auto-created tasks,
  // not a manual step."
  sourcePollId: uuid("source_poll_id").references(() => schedulingPoll.id),
  sourcePollRole: taskSourcePollRoleEnum("source_poll_role"),
  attentionLevel: taskAttentionLevelEnum("attention_level").notNull().default("ok"),
  // Why, for a level the job computed (docs/plans/task-flagging-plan.md F2).
  // Read it only through attentionReasonText: it is left behind when a
  // lifecycle transition clears the level.
  attentionReason: jsonb("attention_reason").$type<AttentionReason>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  // Set on every lifecycle transition (claim/release/park/resume/finish)
  // — for an unclaimed task, when it last became available, which is what its
  // age is counted from; for a held one, the start of the grace its holder
  // gets once a date has passed (src/lib/attention/compute.ts).
  statusChangedAt: timestamp("status_changed_at", { withTimezone: true }).notNull().defaultNow(),
});
