import { and, count, eq, inArray, isNull, lte, or } from "drizzle-orm";
import { db, type Tx } from "@/db";
import {
  browseInterest,
  community,
  conflictReport,
  conflictReportExclusion,
  endorsement,
  holderObjection,
  member,
  objectionRound,
  task,
  taskAssignment,
} from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { listConferringAdminTaskIds } from "../admin-succession";
import { isConflictTeamMember, listConflictTeamMemberIds } from "../conflict";
import { AppError, ConflictError, ForbiddenError, NotFoundError } from "../errors";
import { holdsGrants } from "../grant-pause";
import { sendObjectionNoticeEmail } from "../mailer";
import { notify } from "../notifications/dispatch";
import { isModuleOpenToEveryone, logPermissionRelease } from "../permissions";
import { publicAppUrl } from "../public-url";
import { isMediationMember, listMediationMembers } from "../recruitment/mediation";
import { isAdminHolder } from "../settings/admins";
import { loadTaskForUpdate, performClaimInTx, seatedCount } from "./lifecycle";
import { liftGrantPause } from "./objection-settle";

type Member = typeof memberTable.$inferSelect;
type ObjectionRow = typeof holderObjection.$inferSelect;
type RoundRow = typeof objectionRound.$inferSelect;

// Objections to a task holder — docs/plans/permissions-overhaul-plan.md §2.8
// (decided: option E, 2026-12-13). A member objects in one of two kinds, and the
// kind decides where it goes:
//
//   WORK ("not doing it", "not a good fit")
//     Counted per holder per task. When the open ones reach the community's
//     work_objection_threshold (default 2) the holder's position becomes a fresh
//     endorsement round: a ONE-OFF round on the task (it neither needs nor changes
//     `community_endorsed` openness), the holder standing automatically, anybody
//     else free to put themselves forward. The holder keeps their authority until
//     it closes. At the close a holder endorsed again continues and the objections
//     are "answered by the round"; one who is not becomes outgoing, their seat
//     opens, and the endorsed candidates are seated.
//
//   CONDUCT or SAFETY
//     Never an endorsement round. It goes to the conflict team as an ordinary
//     conflict report with the holder excluded from it (recusal), or, when
//     nobody on the team can take it, to the recruitment mediation body, and
//     then to admins. Whoever handles it gains one power the team did not have: to
//     PAUSE the holder's grants on that task (not the task) until it is settled.
//     The pause is one column the authority resolvers read (grant-pause.ts).
//
// The objector is shielded the way a community-check concern is
// (recruitment/mediation.ts): whoever settles an objection sees who raised it,
// and the holder never does. A work objection is settled by the round, i.e. by
// the community, so nobody reads who raised it; the reason and the name are
// kept for the objector (who can see and withdraw their own) and as a record.
// Objections can be raised at any time, and always need a reason.

export const OBJECTION_KINDS = ["work", "conduct"] as const;
export type ObjectionKind = (typeof OBJECTION_KINDS)[number];

export const MAX_OBJECTION_REASON_LENGTH = 2000;

// How long a round runs, and how many endorsements it asks for when the task has
// no threshold of its own (a task that is not community_endorsed usually has none).
export const OBJECTION_ROUND_DAYS = 14;
export const DEFAULT_ROUND_ENDORSEMENT_THRESHOLD = 2;
const DAY_MS = 24 * 60 * 60 * 1000;

// ── Reading the round ──────────────────────────────────────────────────────────

// The round that is running on a task, if there is one. Past its closing time but
// not yet closed by the job it is still "open" here: the job closes it, and until
// then a late endorsement is refused by the window check, not by this.
export async function getOpenObjectionRound(taskId: string, executor: Tx | typeof db = db): Promise<RoundRow | null> {
  const [round] = await executor
    .select()
    .from(objectionRound)
    .where(and(eq(objectionRound.taskId, taskId), isNull(objectionRound.closedAt)))
    .limit(1);
  return round ?? null;
}

// A round that still takes candidacies and endorsements.
export function roundAcceptsCandidacies(round: RoundRow | null, now: Date = new Date()): round is RoundRow {
  return Boolean(round && !round.closedAt && round.closesAt.getTime() > now.getTime());
}

export async function getWorkObjectionThreshold(communityId: string, executor: Tx | typeof db = db): Promise<number> {
  const [row] = await executor
    .select({ threshold: community.workObjectionThreshold })
    .from(community)
    .where(eq(community.id, communityId));
  return row?.threshold ?? 2;
}

