import { and, eq } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { grantPause, holderObjection, member, task, taskAssignment } from "@/db/schema";
import { holdsGrants } from "../grant-pause";
import { logPermissionClaim } from "../permissions";

// The two halves of settling a conduct objection that the conflict module also
// needs to reach. Kept apart from objections.ts so that conflict.ts can call
// settleObjectionForConflictReport without a circular import (objections.ts
// imports conflict.ts for the team roster).

type ObjectionRow = typeof holderObjection.$inferSelect;

// Ends the grant pause that `objection` put on its holder, if it is still in
// force: deletes the pause row, records who and when on the objection (or, for an
// expiry, that it ran out: `expired`), and re-opens the holding episode that pausing
// closed (the holding log answers "when did this person have this authority") when
// the holder actually has their grants back, which they do not if they are also
// lapsed or displaced, or no longer hold the task. A pause belongs to the objection
// that set it: another objection settling does not lift it. Returns whether
// anything was lifted.
export async function liftGrantPause(
  tx: Tx,
  objection: ObjectionRow,
  resumedBy: string | null,
  options: { expired?: boolean } = {},
): Promise<boolean> {
  const cleared = await tx
    .delete(grantPause)
    .where(
      and(
        eq(grantPause.taskId, objection.taskId),
        eq(grantPause.memberId, objection.holderMemberId),
        eq(grantPause.objectionId, objection.id),
      ),
    )
    .returning({ memberId: grantPause.memberId });
  if (cleared.length === 0) return false;

  const now = new Date();
  await tx
    .update(holderObjection)
    .set({ resumedAt: now, resumedBy, ...(options.expired && { pauseExpiredAt: now }) })
    .where(eq(holderObjection.id, objection.id));

  const [back] = await tx
    .select({ taskId: taskAssignment.taskId })
    .from(taskAssignment)
    .where(
      and(
        eq(taskAssignment.taskId, objection.taskId),
        eq(taskAssignment.memberId, objection.holderMemberId),
        holdsGrants,
      ),
    );
  if (back) {
    const [holder] = await tx.select().from(member).where(eq(member.id, objection.holderMemberId));
    const [taskRow] = await tx.select({ id: task.id, title: task.title }).from(task).where(eq(task.id, objection.taskId));
    if (holder && taskRow) await logPermissionClaim(tx, holder, taskRow);
  }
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
