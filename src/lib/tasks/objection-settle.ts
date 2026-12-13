import { and, eq } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { holderObjection, member, task, taskAssignment } from "@/db/schema";
import { logPermissionClaim } from "../permissions";

// The two halves of settling a conduct objection that the conflict module also
// needs to reach. Kept apart from objections.ts so that conflict.ts can call
// settleObjectionForConflictReport without a circular import (objections.ts
// imports conflict.ts for the team roster).

type ObjectionRow = typeof holderObjection.$inferSelect;

// Ends the grant pause that `objection` put on its holder, if it is still in
// force: clears the mark on the assignment, records who and when on the
// objection, and re-opens the holding episode that pausing closed (the holding
// log answers "when did this person have this authority"). A pause belongs to
// the objection that set it: another objection settling does not lift it.
// Returns whether anything was lifted.
export async function liftGrantPause(tx: Tx, objection: ObjectionRow, resumedBy: string | null): Promise<boolean> {
  const cleared = await tx
    .update(taskAssignment)
    .set({ grantsPausedAt: null, grantsPausedObjectionId: null })
    .where(
      and(
        eq(taskAssignment.taskId, objection.taskId),
        eq(taskAssignment.memberId, objection.holderMemberId),
        eq(taskAssignment.grantsPausedObjectionId, objection.id),
      ),
    )
    .returning({ memberId: taskAssignment.memberId });
  if (cleared.length === 0) return false;

  await tx
    .update(holderObjection)
    .set({ resumedAt: new Date(), resumedBy })
    .where(eq(holderObjection.id, objection.id));

  const [holder] = await tx.select().from(member).where(eq(member.id, objection.holderMemberId));
  const [taskRow] = await tx.select({ id: task.id, title: task.title }).from(task).where(eq(task.id, objection.taskId));
  if (holder && taskRow) await logPermissionClaim(tx, holder, taskRow);
  return true;
}

// A conduct objection routed to the conflict team lives as a conflict report, and
// the team settles it there: marking the report resolved settles the objection
// and lifts any pause it put on, so "until it is resolved" means what it says
// without the team having to do it twice.
export async function settleObjectionForConflictReport(reportId: string, resolvedBy: string, note: string) {
  await db.transaction(async (tx) => {
    const open = await tx
      .select()
      .from(holderObjection)
      .where(and(eq(holderObjection.conflictReportId, reportId), eq(holderObjection.status, "open")))
      .for("update");
    for (const objection of open) {
      await tx
        .update(holderObjection)
        .set({ status: "resolved", outcome: "handled", resolution: note, resolvedBy, resolvedAt: new Date() })
        .where(eq(holderObjection.id, objection.id));
      await liftGrantPause(tx, objection, resolvedBy);
    }
  });
}