// ── Who handles a conduct objection ────────────────────────────────────────────

// Real admins (not "everyone is an admin until the first claim", which is a
// state about configuring the community, not about authority): holders of the
// tasks that currently confer admin.
async function listAdminHolderIds(communityId: string): Promise<string[]> {
  const taskIds = await listConferringAdminTaskIds(communityId);
  if (taskIds.length === 0) return [];
  const rows = await db
    .select({ memberId: taskAssignment.memberId })
    .from(taskAssignment)
    .innerJoin(task, eq(task.id, taskAssignment.taskId))
    .where(
      and(
        inArray(taskAssignment.taskId, taskIds),
        eq(task.communityId, communityId),
        eq(taskAssignment.isShadow, false),
        eq(taskAssignment.isOutgoing, false),
        holdsGrants,
      ),
    );
  return [...new Set(rows.map((r) => r.memberId))];
}

type ConductRoute = {
  route: "conflict_team" | "mediation" | "admins";
  // Who to tell. Empty when the body is "every member" (an open module): a
  // conduct concern is not something to ring the whole community about.
  recipientIds: string[];
};

// The conflict team first, then the mediation body, then admins, each only if
// there is somebody in it who is neither the holder nor the objector. The holder
// is never on their own case; the objector is the reporter, and settling your own
// report is the wrong way round.
async function chooseConductRoute(communityId: string, holderId: string, objectorId: string): Promise<ConductRoute> {
  const out = new Set([holderId, objectorId]);

  const team = (await listConflictTeamMemberIds(communityId)).filter((id) => !out.has(id));
  if (team.length > 0) {
    const open = await isModuleOpenToEveryone(communityId, "conflict_team");
    return { route: "conflict_team", recipientIds: open ? [] : team };
  }

  const mediators = (await listMediationMembers(communityId)).map((m) => m.memberId).filter((id) => !out.has(id));
  if (mediators.length > 0) {
    const open = await isModuleOpenToEveryone(communityId, "recruitment_mediation");
    return { route: "mediation", recipientIds: open ? [] : mediators };
  }

  // Nobody is left to take it but the admins, and it stays on their list even if
  // there are none yet: it never becomes an endorsement round.
  const admins = (await listAdminHolderIds(communityId)).filter((id) => !out.has(id));
  return { route: "admins", recipientIds: admins };
}

// May `actor` settle this conduct objection: pause and resume the holder's grants,
// and (on the mediation and admin routes) resolve it. The body it was routed to,
// minus the holder and the objector, and minus anyone recused from the conflict
// report. A body that is open to everyone includes every member, as it does for
// every other thing it handles.
export async function canHandleObjection(actor: Member, objection: ObjectionRow): Promise<boolean> {
  if (actor.communityId !== objection.communityId) return false;
  if (objection.kind !== "conduct") return false;
  if (actor.id === objection.holderMemberId || actor.id === objection.raisedBy) return false;

  switch (objection.routedTo) {
    case "conflict_team": {
      if (!(await isConflictTeamMember(actor))) return false;
      if (!objection.conflictReportId) return true;
      const [excluded] = await db
        .select({ id: conflictReportExclusion.id })
        .from(conflictReportExclusion)
        .where(
          and(
            eq(conflictReportExclusion.reportId, objection.conflictReportId),
            eq(conflictReportExclusion.memberId, actor.id),
          ),
        );
      return !excluded;
    }
    case "mediation":
      return isMediationMember(actor);
    case "admins":
      return isAdminHolder(actor);
    default:
      return false;
  }
}

async function requireHandler(actor: Member, objectionId: string): Promise<ObjectionRow> {
  const [objection] = await db
    .select()
    .from(holderObjection)
    .where(and(eq(holderObjection.id, objectionId), eq(holderObjection.communityId, actor.communityId)));
  // Not found rather than forbidden for anyone who may not see it, so the
  // existence of a concern is not itself a leak.
  if (!objection || !(await canHandleObjection(actor, objection))) {
    throw new NotFoundError("Concern not found");
  }
  return objection;
}

// ── Raising ────────────────────────────────────────────────────────────────────

export type RaiseObjectionResult = {
  objection: ObjectionRow;
  route: ObjectionRow["routedTo"];
  // True when this objection is the one that opened (or extended) a round.
  roundOpened: boolean;
};

