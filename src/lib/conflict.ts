import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { community, conflictReport, conflictReportExclusion, holderObjection, member, task, taskAssignment } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { AppError, ConflictError, ForbiddenError, NotFoundError } from "./errors";
import { isModuleOpenToEveryone, listGrantingTaskIds } from "./permissions";
import { isSharedByOpenness, type NeedsAction } from "./needs-action";
import { holdsGrants } from "./grant-pause";
import { settleObjectionForConflictReport } from "./tasks/objection-settle";
import { membersOf } from "./members/current";

type Member = typeof memberTable.$inferSelect;

// "The conflict team" isn't a dedicated relationship — it's whoever
// currently holds (really holds — a shadow doesn't count, same as
// everywhere else) the task with a real `conflict_team`-module
// PermissionGrant row (docs/plans/development-plan.md's Phase 63 — previously
// Community.conflictTeamTaskId, a single scalar pointer). See
// docs/spec.md's "The conflict team is just a task, reusing what
// already exists."
//
// An open `conflict_team` module puts every member on the team
// (docs/plans/archive/open-permissions-plan.md D7). That is deliberately *not* narrowed:
// open membership already confers the larger power, since
// acknowledgeConflictReport admits anyone on the team and
// resolveConflictReport has no team check at all beyond having been the one
// to acknowledge — so gating recusal harder than acknowledgement would
// protect nothing. The companion change is in fileConflictReport, whose
// "is conflict management set up" check used grant existence as a proxy for
// "is this module configured" and would otherwise leave an open Community
// unable to *file* a report at all.
export async function isConflictTeamMemberId(communityId: string, memberId: string) {
  if (await isModuleOpenToEveryone(communityId, "conflict_team")) {
    return true;
  }
  return isHeldConflictTeamMemberId(communityId, memberId);
}

// Whether the member actually holds a conflict-team task (seated, grants in force),
// ignoring "open to everyone". The conduct-objection route (tasks/objections.ts)
// uses this: an open team is the default of a community that never set one up,
// and must never mean "every member may pause someone or read who objected".
export async function isHeldConflictTeamMemberId(communityId: string, memberId: string) {
  const grantingTaskIds = await listGrantingTaskIds(communityId, "conflict_team");
  if (grantingTaskIds.length === 0) return false;

  const [holding] = await db
    .select({ taskId: taskAssignment.taskId })
    .from(taskAssignment)
    .innerJoin(task, eq(taskAssignment.taskId, task.id))
    .where(
      and(
        inArray(taskAssignment.taskId, grantingTaskIds),
        eq(taskAssignment.memberId, memberId),
        eq(taskAssignment.isShadow, false),
        holdsGrants,
        eq(task.communityId, communityId),
      ),
    );
  return Boolean(holding);
}

export async function isConflictTeamMember(actor: Member) {
  return isConflictTeamMemberId(actor.communityId, actor.id);
}

export async function requireConflictTeamMember(actor: Member) {
  if (!(await isConflictTeamMember(actor))) {
    throw new ForbiddenError("Only a current conflict-team member can do this");
  }
}

// For the reporter's exclude-at-creation picker and the peer-recuse
// picker — who's currently eligible to be excluded from a report at
// all.
//
// An open team makes *every* member eligible (D7), and it has to return them
// rather than an empty list: `recusePeer` validates its target through
// isConflictTeamMemberId, which is open-aware, so an empty roster would leave
// the recusal UI with nobody to pick while the action itself works — the
// feature silently disappearing from the page. The ids are the same set the
// predicate accepts, so the picker and the gate can't disagree.
export async function listConflictTeamMemberIds(communityId: string) {
  if (await isModuleOpenToEveryone(communityId, "conflict_team")) {
    const everyone = await db
      .select({ memberId: member.id })
      .from(member)
      .where(membersOf(communityId));
    return everyone.map((m) => m.memberId);
  }
  return listHeldConflictTeamMemberIds(communityId);
}

