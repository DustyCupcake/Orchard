import { and, eq } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { task } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { NotFoundError } from "../errors";

type Member = typeof memberTable.$inferSelect;

// Shared by crud.ts, requirements.ts, and notes.ts — kept dependency-free
// so none of them need to import from each other just for this check.
//
// `executor` is the transaction a caller is writing in, when it has one: a task
// created a moment ago in that uncommitted transaction is invisible to the
// global connection (docs/plans/mcp-interface-plan.md §5.3).
export async function requireTaskInCommunity(actor: Member, taskId: string, executor: DbOrTx = db) {
  const [row] = await executor
    .select({ id: task.id })
    .from(task)
    .where(and(eq(task.id, taskId), eq(task.communityId, actor.communityId)));
  if (!row) {
    throw new NotFoundError("Task not found");
  }
}