// Anyone can raise a concern about a current holder of a task, at any time, with a
// reason. Refused: about yourself, a second open one of the same kind from the same
// person about the same holder on the same task, and anyone who is not a real
// (non-shadow) holder; a work objection also about a holder already stepping back.
export async function raiseObjection(
  actor: Member,
  taskId: string,
  holderMemberId: string,
  kind: ObjectionKind,
  reason: string,
): Promise<RaiseObjectionResult> {
  if (!OBJECTION_KINDS.includes(kind)) {
    throw new AppError("A concern is either about the work or about conduct or safety");
  }
  const text = (reason ?? "").trim();
  if (!text) throw new AppError("Say briefly why: somebody has to act on it");
  if (text.length > MAX_OBJECTION_REASON_LENGTH) {
    throw new AppError(`Keep it under ${MAX_OBJECTION_REASON_LENGTH} characters`);
  }
  if (holderMemberId === actor.id) {
    throw new ForbiddenError("You can't raise a concern about yourself");
  }

  // The conduct route reads configuration (who is on which body), not the task.
  const conduct = kind === "conduct" ? await chooseConductRoute(actor.communityId, holderMemberId, actor.id) : null;

  const outcome = await db.transaction(async (tx) => {
    const current = await loadTaskForUpdate(tx, taskId, actor.communityId);

    const [holding] = await tx
      .select()
      .from(taskAssignment)
      .where(
        and(
          eq(taskAssignment.taskId, taskId),
          eq(taskAssignment.memberId, holderMemberId),
          eq(taskAssignment.isShadow, false),
        ),
      );
    if (!holding) throw new ConflictError("That person isn't a current holder of this task");
    if (kind === "work" && (holding.isOutgoing || holding.displacedAt)) {
      throw new ConflictError("They are already stepping back from this task");
    }

    const [duplicate] = await tx
      .select({ id: holderObjection.id })
      .from(holderObjection)
      .where(
        and(
          eq(holderObjection.taskId, taskId),
          eq(holderObjection.holderMemberId, holderMemberId),
          eq(holderObjection.raisedBy, actor.id),
          eq(holderObjection.kind, kind),
          eq(holderObjection.status, "open"),
        ),
      );
    if (duplicate) throw new ConflictError("You already have an open concern of this kind about them on this task");

    if (kind === "conduct" && conduct) {
      let reportId: string | null = null;
      if (conduct.route === "conflict_team") {
        const [holderRow] = await tx.select({ name: member.name }).from(member).where(eq(member.id, holderMemberId));
        const [report] = await tx
          .insert(conflictReport)
          .values({
            communityId: actor.communityId,
            reportedBy: actor.id,
            description: [
              `A concern about conduct or safety, raised about ${holderRow?.name ?? "a task holder"} as a holder of "${current.title}".`,
              ``,
              text,
              ``,
              `The holder is excluded from this report. The person handling it can pause the holder's grants on that task from the task page.`,
            ].join("\n"),
          })
          .returning();
        // Recusal: the holder is excluded from the report the same way a reporter
        // excludes anybody, so it is absent from their queue, not redacted in it.
        await tx
          .insert(conflictReportExclusion)
          .values({ reportId: report.id, memberId: holderMemberId, addedBy: actor.id });
        reportId = report.id;
      }
      const [created] = await tx
        .insert(holderObjection)
        .values({
          communityId: actor.communityId,
          taskId,
          holderMemberId,
          raisedBy: actor.id,
          kind,
          reason: text,
          routedTo: conduct.route,
          conflictReportId: reportId,
        })
        .returning();
      return { objection: created, roundOpened: false, tellHolder: false, recipientIds: conduct.recipientIds, taskTitle: current.title };
    }

    // WORK: count first (this one included), then see whether the round is due.
    const [created] = await tx
      .insert(holderObjection)
      .values({
        communityId: actor.communityId,
        taskId,
        holderMemberId,
        raisedBy: actor.id,
        kind,
        reason: text,
        routedTo: "round",
      })
      .returning();
    const [{ value: openCount }] = await tx
      .select({ value: count() })
      .from(holderObjection)
      .where(
        and(
          eq(holderObjection.taskId, taskId),
          eq(holderObjection.holderMemberId, holderMemberId),
          eq(holderObjection.kind, "work"),
          eq(holderObjection.status, "open"),
        ),
      );
    const threshold = await getWorkObjectionThreshold(actor.communityId, tx);
    const [standing] = await tx
      .select({ id: browseInterest.id })
      .from(browseInterest)
      .innerJoin(objectionRound, eq(objectionRound.id, browseInterest.objectionRoundId))
      .where(
        and(
          eq(browseInterest.taskId, taskId),
          eq(browseInterest.memberId, holderMemberId),
          eq(browseInterest.status, "open"),
          isNull(objectionRound.closedAt),
        ),
      );

    if (standing) {
      // Already up for endorsement: this one is simply part of the same round.
      const round = await getOpenObjectionRound(taskId, tx);
      const [linked] = await tx
        .update(holderObjection)
        .set({ roundId: round?.id ?? null })
        .where(eq(holderObjection.id, created.id))
        .returning();
      return { objection: linked, roundOpened: false, tellHolder: false, recipientIds: [] as string[], taskTitle: current.title };
    }
    if (openCount < threshold) {
      return { objection: created, roundOpened: false, tellHolder: false, recipientIds: [] as string[], taskTitle: current.title };
    }

    const round = await openOrJoinRound(tx, current, holderMemberId);
    const [linked] = await tx.select().from(holderObjection).where(eq(holderObjection.id, created.id));
    return { objection: linked, roundOpened: true, tellHolder: true, recipientIds: [] as string[], taskTitle: current.title, round };
  });

  // After the commit, best effort, and never with the objector's identity.
  if (outcome.tellHolder) {
    await notifyHolderOfObjection(outcome.objection.taskId, outcome.taskTitle, holderMemberId, {
      title: `An endorsement round has opened on a task you hold: ${outcome.taskTitle}`,
      body: "Members raised concerns about the work, so the community is being asked whether it still backs you. You keep the task and everything it grants until the round closes.",
    });
  }
  if (outcome.recipientIds.length > 0) {
    await notifyHandlersOfObjection(outcome.objection, outcome.taskTitle, outcome.recipientIds);
  }
  return { objection: outcome.objection, route: outcome.objection.routedTo, roundOpened: outcome.roundOpened };
}