// The members who actually hold a conflict-team task, whether or not the module is
// open to everyone (see isHeldConflictTeamMemberId).
export async function listHeldConflictTeamMemberIds(communityId: string) {
  const grantingTaskIds = await listGrantingTaskIds(communityId, "conflict_team");
  if (grantingTaskIds.length === 0) return [];

  const rows = await db
    .select({ memberId: taskAssignment.memberId })
    .from(taskAssignment)
    .innerJoin(task, eq(taskAssignment.taskId, task.id))
    .where(
      and(
        inArray(taskAssignment.taskId, grantingTaskIds),
        eq(taskAssignment.isShadow, false),
        holdsGrants,
        eq(task.communityId, communityId),
      ),
    );
  // One entry per person: a member holding two conflict-team tasks is still
  // one member of the team.
  return [...new Set(rows.map((r) => r.memberId))];
}

// Reporting starts as a low-friction signal, not a form — see
// docs/spec.md's "Reporting starts as a low-friction signal, not a
// form." excludeMemberIds covers the reporter-excludes-at-creation
// route; self- and peer-recusal (below) are the other two.
export const fileConflictReportInput = z.object({
  description: z.string().min(1).nullable().optional(),
  excludeMemberIds: z.array(z.string().uuid()).optional(),
});
export type FileConflictReportInput = z.infer<typeof fileConflictReportInput>;

// "Is conflict management set up" is a *configured* question, and grant
// existence was standing in for it. With an open `conflict_team` and no
// granting task — the most natural way to use the flag, since the whole
// point is not to need a task — that check refuses and leaves a Community
// able to *handle* conflicts but unable to *raise* one, which is worse than
// either state alone. Configured-or-open is the right guard (D7).
export async function isConflictManagementSetUp(communityId: string): Promise<boolean> {
  return (
    (await isModuleOpenToEveryone(communityId, "conflict_team")) ||
    (await listGrantingTaskIds(communityId, "conflict_team")).length > 0
  );
}

export async function fileConflictReport(actor: Member, input: FileConflictReportInput) {
  if (!(await isConflictManagementSetUp(actor.communityId))) {
    throw new AppError("Conflict management isn't set up for this Community yet");
  }

  const [created] = await db
    .insert(conflictReport)
    .values({
      communityId: actor.communityId,
      reportedBy: actor.id,
      description: input.description ?? null,
    })
    .returning();

  for (const memberId of input.excludeMemberIds ?? []) {
    const [memberRow] = await db
      .select({ id: member.id })
      .from(member)
      .where(and(eq(member.id, memberId), eq(member.communityId, actor.communityId)));
    if (!memberRow) {
      throw new NotFoundError("Member not found in your community");
    }
    await db
      .insert(conflictReportExclusion)
      .values({ reportId: created.id, memberId, addedBy: actor.id });
  }

  return created;
}

// The invisibility guarantee, done via the query itself — a real
// LEFT JOIN anti-join against this actor's own exclusion rows, never a
// post-fetch filter or a redacted placeholder. An excluded team
// member's queue looks exactly as if the excluded reports don't exist.
//
// Visibility, beyond exclusion: the reporter always sees their own
// report. A current, non-excluded team member additionally sees it
// while it's unacknowledged (so anyone eligible can pick it up),
// while they're the one who acknowledged it (point of contact), or
// once it's escalated (widens back to the whole non-excluded team) —
// see docs/plans/development-plan.md's Phase 21 for why acknowledging
// narrows visibility down from the team to just the point of contact
// rather than leaving it team-wide throughout.
export async function listConflictReports(actor: Member, opts: { reportId?: string } = {}) {
  const isTeamMember = await isConflictTeamMember(actor);

  const visibility = isTeamMember
    ? or(
        eq(conflictReport.reportedBy, actor.id),
        isNull(conflictReport.acknowledgedAt),
        eq(conflictReport.escalated, true),
        eq(conflictReport.acknowledgedBy, actor.id),
      )
    : eq(conflictReport.reportedBy, actor.id);

  const conditions = [
    eq(conflictReport.communityId, actor.communityId),
    // The anti-join: a matching exclusion row for this specific actor
    // means "no exclusion for me" is false, so isNull(exclusion.id)
    // over the joined row is what actually enforces invisibility —
    // done by the query itself, never a post-fetch filter.
    isNull(conflictReportExclusion.id),
    visibility,
  ];
  if (opts.reportId) {
    conditions.push(eq(conflictReport.id, opts.reportId));
  }

  const rows = await db
    .select({ report: conflictReport })
    .from(conflictReport)
    .leftJoin(
      conflictReportExclusion,
      and(
        eq(conflictReportExclusion.reportId, conflictReport.id),
        eq(conflictReportExclusion.memberId, actor.id),
      ),
    )
    .where(and(...conditions))
    .orderBy(desc(conflictReport.createdAt));

  return rows.map((r) => r.report);
}

