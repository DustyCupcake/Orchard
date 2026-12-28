import { pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { LookDuty } from "@/lib/attention/compute";
import { task } from "./task";

// When somebody holding this task last opened the list a duty comes in on
// (docs/plans/task-flagging-plan.md §3): an item that arrived later hasn't been
// looked at. One row per task and duty, whoever looked, since the holders share
// the duty. Who it was is deliberately not kept: nothing needs it, and it would
// be a record of a member's reading.
export const dutyLook = pgTable(
  "duty_look",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    duty: text("duty").$type<LookDuty>().notNull(),
    lookedAt: timestamp("looked_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.duty] })],
);