// Opens the task's one-off round, or adds this holder to the one already running,
// and stands the holder as a candidate. The round is its own thing: the task's
// openness is not read and not changed, so it works on any task, and it carries
// its own window and threshold (the task's, when it has one).
async function openOrJoinRound(tx: Tx, current: typeof task.$inferSelect, holderMemberId: string) {
  let round = await getOpenObjectionRound(current.id, tx);
  if (!round) {
    [round] = await tx
      .insert(objectionRound)
      .values({
        communityId: current.communityId,
        taskId: current.id,
        closesAt: new Date(Date.now() + OBJECTION_ROUND_DAYS * DAY_MS),
        threshold: current.endorsementThreshold ?? DEFAULT_ROUND_ENDORSEMENT_THRESHOLD,
      })
      .returning();
  }
  const [already] = await tx
    .select({ id: browseInterest.id })
    .from(browseInterest)
    .where(and(eq(browseInterest.objectionRoundId, round.id), eq(browseInterest.memberId, holderMemberId)));
  if (!already) {
    await tx.insert(browseInterest).values({ taskId: current.id, memberId: holderMemberId, objectionRoundId: round.id });
  }
  // Every open work objection against this holder on this task belongs to the round.
  await tx
    .update(holderObjection)
    .set({ roundId: round.id })
    .where(
      and(
        eq(holderObjection.taskId, current.id),
        eq(holderObjection.holderMemberId, holderMemberId),
        eq(holderObjection.kind, "work"),
        eq(holderObjection.status, "open"),
      ),
    );
  return round;
}

// ── Closing the round ──────────────────────────────────────────────────────────

type RoundNotice = {
  memberId: string;
  taskId: string;
  taskTitle: string;
  title: string;
  body: string;
};

