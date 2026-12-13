import { and, count, eq, inArray, isNotNull, isNull, lte, or } from "drizzle-orm";
import { db, type Tx } from "@/db";
import {
  browseInterest,
  community,
  conflictReport,
  conflictReportExclusion,
  endorsement,
  grantPause,
  holderObjection,
  member,
  objectionRound,
  task,
  taskAssignment,
} from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { listConferringAdminTaskIds } from "../admin-succession";
import { listCoordinatorIdsForScope } from "../coordination";
import { listCuratorIdsForScope } from "../curation";
import { isHeldConflictTeamMemberId, listHeldConflictTeamMemberIds } from "../conflict";
import { AppError, ConflictError, ForbiddenError, NotFoundError } from "../errors";
import { holdsGrants } from "../grant-pause";
import { sendObjectionNoticeEmail } from "../mailer";
import { notify } from "../notifications/dispatch";
import { logPermissionRelease } from "../permissions";
import { publicAppUrl } from "../public-url";
import { listHeldMediationMembers } from "../recruitment/mediation";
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
//     are "answered by the round", and nobody else is seated by it; one who is not
//     is displaced (outgoing, their seat opens) and the endorsed candidates are
//     seated into the seats that frees, no more. The round's threshold is the
//     task's own endorsement threshold if it has one, else the community's default,
//     and never below 1. A holder who stepped back on their own is no exception:
//     a work objection can be raised against them like anyone, and they are asked to
//     confirm like anyone (confirmation.ts).
//
//   CONDUCT or SAFETY
//     Never an endorsement round. It goes to the conflict team as an ordinary
//     conflict report with the holder excluded from it (recusal), or, when
//     nobody on the team can take it, to the recruitment mediation body, and
//     then to admins; a body that is merely "open to everyone" counts as nobody, so
//     the concern falls through to the next. Whoever handles it gains one power the
//     team did not have: to PAUSE the holder's grants on that task (not the task)
//     until it is settled. The pause is a grant_pause row keyed on (task, member)
//     that the authority resolvers read (grant-pause.ts); it lasts at most the
//     community's grant_pause_max_days (default 30) and then lifts by itself, with
//     a reminder to the handlers beforehand, so it cannot outlive everyone able to
//     lift it. A real admin can always lift one too.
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

// How long a round runs. How many endorsements it asks for is the task's own
// threshold if it has one, else the community's default (roundThresholdFor).
export const OBJECTION_ROUND_DAYS = 14;
// A pause's handlers are reminded this long before it expires by itself.
export const GRANT_PAUSE_EXPIRY_REMINDER_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

// Endorsements a candidate needs in a round: the task's own threshold when it has
// one, the community's default otherwise, and never less than 1 (a curator can set
// a task's threshold to 0, which would otherwise seat anyone unopposed).
export function roundThresholdFor(taskThreshold: number | null, communityThreshold: number): number {
  return Math.max(1, taskThreshold ?? communityThreshold);
}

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
        holdsGrants,
      ),
    );
  return [...new Set(rows.map((r) => r.memberId))];
}

type ConductRoute = {
  route: "conflict_team" | "mediation" | "admins";
  // Who to tell: the real holders of the body (never "every member").
  recipientIds: string[];
};

// The conflict team first, then the mediation body, then admins, each only if
// there is somebody in it who is neither the holder nor the objector. The holder
// is never on their own case; the objector is the reporter, and settling your own
// report is the wrong way round.
async function chooseConductRoute(communityId: string, holderId: string, objectorId: string): Promise<ConductRoute> {
  const out = new Set([holderId, objectorId]);

  // Only people who actually hold the body's task count. An open module (everyone
  // is "on" it) is the default of a community that never set it up, and treating it
  // as a team would let every member pause someone and read who objected: it counts
  // as no team, and the concern falls through to the next body.
  const team = (await listHeldConflictTeamMemberIds(communityId)).filter((id) => !out.has(id));
  if (team.length > 0) return { route: "conflict_team", recipientIds: team };

  const mediators = (await listHeldMediationMembers(communityId)).map((m) => m.memberId).filter((id) => !out.has(id));
  if (mediators.length > 0) return { route: "mediation", recipientIds: mediators };

  // Nobody is left to take it but the admins, and it stays on their list even if
  // there are none yet: it never becomes an endorsement round.
  const admins = (await listAdminHolderIds(communityId)).filter((id) => !out.has(id));
  return { route: "admins", recipientIds: admins };
}

