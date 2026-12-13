import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { task, taskAssignment } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { listConferringAdminTaskIds } from "../admin-succession";
import { ForbiddenError } from "../errors";
import { isModuleOpenToEveryone, listGrantingTaskIds } from "../permissions";
import { narrowedAdminBootstrap } from "../founder";
import { getCommunity } from "./community";
import { holdsGrants } from "../grant-pause";

type Member = typeof memberTable.$inferSelect;

// The first real access gate in the system — see docs/spec.md's
// "Community settings & Admins". "The Admins task" isn't a dedicated
// relationship; it's whichever task(s) have a real `admin`-module
// PermissionGrant row (docs/plans/development-plan.md's Phase 63 —
// previously a Task.tags match against Community.adminsTag), however they
// are claimed. Whether Admins is chosen by endorsement is the community's
// choice per task, not something this gate requires.
// Before any such task has ever actually been claimed, this falls back
// to "any member" — otherwise a fresh install would lock itself out of
// the one screen that could grant an Admins task into existence in the
// first place.
//
// The open-flag check goes **first, above the bootstrap** (D2). Both the
// bootstrap and an explicit open flag mean "every member may", so the
// order between them cannot change the answer today — but putting the
// deliberate setting first means a Community that opens Admin has said so
// explicitly and doesn't read as an artefact of never having claimed the
// task. It also means opening Admin is a way to *stop* relying on the
// bootstrap: a Community whose Admins task is unclaimed and unopen keeps
// the lockout guard, and one that opens Admin has chosen its state.
//
// Admin succession by event (src/lib/admin-succession.ts, plan §2.7): once a
// newer event's admin-granting task has a holder, the admin tasks of older events
// stop conferring admin here. Cycle-less admin tasks are never superseded, an event
// with no admin task changes nothing, and there is no gap: the old grant works
// until the new one has a holder.
//
// Worth remembering when reading the rest of this gate: `admin` was never
// really single-holder. A task's capacity decides how many people can hold
// it (a community_endorsed task is created with `capacity: null`, which is
// *unlimited*), and several tasks may carry the grant, so several people can
// hold Admins simultaneously, and any one of them passes this gate.
//
// `adminsEverClaimed` is latched by latchAdminsEverClaimedForTask
// (permissions.ts) whenever a task carrying the admin grant first has a
// non-shadow holder — by any route, or when the grant is attached to a task
// somebody already holds. Before that was shared, only an endorsement set it,
// so an Admins task claimed the ordinary way left the gate in its bootstrap
// state and every member passed it.
export async function requireAdmins(actor: Member) {
  if (await isModuleOpenToEveryone(actor.communityId, "admin")) {
    return;
  }

  // A community created fresh by getOrCreateCommunity (slice 8) has a
  // narrower bootstrap: until an Admins task has a holder, only the founder
  // (the earliest member, src/lib/founder.ts) passes, not every member. The
  // grants list does not matter here, so "no Admins task yet" is the
  // founder's state too, which is what lets the setup walkthrough create
  // the first one. Communities that existed before slice 8 are not
  // founding ones and take the every-member path below unchanged.
  const narrowed = await narrowedAdminBootstrap(actor);
  if (narrowed === "founder") return;
  if (narrowed === "not_founder") {
    throw new ForbiddenError("Only the founder can change community settings until Admins is held");
  }

  // No Admins grant at all means no Admins task exists to hold, which is
  // the same state as before the first one was ever made — and gets the
  // same answer: every member may. It has to, because otherwise it is a
  // trap with no way out. This used to be checked *after* the
  // ever-claimed latch and threw, so a community that removed its last
  // Admins grant (or whose granting task was deleted) was locked out of
  // the one screen that could make a new one, for ever, with no recovery
  // short of editing the database. A grant that exists but has nobody
  // holding it right now is a different state and stays gated: that is a
  // role waiting to be claimed, and the endorsement process is the way back.
  //
  // Removing the last grant is therefore a real decision, and
  // removePermissionGrant refuses to do it without being told it is meant.
  const grantingTaskIds = await listGrantingTaskIds(actor.communityId, "admin");
  if (grantingTaskIds.length === 0) {
    return;
  }

  const communityRow = await getCommunity(actor);
  if (!communityRow.adminsEverClaimed) {
    return;
  }

  // Only the grants that still confer admin: an older event's admin task stops
  // once a newer event's has a holder (admin succession, §2.7).
  const conferringTaskIds = await listConferringAdminTaskIds(actor.communityId);
  const [holding] = conferringTaskIds.length
    ? await db
        .select({ taskId: taskAssignment.taskId })
        .from(taskAssignment)
        .innerJoin(task, eq(taskAssignment.taskId, task.id))
        .where(
          and(
            eq(taskAssignment.memberId, actor.id),
            eq(task.communityId, actor.communityId),
            eq(taskAssignment.isShadow, false),
            eq(taskAssignment.isOutgoing, false),
            holdsGrants,
            inArray(taskAssignment.taskId, conferringTaskIds),
          ),
        )
    : [];
  if (!holding) {
    throw new ForbiddenError("Only a current Admins holder can change community settings");
  }
}

// Non-throwing form — see docs/spec.md's "Create new branch" needs its
// own check" (Pack import review, Phase 55): whether a pack-importing
// actor holds Admins decides whether a newly-created branch resolves
// `confirmed` immediately or lands `pending` for later review, a
// branch rather than a rejection either way. Same canInitiateCycle-
// style try/catch wrapper this codebase already uses for the identical
// throw-vs-boolean split.
export async function isAdmin(actor: Member): Promise<boolean> {
  try {
    await requireAdmins(actor);
    return true;
  } catch {
    return false;
  }
}

// A *real* Admins holder: a non-shadow, non-outgoing holder of a task that
// carries the admin grant. Unlike isAdmin / requireAdmins it ignores the
// open flag and the bootstrap ("no Admins task yet, so every member may"),
// which are deliberate states about who may *configure* the community and
// say nothing about who actually holds Admins. Use this where a real admin is
// meant: deleting someone else's task, importing a pack that carries grants.
export async function isAdminHolder(actor: Member): Promise<boolean> {
  const grantingTaskIds = await listConferringAdminTaskIds(actor.communityId);
  if (grantingTaskIds.length === 0) return false;
  const [holding] = await db
    .select({ taskId: taskAssignment.taskId })
    .from(taskAssignment)
    .innerJoin(task, eq(taskAssignment.taskId, task.id))
    .where(
      and(
        eq(taskAssignment.memberId, actor.id),
        eq(task.communityId, actor.communityId),
        eq(taskAssignment.isShadow, false),
        eq(taskAssignment.isOutgoing, false),
        holdsGrants,
        inArray(taskAssignment.taskId, grantingTaskIds),
      ),
    )
    .limit(1);
  return Boolean(holding);
}