// What a round decides, once its window has run out (see the file comment).
// Every holder standing is judged on their own endorsements against the round's
// threshold; the endorsed candidates are seated while the task has room, which a
// displaced holder's seat provides. Challengers who did not make it, and a
// seat that was not there for them, are marked failed like any candidacy that
// misses its window. One transaction, task row locked, so it either all happens
// or none of it does.
export async function closeObjectionRound(roundId: string, now: Date = new Date()): Promise<boolean> {
  const notices: RoundNotice[] = [];
  const closed = await db.transaction(async (tx) => {
    const [round] = await tx.select().from(objectionRound).where(eq(objectionRound.id, roundId)).for("update");
    if (!round || round.closedAt) return false;
    const current = await loadTaskForUpdate(tx, round.taskId, round.communityId);

    const candidacies = await tx
      .select()
      .from(browseInterest)
      .where(and(eq(browseInterest.objectionRoundId, round.id), eq(browseInterest.status, "open")));
    const counts = candidacies.length
      ? await tx
          .select({ browseInterestId: endorsement.browseInterestId, value: count() })
          .from(endorsement)
          .where(inArray(endorsement.browseInterestId, candidacies.map((c) => c.id)))
          .groupBy(endorsement.browseInterestId)
      : [];
    const endorsedBy = new Map(counts.map((c) => [c.browseInterestId, c.value]));
    const endorsementsOf = (c: { id: string }) => endorsedBy.get(c.id) ?? 0;

    const holders = await tx
      .select()
      .from(taskAssignment)
      .where(and(eq(taskAssignment.taskId, round.taskId), eq(taskAssignment.isShadow, false)));
    const heldBy = new Set(holders.map((h) => h.memberId));

    const objectionsOf = (holderMemberId: string) =>
      and(
        eq(holderObjection.taskId, round.taskId),
        eq(holderObjection.holderMemberId, holderMemberId),
        eq(holderObjection.kind, "work"),
        eq(holderObjection.status, "open"),
      );
    const resolveObjections = (holderMemberId: string, outcome: ObjectionRow["outcome"], resolution: string) =>
      tx
        .update(holderObjection)
        .set({ status: "resolved", outcome, resolution, resolvedAt: now })
        .where(objectionsOf(holderMemberId));

    // 1. The holders who stood.
    for (const candidacy of candidacies.filter((c) => heldBy.has(c.memberId))) {
      if (endorsementsOf(candidacy) >= round.threshold) {
        await tx.update(browseInterest).set({ status: "confirmed" }).where(eq(browseInterest.id, candidacy.id));
        await resolveObjections(candidacy.memberId, "answered_by_round", "Answered by the endorsement round: the holder was endorsed again");
        notices.push({
          memberId: candidacy.memberId,
          taskId: current.id,
          taskTitle: current.title,
          title: `The endorsement round on ${current.title} has closed`,
          body: "You were endorsed again, so you carry on with the task.",
        });
      } else {
        await tx.update(browseInterest).set({ status: "failed" }).where(eq(browseInterest.id, candidacy.id));
        await tx
          .update(taskAssignment)
          .set({ isOutgoing: true, displacedAt: now })
          .where(and(eq(taskAssignment.taskId, round.taskId), eq(taskAssignment.memberId, candidacy.memberId)));
        // Their authority has ended: close the holding episode the claim opened.
        await logPermissionRelease(tx, round.taskId, candidacy.memberId);
        await resolveObjections(candidacy.memberId, "holder_replaced", "The endorsement round did not endorse the holder, who is now outgoing");
        notices.push({
          memberId: candidacy.memberId,
          taskId: current.id,
          taskTitle: current.title,
          title: `The endorsement round on ${current.title} has closed`,
          body: "You were not endorsed this time, so you are now outgoing and the seat is open to the people the round endorsed.",
        });
      }
    }

    // A holder who let go during the round has nothing left to answer.
    const standingHolderIds = new Set(
      (
        await tx
          .select({ memberId: holderObjection.holderMemberId })
          .from(holderObjection)
          .where(and(eq(holderObjection.roundId, round.id), eq(holderObjection.status, "open")))
      ).map((r) => r.memberId),
    );
    for (const holderId of standingHolderIds) {
      if (!heldBy.has(holderId)) await resolveObjections(holderId, "holder_left", "The holder left the task before the round closed");
    }

    // 2. Everyone else who put themselves forward, most endorsed first.
    const challengers = candidacies
      .filter((c) => !heldBy.has(c.memberId))
      .sort((a, b) => endorsementsOf(b) - endorsementsOf(a) || a.expressedAt.getTime() - b.expressedAt.getTime());
    for (const candidacy of challengers) {
      let seated = false;
      if (endorsementsOf(candidacy) >= round.threshold) {
        const room = current.capacity === null || (await seatedCount(tx, round.taskId)) < current.capacity;
        if (room) {
          const [candidate] = await tx.select().from(member).where(eq(member.id, candidacy.memberId));
          try {
            await performClaimInTx(tx, candidate, round.taskId);
            seated = true;
          } catch (err) {
            // Their requirements changed, the task moved on: not seated, like any
            // candidacy that cannot be taken up. Anything else is a real failure.
            if (!(err instanceof AppError)) throw err;
          }
        }
      }
      await tx
        .update(browseInterest)
        .set({ status: seated ? "confirmed" : "failed" })
        .where(eq(browseInterest.id, candidacy.id));
      if (seated) {
        notices.push({
          memberId: candidacy.memberId,
          taskId: current.id,
          taskTitle: current.title,
          title: `You have been seated on ${current.title}`,
          body: "The endorsement round on this task closed with enough endorsements for you.",
        });
      }
    }

    await tx.update(objectionRound).set({ closedAt: now }).where(eq(objectionRound.id, round.id));
    return true;
  });

  for (const n of notices) {
    await notifyHolderOfObjection(n.taskId, n.taskTitle, n.memberId, { title: n.title, body: n.body });
  }
  return closed;
}