export interface ConflictNeedsAction {
  reportId: string;
  createdAt: Date;
}

// Dashboard's own needs-action surface — see docs/plans/development-plan.md's
// Phase 49. Reuses listConflictReports exactly as it already exists —
// never a second, unfiltered path — so an excluded team member simply
// never sees an item here for a report they can't see at all, the same
// invisibility guarantee everything else in this module already holds.
// "Past the acknowledgment window" per Community.conflictAckWindowHours
// (already read elsewhere for the same purpose, just never surfaced as
// a Dashboard nudge until now).
export async function listConflictNeedsAction(actor: Member): Promise<NeedsAction<ConflictNeedsAction>> {
  if (!(await isConflictTeamMember(actor))) return { personal: [], shared: [] };

  const [communityRow] = await db.select().from(community).where(eq(community.id, actor.communityId));
  const cutoff = new Date(Date.now() - (communityRow?.conflictAckWindowHours ?? 24) * 3600_000);

  const reports = await listConflictReports(actor);
  const items = reports
    .filter((r) => !r.acknowledgedAt && r.createdAt < cutoff)
    .map((r) => ({ reportId: r.id, createdAt: r.createdAt }));

  // Split per D12 (docs/plans/archive/open-permissions-plan.md §3.2). The *content* is
  // unchanged either way — an open team already made these visible to every
  // member, and listConflictReports is still the only path they come
  // through, so an excluded member still sees nothing. D7 widened the team,
  // not the visibility rule.
  const grantingTaskIds = await listGrantingTaskIds(actor.communityId, "conflict_team");
  const shared = await isSharedByOpenness(actor.communityId, "conflict_team", actor.id, grantingTaskIds);
  return shared ? { personal: [], shared: items } : { personal: items, shared: [] };
}

export async function getConflictReport(actor: Member, reportId: string) {
  const [report] = await listConflictReports(actor, { reportId });
  if (!report) {
    throw new NotFoundError("Conflict report not found");
  }
  return report;
}

// Visible to whoever can already see the report — that's the point:
// once you can see a report at all, seeing who's excluded from it (and
// who added them) is what lets the rest of the team coordinate around
// the gap.
export async function listConflictReportExclusions(actor: Member, reportId: string) {
  await getConflictReport(actor, reportId);
  return db
    .select()
    .from(conflictReportExclusion)
    .where(eq(conflictReportExclusion.reportId, reportId))
    .orderBy(conflictReportExclusion.addedAt);
}

async function addExclusionIfMissing(reportId: string, memberId: string, addedBy: string) {
  const [existing] = await db
    .select({ id: conflictReportExclusion.id })
    .from(conflictReportExclusion)
    .where(and(eq(conflictReportExclusion.reportId, reportId), eq(conflictReportExclusion.memberId, memberId)));
  if (existing) return existing;

  const [created] = await db
    .insert(conflictReportExclusion)
    .values({ reportId, memberId, addedBy })
    .returning();
  return created;
}

// A team member recusing themselves on realizing a conflict of
// interest the reporter had no way to flag — see docs/spec.md's
// "Recusal, from three directions, not just the reporter." Requires
// the actor to currently have visibility (i.e. not already excluded)
// — the one honest limit spec names: this can't un-show what they've
// already read, only stop further handling.
export async function recuseSelf(actor: Member, reportId: string) {
  await requireConflictTeamMember(actor);
  await getConflictReport(actor, reportId);
  return addExclusionIfMissing(reportId, actor.id, actor.id);
}

