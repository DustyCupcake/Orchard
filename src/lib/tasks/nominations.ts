import { and, desc, eq, gt, isNull, lt, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { notInClosedEvent } from "../cycles/open-filter";
import { actionToken, community, member, task, taskAssignment, taskNomination } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import { isCoordinationHolder } from "../coordination";
import { taskCarriesSensitiveGrant } from "../permissions";
import { issueActionToken, consumeActionToken } from "../notifications";
import { pushOfKind } from "../email/push";
import { sendOwedEmail } from "../email/delivery";
import { hashToken } from "../token";
import { publicAppUrl } from "../public-url";
import { notify } from "../notifications/dispatch";
import { holdsGrants } from "../grant-pause";
import { logEngagementEvent, resolveEngagementForMember } from "../engagement";
import { loadTaskForUpdate, performClaimInTx, releaseAssignmentInTx, seatedCount } from "./lifecycle";
import { membersOf } from "../members/current";

type Member = typeof memberTable.$inferSelect;
type TaskNominationRow = typeof taskNomination.$inferSelect;

// Exported so tests can issue a token bound to a real nomination
// without needing a real outbound send to observe one — see
// src/lib/notifications/action-tokens.ts for the generic issue/consume
// pair this is a `kind` for.
export const RESPONSE_TOKEN_KIND = "task_nomination_response";
type NominationResponseKind = "accepted" | "declined" | "not_now";
type NominationResolution = NominationResponseKind | "expired";

async function getCommunityRow(communityId: string) {
  const [row] = await db.select().from(community).where(eq(community.id, communityId));
  if (!row) {
    throw new NotFoundError("Community not found");
  }
  return row;
}

// "An existing owner can also nominate a specific person for an open
// slot — a peer-initiated fitted ask, the same mechanism coordination
// uses, just triggered by a collaborator instead" — see docs/spec.md's
// Multi-slot & collaborative tasks. Two doors, same authority level:
// branch coordination for the task's own branch, or any current real
// (non-shadow) holder of the task itself — deliberately broader than
// waive.ts's isAuthorizedToWaive (narrowed to the task's own
// coordination slot specifically), since spec's own language here is
// "an existing owner," not "the coordination slot."
export async function isAuthorizedToNominate(
  actor: Member,
  taskRow: { id: string; branchId: string; cycleId: string | null },
) {
  if (await isCoordinationHolder(actor, { branchId: taskRow.branchId, cycleId: taskRow.cycleId })) return true;
  const [holding] = await db
    .select({ taskId: taskAssignment.taskId })
    .from(taskAssignment)
    .where(
      and(
        eq(taskAssignment.taskId, taskRow.id),
        eq(taskAssignment.memberId, actor.id),
        // Nominating is a holder acting for the task: its authority has to be in
        // force (not paused, lapsed or displaced).
        holdsGrants,
      ),
    );
  return Boolean(holding);
}

export const nominateForTaskInput = z.object({
  memberId: z.string().uuid(),
  message: z.string().nullable().optional(),
});
export type NominateForTaskInput = z.infer<typeof nominateForTaskInput>;

function buildResponseUrl(appUrl: string, token: string): string {
  const url = new URL("/api/task-nominations/respond", appUrl);
  url.searchParams.set("token", token);
  return url.toString();
}

// Best-effort — a failed send, or a member nobody can reach, never blocks the
// nomination itself from standing (the assignment is already real by the time
// this runs; the nominee can still respond from their own Dashboard either way).
// Goes through `notify` so the nominee's push choice applies. The email half
// is always sent, because the nomination has a reply window running against
// them and the email carries the one-tap answers (the catalogue marks the
// category `emailRequired`).
async function notifyNominee(
  nominator: Member,
  targetMemberId: string,
  taskTitle: string,
  nomination: TaskNominationRow,
  responseDays: number,
) {
  await notify({
    category: "task_nomination",
    recipientIds: [targetMemberId],
    actorId: nominator.id,
    push: {
      ...(await pushOfKind(nominator.communityId, "task_nomination", {
        nominator: nominator.name,
        task: taskTitle,
        response_window: `${responseDays} day${responseDays === 1 ? "" : "s"}`,
      })),
      // Where the pending nomination can be answered, and where the email's
      // buttons end up too.
      url: "/dashboard",
      tag: `nomination:${nomination.id}`,
    },
    email: ({ address, memberId }) =>
      sendOwedEmail({
        communityId: nominator.communityId,
        kind: "task_nomination",
        memberId,
        address,
        params: { nominationId: nomination.id },
      }),
  });
}

/** Fresh answer links for one attempt at the nomination's email (src/lib/email/rebuild.ts). */
export async function issueNominationLinks(nomination: Pick<TaskNominationRow, "id" | "respondByDeadline">) {
  const ttlMs = Math.max(nomination.respondByDeadline.getTime() - Date.now(), 60_000);
  const issue = (response: NominationResponseKind) =>
    issueActionToken(RESPONSE_TOKEN_KIND, { nominationId: nomination.id, response }, ttlMs);
  const tokens = await Promise.all([issue("accepted"), issue("declined"), issue("not_now")]);
  const [acceptUrl, declineUrl, notNowUrl] = tokens.map((t) => buildResponseUrl(publicAppUrl(), t));
  return { tokens, acceptUrl, declineUrl, notNowUrl };
}

/** Once an attempt has gone, the links of earlier ones stop working. */
export async function retireNominationLinks(nominationId: string, keep: string[]) {
  await db
    .delete(actionToken)
    .where(
      and(
        eq(actionToken.kind, RESPONSE_TOKEN_KIND),
        sql`${actionToken.payload}->>'nominationId' = ${nominationId}`,
        isNull(actionToken.consumedAt),
        notInArray(actionToken.tokenHash, keep.map(hashToken)),
      ),
    );
}

// "When a coordinator hands someone a task directly... they get:
// '[Coordinator] thinks this is a fit for you: [task]. A yes, no, or
// not-now are all fine — reply within [N days].'" — see
// docs/spec.md's Task assignment notification, and
// src/db/schema/task-nomination.ts's own comment for the resolved
// "claims immediately, courtesy window on top" interpretation. Claims
// through the exact same performClaimInTx every other claim path uses
// — no waiver, so an unmet individual_gate Requirement fails this
// outright with the same message an ordinary claim would get (use
// waiveAndClaim instead if the point is overriding the gate, not just
// placing a fit).
export async function nominateForTask(
  actor: Member,
  taskId: string,
  input: NominateForTaskInput,
) {
  const [taskRow] = await db
    .select()
    .from(task)
    .where(and(eq(task.id, taskId), eq(task.communityId, actor.communityId)));
  if (!taskRow) {
    throw new NotFoundError("Task not found");
  }

  if (taskRow.openness === "community_endorsed") {
    throw new ConflictError(
      "This task requires community endorsement — nomination doesn't apply here",
    );
  }

  if (!(await isAuthorizedToNominate(actor, taskRow))) {
    throw new ForbiddenError(
      "Only this branch's coordination, or a current holder of this task, can nominate someone",
    );
  }

  const [targetMember] = await db
    .select()
    .from(member)
    .where(and(eq(member.id, input.memberId), membersOf(actor.communityId)));
  if (!targetMember) {
    throw new NotFoundError("Member not found in your community");
  }

  // Same rule as a waiver: nominating is for placing a fit, not for appointing
  // yourself to a task that carries a sensitive grant.
  if (targetMember.id === actor.id && (await taskCarriesSensitiveGrant(actor.communityId, taskId))) {
    throw new ForbiddenError("You can't nominate yourself onto a task that carries a sensitive permission");
  }

  const [existingPending] = await db
    .select({ id: taskNomination.id })
    .from(taskNomination)
    .where(
      and(
        eq(taskNomination.taskId, taskId),
        eq(taskNomination.nominatedMemberId, targetMember.id),
        eq(taskNomination.status, "pending"),
      ),
    );
  if (existingPending) {
    throw new ConflictError("This member already has a pending nomination for this task");
  }

  const communityRow = await getCommunityRow(actor.communityId);
  const respondByDeadline = new Date(
    Date.now() + communityRow.taskNominationResponseDays * 86_400_000,
  );

  const { updatedTask, nomination } = await db.transaction(async (tx) => {
    // D5 (docs/plans/task-interface-plan.md) — nominating is how a
    // coordinator asks for help, so a full task grows a slot instead of
    // refusing (docs/spec.md's Capacity: "a way to ask for help without
    // releasing or splitting the task"). Locked read inside the
    // transaction, so two concurrent nominations on a full task each
    // still get their own new slot rather than racing one bump.
    const fresh = await loadTaskForUpdate(tx, taskId, actor.communityId);
    if (fresh.capacity !== null) {
      const held = await seatedCount(tx, taskId);
      if (held >= fresh.capacity) {
        await tx
          .update(task)
          .set({ capacity: fresh.capacity + 1 })
          .where(eq(task.id, taskId));
      }
    }
    const updatedTask = await performClaimInTx(tx, targetMember, taskId);
    const [nomination] = await tx
      .insert(taskNomination)
      .values({
        taskId,
        nominatedMemberId: targetMember.id,
        nominatedBy: actor.id,
        message: input.message?.trim() || null,
        respondByDeadline,
      })
      .returning();
    return { updatedTask, nomination };
  });

  await notifyNominee(
    actor,
    targetMember.id,
    taskRow.title,
    nomination,
    communityRow.taskNominationResponseDays,
  );

  return { task: updatedTask, nomination };
}

// The one place a response — from any of the three entry points below
// — actually resolves a nomination. `accepted` closes the window early
// with no other change (the assignment already exists); anything else
// releases the same assignment nominateForTask created. Row-locked so
// a response and the scheduled expiry job below can never race each
// other into double-releasing.
async function applyNominationResponse(
  nominationId: string,
  resolution: NominationResolution,
): Promise<TaskNominationRow | null> {
  return db.transaction(async (tx) => {
    const [nomination] = await tx
      .select()
      .from(taskNomination)
      .where(eq(taskNomination.id, nominationId))
      .for("update");
    if (!nomination || nomination.status !== "pending") {
      return null;
    }

    if (resolution !== "accepted") {
      const [taskRow] = await tx
        .select({ communityId: task.communityId })
        .from(task)
        .where(eq(task.id, nomination.taskId));
      if (taskRow) {
        await releaseAssignmentInTx(tx, nomination.taskId, taskRow.communityId, nomination.nominatedMemberId);
      }
    }

    // See docs/plans/development-plan.md's Phase 52: an unanswered nomination
    // is itself one of Response tracking's named non-response kinds;
    // any of the three real human responses (including a decline —
    // saying no is still re-engaging, silence is what the record
    // tracks) resets the nominee's whole pattern, not just this one
    // event, per spec's "resets once the person responds."
    if (resolution === "expired") {
      await logEngagementEvent(tx, nomination.nominatedMemberId, "task_nomination_expired", nomination.taskId);
    } else {
      await resolveEngagementForMember(tx, nomination.nominatedMemberId);
    }

    const [updated] = await tx
      .update(taskNomination)
      .set({ status: resolution, respondedAt: new Date() })
      .where(eq(taskNomination.id, nominationId))
      .returning();
    return updated;
  });
}

export const respondToNominationInput = z.object({
  response: z.enum(["accepted", "declined", "not_now"]),
});
export type RespondToNominationInput = z.infer<typeof respondToNominationInput>;

// The authenticated path — a nominee responding from their own
// Dashboard, logged in as themselves.
export async function respondToNomination(
  actor: Member,
  nominationId: string,
  input: RespondToNominationInput,
) {
  const [nomination] = await db.select().from(taskNomination).where(eq(taskNomination.id, nominationId));
  if (!nomination) {
    throw new NotFoundError("Nomination not found");
  }
  if (nomination.nominatedMemberId !== actor.id) {
    throw new ForbiddenError("Only the nominated member can respond to this");
  }
  if (nomination.status !== "pending") {
    throw new ConflictError(`This nomination is already ${nomination.status}`);
  }

  const updated = await applyNominationResponse(nominationId, input.response);
  if (!updated) {
    throw new ConflictError("This nomination is no longer pending");
  }
  return updated;
}

// The one-click email path — public, no actor, no login. Each token
// was already issued bound to exactly one response (see
// notifyNominee above), so consuming it is the only
// authorization this needs — the same "possessing the token is the
// proof" posture a magic link already relies on. Returns null (rather
// than throwing) for an invalid/expired/already-used token or a
// nomination that's no longer pending, so the public route can render
// one plain "that link didn't work" page for every such case without
// needing to distinguish why.
export async function respondToNominationByToken(rawToken: string) {
  const payload = await consumeActionToken<{ nominationId: string; response: NominationResponseKind }>(
    RESPONSE_TOKEN_KIND,
    rawToken,
  );
  if (!payload) {
    return null;
  }
  return applyNominationResponse(payload.nominationId, payload.response);
}

// Task detail view: every nomination against this task, any status —
// "declined requests stay visible to branch coordination" is
// join-requests.ts's own precedent (spec's Request to join), reused
// here as-is so a task's nomination history reads the same way.
export async function listNominationsForTask(actor: Member, taskId: string) {
  const [taskRow] = await db
    .select({ id: task.id })
    .from(task)
    .where(and(eq(task.id, taskId), eq(task.communityId, actor.communityId)));
  if (!taskRow) {
    throw new NotFoundError("Task not found");
  }
  return db
    .select({
      nomination: taskNomination,
      nomineeName: member.name,
    })
    .from(taskNomination)
    .innerJoin(member, eq(taskNomination.nominatedMemberId, member.id))
    .where(eq(taskNomination.taskId, taskId))
    .orderBy(desc(taskNomination.createdAt));
}

// Dashboard: the nominee's own pending nominations, to respond to
// in-app as an alternative to the emailed one-click links.
export async function listMyPendingNominations(actor: Member) {
  return db
    .select({
      nomination: taskNomination,
      taskTitle: task.title,
      nominatorName: member.name,
    })
    .from(taskNomination)
    .innerJoin(task, eq(taskNomination.taskId, task.id))
    .innerJoin(member, eq(taskNomination.nominatedBy, member.id))
    .where(
      and(
        eq(taskNomination.nominatedMemberId, actor.id),
        eq(taskNomination.status, "pending"),
        notInClosedEvent(task.cycleId),
      ),
    )
    .orderBy(desc(taskNomination.createdAt));
}

// Dashboard: "notifies the coordinator" (spec) once a nomination
// expires — this codebase's usual visible-flag-not-push posture, same
// as every other Dashboard section. Bounded to the 5 most recent, same
// precedent src/lib/emergency-access.ts's listEmergencyAccessActivity
// already set for a comparably unbounded-over-time feed.
export async function listMyExpiredNominations(actor: Member) {
  return db
    .select({
      nomination: taskNomination,
      taskTitle: task.title,
      nomineeName: member.name,
    })
    .from(taskNomination)
    .innerJoin(task, eq(taskNomination.taskId, task.id))
    .innerJoin(member, eq(taskNomination.nominatedMemberId, member.id))
    .where(
      and(
        eq(taskNomination.nominatedBy, actor.id),
        eq(taskNomination.status, "expired"),
        notInClosedEvent(task.cycleId),
      ),
    )
    .orderBy(desc(taskNomination.respondedAt))
    .limit(5);
}

// Scheduled job (see src/instrumentation.ts). By construction, a
// `pending` nomination's assignment always still exists — the only
// ways to lose it (accept/decline/not_now, or a prior run of this same
// job) all flip status away from `pending` in the same transaction as
// the release, so this never needs to defensively handle "already
// released" the way a human-triggered path might.
//
// A nomination on a closed event's task is left exactly as it was:
// closing locks the event, so nothing about it changes afterwards.
export async function resolveTaskNominationDeadlines() {
  const due = await db
    .select({ id: taskNomination.id })
    .from(taskNomination)
    .innerJoin(task, eq(task.id, taskNomination.taskId))
    .where(
      and(
        eq(taskNomination.status, "pending"),
        lt(taskNomination.respondByDeadline, new Date()),
        notInClosedEvent(task.cycleId),
      ),
    );

  let expired = 0;
  for (const row of due) {
    const updated = await applyNominationResponse(row.id, "expired");
    if (updated) expired++;
  }
  return { checked: due.length, expired };
}

// Scheduled job (see src/instrumentation.ts): a nominee who hasn't answered by
// the time half their window has gone gets one reminder, which is what the spec
// says happens ("a reminder goes out partway through the window"). Once, ever:
// the marker is claimed in the same statement that checks it, before anything is
// sent, so two overlapping runs can't both send and a failed send is not
// retried every five minutes. A nomination that has since been answered or has
// expired is never reminded, and neither is one on a closed event's task. Goes
// through `notify`, so the nominee's own push and email choices apply.
export async function remindPendingNominations() {
  const now = new Date();
  const due = await db
    .select({
      id: taskNomination.id,
      taskId: taskNomination.taskId,
      nominatedMemberId: taskNomination.nominatedMemberId,
      nominatedBy: taskNomination.nominatedBy,
    })
    .from(taskNomination)
    .innerJoin(task, eq(task.id, taskNomination.taskId))
    .where(
      and(
        eq(taskNomination.status, "pending"),
        isNull(taskNomination.remindedAt),
        gt(taskNomination.respondByDeadline, now),
        notInClosedEvent(task.cycleId),
        // Half the window has gone. In SQL so the filter is one query, and with
        // the database's own clock so it needs no date bound into a raw fragment.
        sql`${taskNomination.createdAt} + (${taskNomination.respondByDeadline} - ${taskNomination.createdAt}) / 2 <= now()`,
      ),
    );

  let reminded = 0;
  for (const n of due) {
    const [claimed] = await db
      .update(taskNomination)
      .set({ remindedAt: now })
      .where(and(eq(taskNomination.id, n.id), eq(taskNomination.status, "pending"), isNull(taskNomination.remindedAt)))
      .returning({ id: taskNomination.id });
    if (!claimed) continue;

    const [[taskRow], [nominator]] = await Promise.all([
      db.select({ title: task.title, communityId: task.communityId }).from(task).where(eq(task.id, n.taskId)),
      db.select({ name: member.name }).from(member).where(eq(member.id, n.nominatedBy)),
    ]);
    if (!taskRow) continue;
    const nominatorName = nominator?.name ?? "Someone";

    await notify({
      category: "nomination_reminder",
      recipientIds: [n.nominatedMemberId],
      push: {
        ...(await pushOfKind(taskRow.communityId, "nomination_reminder", { nominator: nominatorName, task: taskRow.title })),
        url: "/dashboard",
        // The same tag as the first push, so the reminder replaces it on a
        // device that still shows it instead of stacking beside it.
        tag: `nomination:${n.id}`,
      },
      email: ({ address, memberId }) =>
        sendOwedEmail({
          communityId: taskRow.communityId,
          kind: "nomination_reminder",
          memberId,
          address,
          params: { nominationId: n.id },
        }),
    });
    reminded++;
  }
  return { checked: due.length, reminded };
}