// The scheduled counterpart: closes every round whose window has run out.
// Registered beside the browse-window job in src/instrumentation.ts. `now` is a
// parameter so a test can walk the clock.
export async function resolveObjectionRounds(now: Date = new Date()) {
  const due = await db
    .select({ id: objectionRound.id })
    .from(objectionRound)
    .where(and(isNull(objectionRound.closedAt), lte(objectionRound.closesAt, now)));
  let closed = 0;
  for (const r of due) {
    try {
      if (await closeObjectionRound(r.id, now)) closed++;
    } catch (err) {
      console.error("[objections] could not close a round", err);
    }
  }
  return { checked: due.length, closed };
}

// ── Pausing and resuming grants ────────────────────────────────────────────────

// For whoever is handling a conduct objection (the body it was routed to, never the
// holder or the objector, never someone recused from the report): suspends what the
// holder's task grants, keeping the task, until the concern is settled or the pause
// is lifted by hand. The holder is told that their grants are paused and nothing
// about who raised it. Closes the holding episode, like any loss of authority.
export async function pauseHolderGrants(actor: Member, objectionId: string, reason: string) {
  const why = (reason ?? "").trim();
  if (!why) throw new AppError("Say why the grants are being paused");
  if (why.length > MAX_OBJECTION_REASON_LENGTH) {
    throw new AppError(`Keep it under ${MAX_OBJECTION_REASON_LENGTH} characters`);
  }
  const objection = await requireHandler(actor, objectionId);

  const result = await db.transaction(async (tx) => {
    const [fresh] = await tx.select().from(holderObjection).where(eq(holderObjection.id, objectionId)).for("update");
    if (!fresh || fresh.status !== "open") throw new ConflictError("This concern is already settled");
    const current = await loadTaskForUpdate(tx, fresh.taskId, fresh.communityId);

    const [holding] = await tx
      .select()
      .from(taskAssignment)
      .where(
        and(
          eq(taskAssignment.taskId, fresh.taskId),
          eq(taskAssignment.memberId, fresh.holderMemberId),
          eq(taskAssignment.isShadow, false),
        ),
      );
    if (!holding) throw new ConflictError("They no longer hold this task");
    if (holding.grantsPausedAt) throw new ConflictError("Their grants on this task are already paused");

    await tx
      .update(taskAssignment)
      .set({ grantsPausedAt: new Date(), grantsPausedObjectionId: fresh.id })
      .where(and(eq(taskAssignment.taskId, fresh.taskId), eq(taskAssignment.memberId, fresh.holderMemberId)));
    const [updated] = await tx
      .update(holderObjection)
      .set({ pausedAt: new Date(), pausedBy: actor.id, pausedReason: why, resumedAt: null, resumedBy: null })
      .where(eq(holderObjection.id, fresh.id))
      .returning();
    await logPermissionRelease(tx, fresh.taskId, fresh.holderMemberId);
    return { objection: updated, taskTitle: current.title };
  });

  await notifyHolderOfObjection(objection.taskId, result.taskTitle, objection.holderMemberId, {
    title: `Your grants on ${result.taskTitle} are paused`,
    body: "A concern about conduct or safety is being looked into. You keep the task; what it grants is suspended until that is settled. Talk to whoever is handling it.",
  });
  return result.objection;
}

// Lifts a pause by hand, without settling the objection (settling does it too).
export async function resumeHolderGrants(actor: Member, objectionId: string) {
  const objection = await requireHandler(actor, objectionId);
  const lifted = await db.transaction(async (tx) => {
    const [fresh] = await tx.select().from(holderObjection).where(eq(holderObjection.id, objectionId)).for("update");
    await loadTaskForUpdate(tx, objection.taskId, objection.communityId);
    return liftGrantPause(tx, fresh, actor.id);
  });
  if (!lifted) throw new ConflictError("Their grants aren't paused because of this concern");
  const [t] = await db.select({ title: task.title }).from(task).where(eq(task.id, objection.taskId));
  await notifyHolderOfObjection(objection.taskId, t?.title ?? "a task", objection.holderMemberId, {
    title: `Your grants on ${t?.title ?? "a task"} are back`,
    body: "The pause has been lifted.",
  });
  return true;
}

