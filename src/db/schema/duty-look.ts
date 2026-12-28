import { pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { Duty } from "@/lib/attention/compute";
import { task } from "./task";

// When somebody holding this task last opened the list a duty comes in on
// (docs/plans/task-flagging-plan.md §3): an item that arrived later hasn't been
// looked at. One row per task and duty, whoever looked, since the holders share
// the duty. Who it was is deliberately not kept: nothing needs it, and it would
// be a record of a member's reading.
//
// The same row remembers when the holders were last told that this list has
// something waiting (src/lib/attention/notices.ts), for every kind of duty;
// null again once it has been dealt with.
export const dutyLook = pgTable(
  "duty_look",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    duty: text("duty").$type<Duty>().notNull(),
    lookedAt: timestamp("looked_at", { withTimezone: true }),
    toldAt: timestamp("told_at", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.duty] })],
);
