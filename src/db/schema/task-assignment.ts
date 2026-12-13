import { boolean, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { task } from "./task";
import { member } from "./member";
import { holderObjection } from "./holder-objection";

// Join table between Task and Member — replaces a single owner_id now
// that capacity can exceed 1. See "Multi-slot & collaborative tasks" and
// "Shadow slots & succession" in docs/spec.md.
export const taskAssignment = pgTable(
  "task_assignment",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => task.id),
    memberId: uuid("member_id")
      .notNull()
      .references(() => member.id),
    isCoordinationSlot: boolean("is_coordination_slot").notNull().default(false),
    isShadow: boolean("is_shadow").notNull().default(false),
    isOutgoing: boolean("is_outgoing").notNull().default(false),
    gateWaivedBy: uuid("gate_waived_by").references(() => member.id),
    gateWaivedReason: text("gate_waived_reason"),
    claimedAt: timestamp("claimed_at", { withTimezone: true }).notNull().defaultNow(),
    // Confirmation (permissions overhaul plan §2.6): when this holder last said
    // they are still doing the task. The default (the claim time on a new
    // claim, now() when the column was added) starts the clock; only matters on
    // a task with confirmation_required. Each task, and so each assignment, is
    // confirmed on its own.
    lastConfirmedAt: timestamp("last_confirmed_at", { withTimezone: true }).notNull().defaultNow(),
    // One-shot markers for the two notices, cleared when the holder confirms:
    // "a month before it is due" and "it is due".
    confirmationRemindedAt: timestamp("confirmation_reminded_at", { withTimezone: true }),
    confirmationDueNotifiedAt: timestamp("confirmation_due_notified_at", { withTimezone: true }),
    // Set when a missed confirmation made this holder outgoing. It is what
    // tells a lapse apart from someone choosing to step back (both are
    // isOutgoing): only a lapsed holder's seat counts as open to others, and
    // only a lapsed holder is restored by confirming late. Cleared by
    // confirming (and so restoring).
    confirmationLapsedAt: timestamp("confirmation_lapsed_at", { withTimezone: true }),
    // Objections (plan §2.8). Set when an endorsement round opened by objections
    // closed without endorsing this holder: they are outgoing and their seat
    // reads as open (lifecycle.ts's seatedCount), so the candidates the round
    // endorsed can be seated. Like a lapse, it cannot be undone by hand.
    displacedAt: timestamp("displaced_at", { withTimezone: true }),
    // The grant pause: a handler of a conduct objection can suspend what this
    // holder's task grants (not the task itself) until it is settled. While
    // grants_paused_at is set every authority resolver treats this assignment as
    // not holding the task's grants (see src/lib/grant-pause.ts). Who paused it
    // and why live on the objection (holder_objection.paused_*), not here: this
    // row is read by everyone who can see the task, and the handler's reason is
    // not for the holder's eyes.
    grantsPausedAt: timestamp("grants_paused_at", { withTimezone: true }),
    grantsPausedObjectionId: uuid("grants_paused_objection_id").references(() => holderObjection.id),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.memberId] })],
);