// Settles a conduct objection on the mediation or admin route (the conflict team
// settles its own by resolving the report, which calls into the same thing). Lifts
// any pause the objection put on.
export async function resolveObjection(actor: Member, objectionId: string, note: string) {
  const text = (note ?? "").trim();
  if (!text) throw new AppError("Say briefly how it was settled");
  const objection = await requireHandler(actor, objectionId);
  if (objection.routedTo === "conflict_team") {
    throw new ConflictError("This went to the conflict team: mark its conflict report resolved instead");
  }
  const resumed = await db.transaction(async (tx) => {
    const [fresh] = await tx.select().from(holderObjection).where(eq(holderObjection.id, objectionId)).for("update");
    if (!fresh || fresh.status !== "open") throw new ConflictError("This concern is already settled");
    await loadTaskForUpdate(tx, fresh.taskId, fresh.communityId);
    await tx
      .update(holderObjection)
      .set({ status: "resolved", outcome: "handled", resolution: text, resolvedBy: actor.id, resolvedAt: new Date() })
      .where(eq(holderObjection.id, fresh.id));
    return liftGrantPause(tx, fresh, actor.id);
  });
  if (resumed) {
    const [t] = await db.select({ title: task.title }).from(task).where(eq(task.id, objection.taskId));
    await notifyHolderOfObjection(objection.taskId, t?.title ?? "a task", objection.holderMemberId, {
      title: `Your grants on ${t?.title ?? "a task"} are back`,
      body: "The concern has been settled.",
    });
  }
}

// The objector takes it back. A pause already in force is the handler's to lift.
export async function withdrawObjection(actor: Member, objectionId: string) {
  const [objection] = await db
    .select()
    .from(holderObjection)
    .where(
      and(
        eq(holderObjection.id, objectionId),
        eq(holderObjection.raisedBy, actor.id),
        eq(holderObjection.communityId, actor.communityId),
      ),
    );
  if (!objection) throw new NotFoundError("Concern not found");
  if (objection.status !== "open") throw new ConflictError("This concern is already settled");
  const [updated] = await db
    .update(holderObjection)
    .set({ status: "withdrawn", resolvedAt: new Date(), resolvedBy: actor.id })
    .where(and(eq(holderObjection.id, objectionId), eq(holderObjection.status, "open")))
    .returning();
  return updated;
}

// ── Reading, for the task page and the conflict queue ──────────────────────────

export type MyObjection = Pick<
  ObjectionRow,
  "id" | "holderMemberId" | "kind" | "reason" | "raisedAt" | "status" | "routedTo" | "outcome"
>;

// The actor's own concerns about this task's holders, and nobody else's.
export async function listMyObjections(actor: Member, taskId: string): Promise<MyObjection[]> {
  return db
    .select({
      id: holderObjection.id,
      holderMemberId: holderObjection.holderMemberId,
      kind: holderObjection.kind,
      reason: holderObjection.reason,
      raisedAt: holderObjection.raisedAt,
      status: holderObjection.status,
      routedTo: holderObjection.routedTo,
      outcome: holderObjection.outcome,
    })
    .from(holderObjection)
    .where(and(eq(holderObjection.taskId, taskId), eq(holderObjection.raisedBy, actor.id)))
    .orderBy(holderObjection.raisedAt);
}

export type ObjectionToHandle = {
  id: string;
  taskId: string;
  taskTitle: string;
  holderMemberId: string;
  holderName: string;
  // Who raised it: what the shield exists to show to whoever settles it, and no one else.
  raisedById: string;
  raisedByName: string;
  reason: string;
  raisedAt: Date;
  routedTo: ObjectionRow["routedTo"];
  conflictReportId: string | null;
  paused: boolean;
  pausedReason: string | null;
};