// May `actor` settle this conduct objection: pause and resume the holder's grants,
// and (on the mediation and admin routes) resolve it. The body it was routed to,
// minus the holder and the objector, and minus anyone recused from the conflict
// report. Only real holders of the body count: a body that is open to everyone
// handles nothing here (review M4).
export async function canHandleObjection(actor: Member, objection: ObjectionRow): Promise<boolean> {
  if (actor.communityId !== objection.communityId) return false;
  if (objection.kind !== "conduct") return false;
  if (actor.id === objection.holderMemberId || actor.id === objection.raisedBy) return false;

  switch (objection.routedTo) {
    case "conflict_team": {
      // A real holder of the conflict-team task: "open to everyone" is not a team.
      if (!(await isHeldConflictTeamMemberId(actor.communityId, actor.id))) return false;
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
      return (await listHeldMediationMembers(actor.communityId)).some((m) => m.memberId === actor.id);
    case "admins":
      return isAdminHolder(actor);
    default:
      return false;
  }
}

// May `actor` lift a pause that `objection` put on its holder: whoever handles it,
// and also any real admin other than the holder and the objector. The second is the
// lockout guard (review M5): a pause on the only admin could otherwise outlive
// everyone able to lift it. An admin's reach is that one act, not the objector's
// name or reason, which only the handling body sees.
export async function canLiftGrantPause(actor: Member, objection: ObjectionRow): Promise<boolean> {
  if (await canHandleObjection(actor, objection)) return true;
  if (actor.communityId !== objection.communityId || objection.kind !== "conduct") return false;
  if (actor.id === objection.holderMemberId || actor.id === objection.raisedBy) return false;
  return isAdminHolder(actor);
}

// Everyone canHandleObjection would say yes to, found from the route directly
// (for the reminder that a pause is about to expire).
async function listHandlerIds(objection: ObjectionRow): Promise<string[]> {
  const out = new Set([objection.holderMemberId, objection.raisedBy]);
  let ids: string[] = [];
  switch (objection.routedTo) {
    case "conflict_team": {
      ids = await listHeldConflictTeamMemberIds(objection.communityId);
      if (objection.conflictReportId) {
        const excluded = await db
          .select({ memberId: conflictReportExclusion.memberId })
          .from(conflictReportExclusion)
          .where(eq(conflictReportExclusion.reportId, objection.conflictReportId));
        for (const e of excluded) out.add(e.memberId);
      }
      break;
    }
    case "mediation":
      ids = (await listHeldMediationMembers(objection.communityId)).map((m) => m.memberId);
      break;
    case "admins":
      ids = await listAdminHolderIds(objection.communityId);
      break;
  }
  return ids.filter((id) => !out.has(id));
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
// (non-shadow) holder; a work objection also about a holder who has already lost
// the seat (lapsed or displaced). Stepping back on your own is no shelter.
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
    // Being outgoing on your own does not exempt a holder from a work objection
    // (review H2); one whose seat is already open (lapsed, displaced) has nothing left to answer.
    if (kind === "work" && (holding.confirmationLapsedAt || holding.displacedAt)) {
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
      return { objection: created, roundOpened: false, tellHolder: false, recipientIds: conduct.recipientIds, taskTitle: current.title, scope: null };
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
      return { objection: linked, roundOpened: false, tellHolder: false, recipientIds: [] as string[], taskTitle: current.title, scope: null };
    }
    if (openCount < threshold) {
      return { objection: created, roundOpened: false, tellHolder: false, recipientIds: [] as string[], taskTitle: current.title, scope: null };
    }

    const { round, opened } = await openOrJoinRound(tx, current, holderMemberId);
    const [linked] = await tx.select().from(holderObjection).where(eq(holderObjection.id, created.id));
    return {
      objection: linked,
      roundOpened: true,
      tellHolder: true,
      recipientIds: [] as string[],
      taskTitle: current.title,
      round,
      // Only the objection that OPENS the round tells the scope's coordinators and
      // curators; one that joins a running round does not tell them again.
      scope: opened ? { branchId: current.branchId, cycleId: current.cycleId } : null,
    };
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
  if (outcome.scope) {
    await notifyScopeOfRound(actor, outcome.objection.taskId, outcome.taskTitle, holderMemberId, outcome.scope);
  }
  return { objection: outcome.objection, route: outcome.objection.routedTo, roundOpened: outcome.roundOpened };
}

// Opens the task's one-off round, or adds this holder to the one already running,
// and stands the holder as a candidate. The round is its own thing: the task's
// openness is not read and not changed, so it works on any task, and it carries
// its own window and threshold (the task's, when it has one, else the community's
// default, never below 1).
async function openOrJoinRound(tx: Tx, current: typeof task.$inferSelect, holderMemberId: string) {
  let round = await getOpenObjectionRound(current.id, tx);
  const opened = !round;
  if (!round) {
    const [{ communityThreshold }] = await tx
      .select({ communityThreshold: community.objectionRoundThreshold })
      .from(community)
      .where(eq(community.id, current.communityId));
    [round] = await tx
      .insert(objectionRound)
      .values({
        communityId: current.communityId,
        taskId: current.id,
        closesAt: new Date(Date.now() + OBJECTION_ROUND_DAYS * DAY_MS),
        threshold: roundThresholdFor(current.endorsementThreshold, communityThreshold),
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
  return { round, opened };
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
// threshold; the endorsed candidates are seated into the seats displaced holders
// leave (one each, and only while the task has room), never beyond them. Challengers who did not make it, and a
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

    // 1. The holders who stood. Each one displaced frees exactly one seat for the
    // challengers below; a holder endorsed again frees none and nobody is seated
    // in their place.
    let freedSeats = 0;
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
        freedSeats++;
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

    // 2. Everyone else who put themselves forward, most endorsed first, into the
    // seats the round freed and no others: a round is not a back door onto a task
    // whatever its openness (review H5), and a holder endorsed again closes it
    // with nobody else seated.
    const challengers = candidacies
      .filter((c) => !heldBy.has(c.memberId))
      .sort((a, b) => endorsementsOf(b) - endorsementsOf(a) || a.expressedAt.getTime() - b.expressedAt.getTime());
    for (const candidacy of challengers) {
      let seated = false;
      if (freedSeats > 0 && endorsementsOf(candidacy) >= round.threshold) {
        const room = current.capacity === null || (await seatedCount(tx, round.taskId)) < current.capacity;
        if (room) {
          const [candidate] = await tx.select().from(member).where(eq(member.id, candidacy.memberId));
          try {
            await performClaimInTx(tx, candidate, round.taskId);
            seated = true;
            freedSeats--;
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
    // A pause lasts at most the community's number of days, then lifts by itself.
    // Pausing the same concern again afterwards would defeat that, so a new pause
    // needs a new concern.
    if (fresh.pauseExpiredAt) {
      throw new ConflictError("The pause for this concern ran its course and lifted; raise a new concern to pause again");
    }
    const [already] = await tx
      .select({ taskId: grantPause.taskId })
      .from(grantPause)
      .where(and(eq(grantPause.taskId, fresh.taskId), eq(grantPause.memberId, fresh.holderMemberId)));
    if (already) throw new ConflictError("Their grants on this task are already paused");

    const [inForce] = await tx
      .select({ taskId: taskAssignment.taskId })
      .from(taskAssignment)
      .where(
        and(eq(taskAssignment.taskId, fresh.taskId), eq(taskAssignment.memberId, fresh.holderMemberId), holdsGrants),
      );
    // Keyed on (task, member), not on the assignment: releasing the task and
    // claiming it again leaves the pause in force.
    await tx.insert(grantPause).values({ taskId: fresh.taskId, memberId: fresh.holderMemberId, objectionId: fresh.id });
    const [updated] = await tx
      .update(holderObjection)
      .set({ pausedAt: new Date(), pausedBy: actor.id, pausedReason: why, resumedAt: null, resumedBy: null })
      .where(eq(holderObjection.id, fresh.id))
      .returning();
    // Close the holding episode only if their grants were in force a moment ago: a
    // holder who is already lapsed or displaced has no episode open to close.
    if (inForce) await logPermissionRelease(tx, fresh.taskId, fresh.holderMemberId);
    return { objection: updated, taskTitle: current.title };
  });

  await notifyHolderOfObjection(objection.taskId, result.taskTitle, objection.holderMemberId, {
    title: `Your grants on ${result.taskTitle} are paused`,
    body: "A concern about conduct or safety is being looked into. You keep the task; what it grants is suspended until that is settled. Talk to whoever is handling it.",
  });
  return result.objection;
}

// A pause lasts at most the community's grant_pause_max_days (default 30). This is
// the scheduled counterpart that keeps that true, registered beside the other
// periodic jobs in src/instrumentation.ts: it reminds the handlers once,
// GRANT_PAUSE_EXPIRY_REMINDER_DAYS before a pause ends, and at the end lifts it,
// with a log entry (the holding log reopens the holder's episode; the objection
// records pause_expired_at; the holder and the handlers are told). The concern
// itself stays open. `now` is a parameter so a test can walk the clock.
export async function runGrantPauseJob(now: Date = new Date()) {
  const pauses = await db
    .select({
      taskId: grantPause.taskId,
      memberId: grantPause.memberId,
      objectionId: grantPause.objectionId,
      pausedAt: grantPause.pausedAt,
      remindedAt: grantPause.expiryRemindedAt,
      maxDays: community.grantPauseMaxDays,
    })
    .from(grantPause)
    .innerJoin(task, eq(task.id, grantPause.taskId))
    .innerJoin(community, eq(community.id, task.communityId));

  const result = { checked: pauses.length, reminded: 0, expired: 0 };
  for (const p of pauses) {
    try {
      const expiresAt = new Date(p.pausedAt.getTime() + p.maxDays * DAY_MS);
      if (now.getTime() >= expiresAt.getTime()) {
        if (await expireGrantPause(p.taskId, p.memberId, p.objectionId, now)) result.expired++;
      } else if (!p.remindedAt && now.getTime() >= expiresAt.getTime() - GRANT_PAUSE_EXPIRY_REMINDER_DAYS * DAY_MS) {
        const [claimed] = await db
          .update(grantPause)
          .set({ expiryRemindedAt: now })
          .where(
            and(eq(grantPause.taskId, p.taskId), eq(grantPause.memberId, p.memberId), isNull(grantPause.expiryRemindedAt)),
          )
          .returning({ memberId: grantPause.memberId });
        if (claimed) {
          await remindHandlersOfExpiry(p.objectionId, expiresAt);
          result.reminded++;
        }
      }
    } catch (err) {
      console.error("[objections] could not process a grant pause", err);
    }
  }
  return result;
}

async function expireGrantPause(taskId: string, memberId: string, objectionId: string, now: Date): Promise<boolean> {
  const lifted = await db.transaction(async (tx) => {
    const [objection] = await tx.select().from(holderObjection).where(eq(holderObjection.id, objectionId)).for("update");
    if (!objection) return null;
    await loadTaskForUpdate(tx, taskId, objection.communityId);
    // Decided again under the lock: it may have been lifted by hand a moment ago.
    const [pause] = await tx
      .select()
      .from(grantPause)
      .where(and(eq(grantPause.taskId, taskId), eq(grantPause.memberId, memberId)));
    if (!pause || pause.objectionId !== objectionId) return null;
    const [{ maxDays }] = await tx
      .select({ maxDays: community.grantPauseMaxDays })
      .from(community)
      .where(eq(community.id, objection.communityId));
    if (now.getTime() < pause.pausedAt.getTime() + maxDays * DAY_MS) return null;
    return (await liftGrantPause(tx, objection, null, { expired: true })) ? objection : null;
  });
  if (!lifted) return false;
  const [t] = await db.select({ title: task.title }).from(task).where(eq(task.id, taskId));
  const title = t?.title ?? "a task";
  await notifyHolderOfObjection(taskId, title, memberId, {
    title: `Your grants on ${title} are back`,
    body: "The pause ran its course and has lifted by itself.",
  });
  const handlers = await listHandlerIds(lifted);
  if (handlers.length > 0) {
    await notifyHandlersAboutPause(lifted, handlers, {
      title: "A pause on a task holder's grants has lifted",
      body: `The pause on a holder of ${title} reached the community's limit and lifted by itself. The concern is still open.`,
    });
  }
  return true;
}

async function remindHandlersOfExpiry(objectionId: string, expiresAt: Date) {
  const [objection] = await db.select().from(holderObjection).where(eq(holderObjection.id, objectionId));
  if (!objection) return;
  const handlers = await listHandlerIds(objection);
  if (handlers.length === 0) return;
  const [t] = await db.select({ title: task.title }).from(task).where(eq(task.id, objection.taskId));
  const title = t?.title ?? "a task";
  await notifyHandlersAboutPause(objection, handlers, {
    title: "A pause on a task holder's grants is about to expire",
    body: `The pause on a holder of ${title} lifts by itself on ${expiresAt.toISOString().slice(0, 10)}. Settle the concern before then, or it carries on without the pause.`,
  });
}

// Lifts a pause by hand, without settling the objection (settling does it too).
export async function resumeHolderGrants(actor: Member, objectionId: string) {
  // The body handling it, or any real admin other than the holder and the objector.
  const [found] = await db
    .select()
    .from(holderObjection)
    .where(and(eq(holderObjection.id, objectionId), eq(holderObjection.communityId, actor.communityId)));
  if (!found || !(await canLiftGrantPause(actor, found))) throw new NotFoundError("Concern not found");
  const objection = found;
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
  // A real admin who may lift the pause but is not the body handling the concern:
  // they get the pause and nothing else (no objector, reason or handler's note).
  liftOnly: boolean;
};

// The open conduct concerns the actor may settle, for one task or across the
// community. Each is checked with canHandleObjection, so a holder, the objector
// and anyone recused see none of them. A real admin who is not on the handling body
// is shown only the pauses they may lift (liftOnly).
//
// `realMemberId` is the signed-in member when the actor is the one being viewed as
// (View-as): the same way a conflict-team recusal holds against View-as, a concern
// is never shown through someone else's eyes to the person it is about (or who raised
// it), so a holder who views as a handler does not read their own case.
export async function listObjectionsToHandle(
  actor: Member,
  taskId?: string,
  realMemberId?: string,
): Promise<ObjectionToHandle[]> {
  const rows = await db
    .select({
      objection: holderObjection,
      taskTitle: task.title,
      pausedAt: grantPause.pausedAt,
      pausedObjectionId: grantPause.objectionId,
    })
    .from(holderObjection)
    .innerJoin(task, eq(task.id, holderObjection.taskId))
    .leftJoin(
      grantPause,
      and(
        eq(grantPause.taskId, holderObjection.taskId),
        eq(grantPause.memberId, holderObjection.holderMemberId),
        eq(grantPause.objectionId, holderObjection.id),
      ),
    )
    .where(
      and(
        eq(holderObjection.communityId, actor.communityId),
        eq(holderObjection.kind, "conduct"),
        or(
          eq(holderObjection.status, "open"),
          // A withdrawn or settled concern can still have a pause to lift.
          isNotNull(grantPause.objectionId),
        ),
        taskId ? eq(holderObjection.taskId, taskId) : undefined,
      ),
    )
    .orderBy(holderObjection.raisedAt);

  const visible: ((typeof rows)[number] & { liftOnly: boolean })[] = [];
  for (const r of rows) {
    if (realMemberId && (r.objection.holderMemberId === realMemberId || r.objection.raisedBy === realMemberId)) continue;
    if (await canHandleObjection(actor, r.objection)) visible.push({ ...r, liftOnly: false });
    else if (r.pausedAt !== null && (await canLiftGrantPause(actor, r.objection))) visible.push({ ...r, liftOnly: true });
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
    raisedById: r.liftOnly ? "" : r.objection.raisedBy,
    raisedByName: r.liftOnly ? "—" : (names.get(r.objection.raisedBy) ?? "—"),
    reason: r.liftOnly ? "" : r.objection.reason,
    raisedAt: r.objection.raisedAt,
    routedTo: r.objection.routedTo,
    conflictReportId: r.liftOnly ? null : r.objection.conflictReportId,
    paused: r.pausedObjectionId === r.objection.id && r.pausedAt !== null,
    pausedReason: r.liftOnly ? null : r.objection.pausedReason,
    liftOnly: r.liftOnly,
  }));
}

// For a conflict report the actor can already see: the objection behind it, if it
// came from one and the actor may settle it.
export async function getObjectionForConflictReport(
  actor: Member,
  reportId: string,
  realMemberId?: string,
): Promise<ObjectionToHandle | null> {
  const [row] = await db
    .select({ id: holderObjection.id, taskId: holderObjection.taskId })
    .from(holderObjection)
    .where(and(eq(holderObjection.conflictReportId, reportId), eq(holderObjection.communityId, actor.communityId)));
  if (!row) return null;
  const [found] = (await listObjectionsToHandle(actor, row.taskId, realMemberId)).filter((o) => o.id === row.id && !o.liftOnly);
  return found ?? null;
}

// What the holder may know about a pause on their own grants: that there is one,
// and since when. Never why, and never who raised the concern behind it.
export async function getMyGrantPause(actor: Member, taskId: string): Promise<{ pausedAt: Date } | null> {
  const [row] = await db
    .select({ at: grantPause.pausedAt })
    .from(grantPause)
    .where(and(eq(grantPause.taskId, taskId), eq(grantPause.memberId, actor.id)));
  return row?.at ? { pausedAt: row.at } : null;
}

// ── Notifications ──────────────────────────────────────────────────────────────

// When a round opens, the people who coordinate and curate where the task sits are
// told as well as the holder: a round can change who holds a task (and so its
// grants), and the community should not first hear of it at the close. Told that a
// round opened on which task, never who raised a concern or what it says. Where
// coordination or curation is open to everyone there is nobody to name (rather than
// everyone), as for join requests. The holder and the member whose objection opened
// the round are left out: the first has their own notice, the second knows.
// Who is told when a round opens, besides the holder: the real coordinators and
// curators of where the task sits, minus `leaveOut`.
export async function listRoundNoticeRecipientIds(
  communityId: string,
  scope: { branchId: string; cycleId: string | null },
  leaveOut: string[],
): Promise<string[]> {
  const coordinators = await listCoordinatorIdsForScope(communityId, scope);
  const curators = await listCuratorIdsForScope(communityId, scope);
  const out = new Set(leaveOut);
  return [...new Set([...coordinators.memberIds, ...curators])].filter((id) => !out.has(id));
}

async function notifyScopeOfRound(
  opener: Member,
  taskId: string,
  taskTitle: string,
  holderMemberId: string,
  scope: { branchId: string; cycleId: string | null },
) {
  try {
    const recipientIds = await listRoundNoticeRecipientIds(opener.communityId, scope, [holderMemberId, opener.id]);
    if (recipientIds.length === 0) return;
    const url = `/tasks/${taskId}`;
    const title = `An endorsement round has opened on ${taskTitle}`;
    const body =
      "Members raised concerns about the work, so the community is being asked whether the holder is still backed. Anyone may put themselves forward until it closes.";
    await notify({
      category: "objection_round_opened",
      recipientIds,
      actorId: opener.id,
      push: { title, body, url, tag: `objection-round:${taskId}` },
      email: ({ address }) => sendObjectionNoticeEmail(address, { subject: title, body, url: `${publicAppUrl()}${url}` }),
    });
  } catch (err) {
    console.error("[objections] could not tell the task's coordinators and curators", err);
  }
}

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

async function notifyHandlersAboutPause(
  objection: ObjectionRow,
  recipientIds: string[],
  message: { title: string; body: string },
) {
  try {
    const url = objection.conflictReportId ? "/conflict-reports" : `/tasks/${objection.taskId}`;
    await notify({
      category: "objection_to_handle",
      recipientIds,
      push: { title: message.title, body: message.body, url, tag: `objection-pause:${objection.id}` },
      email: ({ address }) =>
        sendObjectionNoticeEmail(address, { subject: message.title, body: message.body, url: `${publicAppUrl()}${url}` }),
    });
  } catch (err) {
    console.error("[objections] could not tell the handlers about a pause", err);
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