// One team member recusing another, for the same reason (e.g. a
// partner) — the person carrying the bias doesn't always recognize or
// volunteer it themselves.
export async function recusePeer(actor: Member, reportId: string, targetMemberId: string) {
  await requireConflictTeamMember(actor);
  await getConflictReport(actor, reportId);
  if (!(await isConflictTeamMemberId(actor.communityId, targetMemberId))) {
    throw new NotFoundError("Not a current conflict-team member");
  }
  return addExclusionIfMissing(reportId, targetMemberId, actor.id);
}

// Whichever eligible team member takes it becomes the point of
// contact — see docs/spec.md's Flow.
export async function acknowledgeConflictReport(actor: Member, reportId: string) {
  await requireConflictTeamMember(actor);
  const report = await getConflictReport(actor, reportId);
  if (report.acknowledgedAt) {
    throw new ConflictError("Already acknowledged");
  }

  const [updated] = await db
    .update(conflictReport)
    .set({ acknowledgedAt: new Date(), acknowledgedBy: actor.id })
    .where(eq(conflictReport.id, reportId))
    .returning();
  return updated;
}

export const resolveConflictReportInput = z.object({ resolutionNote: z.string().min(1) });
export type ResolveConflictReportInput = z.infer<typeof resolveConflictReportInput>;

export async function resolveConflictReport(
  actor: Member,
  reportId: string,
  input: ResolveConflictReportInput,
) {
  const report = await getConflictReport(actor, reportId);
  if (!report.acknowledgedAt) {
    throw new ConflictError("Must be acknowledged before it can be resolved");
  }
  if (report.acknowledgedBy !== actor.id) {
    throw new ForbiddenError("Only the point of contact can record a resolution");
  }
  if (report.resolvedAt) {
    throw new ConflictError("Already resolved");
  }

  const [updated] = await db
    .update(conflictReport)
    .set({ resolvedAt: new Date(), resolutionNote: input.resolutionNote })
    .where(eq(conflictReport.id, reportId))
    .returning();
  // A report that came from an objection to a task holder settles that objection
  // too, and lifts any grant pause the team put on the holder (plan §2.8).
  await settleObjectionForConflictReport(reportId, actor.id, input.resolutionNote);
  return updated;
}

/**
 * Delete a report that is over, for somebody who asks for it: nothing does so
 * by itself, because a report can matter for people's safety long after. Any
 * member of the team who can see it may, since whoever handled it can have
 * left. Nothing public records it: that a report existed is itself private.
 */
export async function deleteConflictReport(actor: Member, reportId: string) {
  const report = await getConflictReport(actor, reportId);
  if (!(await isConflictTeamMember(actor))) throw new ForbiddenError("Only the conflict team can delete a report");
  if (!report.resolvedAt) throw new ConflictError("Resolve the report before deleting it");
  await db.transaction(async (tx) => {
    await tx.update(holderObjection).set({ conflictReportId: null }).where(eq(holderObjection.conflictReportId, reportId));
    await tx.delete(conflictReportExclusion).where(eq(conflictReportExclusion.reportId, reportId));
    await tx.delete(conflictReport).where(eq(conflictReport.id, reportId));
  });
}

// Only the reporter escalates, per spec: "Visible only to the reporter
// and whoever's handling it, unless the reporter chooses to escalate
// further" — widening to the whole non-excluded team is the
// reporter's own call, not the handler's.
export async function escalateConflictReport(actor: Member, reportId: string) {
  const report = await getConflictReport(actor, reportId);
  if (report.reportedBy !== actor.id) {
    throw new ForbiddenError("Only the reporter can escalate their own report");
  }
  if (report.escalated) {
    throw new ConflictError("Already escalated");
  }

  const [updated] = await db
    .update(conflictReport)
    .set({ escalated: true })
    .where(eq(conflictReport.id, reportId))
    .returning();
  return updated;
}