// The open conduct concerns the actor may settle, for one task or across the
// community. Each is checked with canHandleObjection, so a holder, the objector
// and anyone recused see none of them.
export async function listObjectionsToHandle(actor: Member, taskId?: string): Promise<ObjectionToHandle[]> {
  const rows = await db
    .select({
      objection: holderObjection,
      taskTitle: task.title,
      pausedAt: taskAssignment.grantsPausedAt,
      pausedObjectionId: taskAssignment.grantsPausedObjectionId,
    })
    .from(holderObjection)
    .innerJoin(task, eq(task.id, holderObjection.taskId))
    .leftJoin(
      taskAssignment,
      and(eq(taskAssignment.taskId, holderObjection.taskId), eq(taskAssignment.memberId, holderObjection.holderMemberId)),
    )
    .where(
      and(
        eq(holderObjection.communityId, actor.communityId),
        eq(holderObjection.kind, "conduct"),
        or(
          eq(holderObjection.status, "open"),
          // A withdrawn or settled concern can still have a pause to lift.
          eq(taskAssignment.grantsPausedObjectionId, holderObjection.id),
        ),
        taskId ? eq(holderObjection.taskId, taskId) : undefined,
      ),
    )
    .orderBy(holderObjection.raisedAt);

  const visible: typeof rows = [];
  for (const r of rows) {
    if (await canHandleObjection(actor, r.objection)) visible.push(r);
  }
  if (visible.length === 0) return [];

  const ids = [...new Set(visible.flatMap((r) => [r.objection.holderMemberId, r.objection.raisedBy]))];
  const names = new Map(
    (await db.select({ id: member.id, name: member.name }).from(member).where(inArray(member.id, ids))).map((m) => [m.id, m.name]),
  );
  return visible.map((r) => ({
    id: r.objection.id,
    taskId: r.objection.taskId,
    taskTitle: r.taskTitle,
    holderMemberId: r.objection.holderMemberId,
    holderName: names.get(r.objection.holderMemberId) ?? "—",
    raisedById: r.objection.raisedBy,
    raisedByName: names.get(r.objection.raisedBy) ?? "—",
    reason: r.objection.reason,
    raisedAt: r.objection.raisedAt,
    routedTo: r.objection.routedTo,
    conflictReportId: r.objection.conflictReportId,
    paused: r.pausedObjectionId === r.objection.id && r.pausedAt !== null,
    pausedReason: r.objection.pausedReason,
  }));
}

// For a conflict report the actor can already see: the objection behind it, if it
// came from one and the actor may settle it.
export async function getObjectionForConflictReport(actor: Member, reportId: string): Promise<ObjectionToHandle | null> {
  const [row] = await db
    .select({ id: holderObjection.id, taskId: holderObjection.taskId })
    .from(holderObjection)
    .where(and(eq(holderObjection.conflictReportId, reportId), eq(holderObjection.communityId, actor.communityId)));
  if (!row) return null;
  const [found] = (await listObjectionsToHandle(actor, row.taskId)).filter((o) => o.id === row.id);
  return found ?? null;
}

// What the holder may know about a pause on their own assignment: that there is one,
// and since when. Never why, and never who raised the concern behind it.
export async function getMyGrantPause(actor: Member, taskId: string): Promise<{ pausedAt: Date } | null> {
  const [row] = await db
    .select({ at: taskAssignment.grantsPausedAt })
    .from(taskAssignment)
    .where(and(eq(taskAssignment.taskId, taskId), eq(taskAssignment.memberId, actor.id)));
  return row?.at ? { pausedAt: row.at } : null;
}

// ── Notifications ──────────────────────────────────────────────────────────────

async function notifyHolderOfObjection(
  taskId: string,
  taskTitle: string,
  memberId: string,
  message: { title: string; body: string },
) {
  try {
    const url = `/tasks/${taskId}`;
    await notify({
      category: "objection_to_you",
      recipientIds: [memberId],
      push: { title: message.title, body: message.body, url, tag: `objection-holder:${taskId}` },
      email: ({ address }) =>
        sendObjectionNoticeEmail(address, { subject: message.title, body: message.body, url: `${publicAppUrl()}${url}` }),
    });
  } catch (err) {
    console.error("[objections] could not tell the holder", err);
  }
}

// Handlers are told that a concern reached them and about which task, not who raised
// it or what it says: the names are one click away on a page only they can open.
async function notifyHandlersOfObjection(objection: ObjectionRow, taskTitle: string, recipientIds: string[]) {
  try {
    const url = objection.conflictReportId ? "/conflict-reports" : `/tasks/${objection.taskId}`;
    const title = "A concern about a task holder needs you";
    const body = `Raised about a holder of ${taskTitle}. Open it to see it; it is shown only to the people handling it.`;
    await notify({
      category: "objection_to_handle",
      recipientIds,
      actorId: objection.raisedBy,
      push: { title, body, url, tag: `objection-handle:${objection.id}` },
      email: ({ address }) => sendObjectionNoticeEmail(address, { subject: title, body, url: `${publicAppUrl()}${url}` }),
    });
  } catch (err) {
    console.error("[objections] could not tell the handlers", err);
  }
}
