import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { agentToken, member, task, taskProposal } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { curatesAnywhere, isCuratorFor, requireCuratorFor } from "../curation";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import { createTask, createTaskInput, type CycleScopeFilter } from "../tasks/crud";
import { addTaskDependency } from "../tasks/dependencies";
import { claimTask } from "../tasks/lifecycle";
import { addSuggestions } from "../tasks/suggestions";
import { createTaskMilestone } from "../tasks/milestones";
import { createRequirement, createRequirementInput } from "../tasks/requirements";
import { setTaskAxisValues } from "../trait-axes";
import { resolveGrantAttach } from "../grant-attach";
import {
  addPermissionGrant,
  PERMISSION_MODULE_KEYS,
} from "../permissions";
import { membersOf } from "../members/current";

type Member = typeof memberTable.$inferSelect;

export const createProposalInput = z.object({
  title: z.string().min(1),
  description: z.string().optional(),
  wantsToClaim: z.boolean().optional(),
  suggestedMemberId: z.string().uuid().nullable().optional(),
  suggestedMemberNote: z.string().nullable().optional(),
  // Everything below is optional, offered by /propose's own collapsed
  // "Add more, if you know it" section — a proposer's suggestion, not a
  // commitment. Activation (see activateProposalInput below) still
  // reviews and can freely override every one of these; nothing here
  // bypasses that review.
  suggestedBranchId: z.string().uuid().nullable().optional(),
  suggestedCycleId: z.string().uuid().nullable().optional(),
  suggestedEffort: z.enum(["one_off", "ongoing", "owns_a_thing"]).nullable().optional(),
  suggestedEffortMagnitude: z.record(z.string(), z.unknown()).nullable().optional(),
  suggestedTags: z.array(z.string()).nullable().optional(),
  suggestedCapacity: z.number().int().positive().nullable().optional(),
  suggestedCritical: z.boolean().nullable().optional(),
  suggestedDueDate: z.string().min(1).nullable().optional(),
  suggestedAxisValues: z.record(z.string(), z.number()).nullable().optional(),
});
export type CreateProposalInput = z.infer<typeof createProposalInput>;

/**
 * `viaTokenId` is passed only by the MCP tool layer, when a connected agent
 * proposes on the member's behalf (docs/plans/mcp-interface-plan.md D4). It is
 * deliberately not part of createProposalInput: that schema parses what a
 * browser or REST client sends, and provenance must not be claimable by one.
 */
export async function createProposal(actor: Member, input: CreateProposalInput, opts: { viaTokenId?: string } = {}) {
  if (input.suggestedMemberId) {
    const [suggested] = await db
      .select({ id: member.id })
      .from(member)
      .where(and(eq(member.id, input.suggestedMemberId), membersOf(actor.communityId)));
    if (!suggested) {
      throw new NotFoundError("Suggested member not found in your community");
    }
  }

  const [created] = await db
    .insert(taskProposal)
    .values({
      communityId: actor.communityId,
      title: input.title,
      description: input.description ?? "",
      submittedBy: actor.id,
      wantsToClaim: input.wantsToClaim ?? false,
      suggestedMemberId: input.suggestedMemberId ?? null,
      suggestedMemberNote: input.suggestedMemberNote ?? null,
      suggestedBranchId: input.suggestedBranchId ?? null,
      suggestedCycleId: input.suggestedCycleId ?? null,
      suggestedEffort: input.suggestedEffort ?? null,
      suggestedEffortMagnitude: input.suggestedEffortMagnitude ?? null,
      suggestedTags: input.suggestedTags ?? null,
      suggestedCapacity: input.suggestedCapacity ?? null,
      suggestedCritical: input.suggestedCritical ?? null,
      suggestedDueDate: input.suggestedDueDate ?? null,
      suggestedAxisValues: input.suggestedAxisValues ?? null,
      createdViaTokenId: opts.viaTokenId ?? null,
    })
    .returning();

  return created;
}

// A proposal's event: the task it became once activated (that task's
// own placement is the truth, even when the proposer suggested another
// or none), otherwise the event the proposer suggested. Null means
// community-level — the same "cycle-less" notion the board's scope
// filter uses, so it stays visible whichever event is selected.
const proposalCycleId = sql<string | null>`case when ${taskProposal.activatedTaskId} is not null then ${task.cycleId} else ${taskProposal.suggestedCycleId} end`;

// Each row also says which of the member's agent connections wrote it, when one
// did (D4): the label is the member's own name for the token, shown to the
// reviewer beside the proposal.
export async function listProposals(
  actor: Member,
  filters: { status?: string; cycleScope?: CycleScopeFilter } = {},
) {
  const conditions = [eq(taskProposal.communityId, actor.communityId)];
  if (filters.status) {
    conditions.push(
      eq(taskProposal.status, filters.status as (typeof taskProposal.status.enumValues)[number]),
    );
  }
  if (filters.cycleScope) {
    const { cycleIds, hideCycleless } = filters.cycleScope;
    const scopeParts = [];
    if (cycleIds.length > 0) scopeParts.push(inArray(proposalCycleId, cycleIds));
    if (!hideCycleless) scopeParts.push(sql`${proposalCycleId} is null`);
    if (scopeParts.length === 0) return [];
    conditions.push(or(...scopeParts)!);
  }

  const rows = await db
    .select({ proposal: taskProposal, viaTokenLabel: agentToken.label })
    .from(taskProposal)
    .leftJoin(task, eq(task.id, taskProposal.activatedTaskId))
    .leftJoin(agentToken, eq(taskProposal.createdViaTokenId, agentToken.id))
    .where(and(...conditions))
    .orderBy(desc(taskProposal.createdAt));
  return rows.map((r) => ({ ...r.proposal, viaTokenLabel: r.viaTokenLabel }));
}

/**
 * Whether a task began as a proposal an agent wrote (D4), and on which of the
 * member's connections. A task carries no mark of its own: activating a
 * proposal creates an ordinary task, and the proposal row keeps the link both
 * ways (`activatedTaskId`), so this reads the mark where it already is. The
 * task's title and description are the proposal's unless the reviewer changed
 * them, so a task that began this way is read as the agent's words until a
 * person has said otherwise. Null for any other task.
 */
export async function getTaskProposalOrigin(actor: Member, taskId: string) {
  const [row] = await db
    .select({ proposalId: taskProposal.id, submittedBy: taskProposal.submittedBy, viaTokenLabel: agentToken.label })
    .from(taskProposal)
    .innerJoin(agentToken, eq(taskProposal.createdViaTokenId, agentToken.id))
    .where(and(eq(taskProposal.activatedTaskId, taskId), eq(taskProposal.communityId, actor.communityId)))
    .limit(1);
  return row ?? null;
}

export async function getProposal(actor: Member, proposalId: string) {
  const [row] = await db
    .select()
    .from(taskProposal)
    .where(and(eq(taskProposal.id, proposalId), eq(taskProposal.communityId, actor.communityId)));
  if (!row) {
    throw new NotFoundError("Proposal not found");
  }
  return row;
}

// Whoever's reviewing fills in everything a bare proposal doesn't have
// — same shape as an ordinary task create, minus title/description
// (already on the proposal, but still overridable here) plus an
// optional set of Requirements to attach right away.
export const activateProposalInput = createTaskInput
  .omit({ title: true, description: true })
  .extend({
    title: z.string().min(1).optional(),
    description: z.string().optional(),
    requirements: z.array(createRequirementInput).optional(),
    dependsOnTaskIds: z.array(z.string().uuid()).optional(),
    grantModuleKeys: z.array(z.enum(PERMISSION_MODULE_KEYS)).optional(),
    // Optional — becomes a single confirmed Task Milestone (see below)
    // right after the new task exists, not a real Task field itself.
    dueDate: z.string().min(1).optional(),
    // TraitAxis id -> value, reviewed/overridable exactly like
    // suggestedTags/suggestedEffort — see task-proposal.ts's
    // suggestedAxisValues.
    axisValues: z.record(z.string(), z.number()).optional(),
  });
export type ActivateProposalInput = z.infer<typeof activateProposalInput>;

// Not wrapped in one DB transaction: creating the task, attaching
// requirements, and the best-effort auto-claim each call into their own
// existing (already-transactional-where-it-matters) functions rather
// than a fourth copy of that logic. If a later step fails, the task
// still exists and coordination can finish it by hand through the
// ordinary task/requirement endpoints — an acceptable gap for a
// human-triggered review action, not a hot concurrent path like claim.
export async function activateProposal(
  actor: Member,
  proposalId: string,
  input: ActivateProposalInput,
) {
  const proposalRow = await getProposal(actor, proposalId);
  if (proposalRow.status !== "pending") {
    throw new ConflictError(`Cannot activate a proposal that is ${proposalRow.status}`);
  }

  // Anyone can propose; putting a proposal on the board is a curation act
  // over the branch and event it lands in (docs/plans/permissions-overhaul-
  // plan.md §2.1). Checked once here, so the requirements and dependencies
  // attached below do not each re-ask.
  await requireCuratorFor(actor, { branchId: input.branchId, cycleId: input.cycleId ?? null });

  const [proposer] = await db.select().from(member).where(eq(member.id, proposalRow.submittedBy));

  let newTask = await createTask(
    actor,
    {
      branchId: input.branchId,
      cycleId: input.cycleId,
      phaseId: input.phaseId,
      title: input.title ?? proposalRow.title,
      description: input.description ?? proposalRow.description,
      tags: input.tags,
      effort: input.effort,
      effortMagnitude: input.effortMagnitude,
      capacity: input.capacity,
      openness: input.openness,
      endorsementThreshold: input.endorsementThreshold,
      critical: input.critical,
      browsePeriodEnd: input.browsePeriodEnd,
    },
    proposalRow.submittedBy,
    { skipCurationGate: true },
  );

  const [suggested] = proposalRow.suggestedMemberId
    ? await db.select({ id: member.id }).from(member).where(and(eq(member.id, proposalRow.suggestedMemberId), membersOf(actor.communityId)))
    : [];
  if (suggested) {
    await addSuggestions(db, [{ taskId: newTask.id, memberId: suggested.id, reason: "proposed" }]);
  }

  if (input.axisValues && Object.keys(input.axisValues).length > 0) {
    await setTaskAxisValues(db, newTask.id, input.axisValues);
  }

  for (const req of input.requirements ?? []) {
    await createRequirement(actor, newTask.id, req, { skipCurationGate: true });
  }

  for (const dependsOnTaskId of input.dependsOnTaskIds ?? []) {
    await addTaskDependency(actor, newTask.id, dependsOnTaskId, { skipCurationGate: true });
  }

  // "Permissions granted by this task" (docs/plans/development-plan.md's
  // Phase 64) — deliberately a follow-up write, not folded into
  // createTask above: PermissionGrant.taskId needs a real task row,
  // which doesn't exist until createTask returns. Re-checked here, not
  // just trusted from the caller, with the same per-module rule as the task
  // edit page (resolveGrantAttach, plan §2.2): a module the actor may not
  // attach to the new task is skipped rather than thrown on, which keeps a
  // forged grantModuleKeys field from blocking the rest of an
  // otherwise-legitimate activation.
  if (input.grantModuleKeys && input.grantModuleKeys.length > 0) {
    const decisions = await resolveGrantAttach(actor, newTask, input.grantModuleKeys);
    for (const moduleKey of new Set(input.grantModuleKeys)) {
      if (!decisions.get(moduleKey)?.allowed) continue;
      // Additive: a module another task already grants is now granted by
      // both (plan §2.3); nothing is replaced.
      await addPermissionGrant(actor, moduleKey, newTask.id);
    }
  }

  // Placed before the auto-claim below, deliberately — createTaskMilestone
  // auto-confirms a milestone when the task has no holder yet, so doing
  // this first means the milestone always lands "confirmed" regardless
  // of who's activating, rather than "pending" on a holder who may not
  // exist yet if wantsToClaim ran first.
  if (input.dueDate) {
    await createTaskMilestone(actor, newTask.id, {
      label: "Due date",
      date: { type: "absolute", date: input.dueDate },
    });
  }

  let autoClaimed = false;
  if (proposalRow.wantsToClaim && proposer) {
    try {
      newTask = await claimTask(proposer, newTask.id);
      autoClaimed = true;
    } catch {
      // Best-effort — a Requirement added during activation (or the
      // task somehow already filling) shouldn't block activation
      // itself. The proposer, or coordination, can still claim it.
    }
  }

  await db
    .update(taskProposal)
    .set({ status: "activated", activatedTaskId: newTask.id })
    .where(eq(taskProposal.id, proposalId));

  return { task: newTask, autoClaimed };
}

// Declining mirrors activating (plan §2.1): the proposer may withdraw their
// own proposal, and otherwise it takes a curator over the placement the
// proposal suggests — anyone who curates anywhere when it suggests no branch,
// since the placement is only chosen at activation. Without this any member
// could silently kill every proposal, which is the one way a non-curator gets
// a task on the board when curation is closed (security review M3).
export async function declineProposal(actor: Member, proposalId: string, reason?: string) {
  const proposalRow = await getProposal(actor, proposalId);
  if (proposalRow.status !== "pending") {
    throw new ConflictError(`Cannot decline a proposal that is ${proposalRow.status}`);
  }
  if (proposalRow.submittedBy !== actor.id) {
    const curator = proposalRow.suggestedBranchId
      ? await isCuratorFor(actor, {
          branchId: proposalRow.suggestedBranchId,
          cycleId: proposalRow.suggestedCycleId ?? null,
        })
      : await curatesAnywhere(actor);
    if (!curator) {
      throw new ForbiddenError("Only the proposer or a task curator can decline a proposal");
    }
  }

  const [updated] = await db
    .update(taskProposal)
    .set({ status: "declined", declineReason: reason ?? null })
    .where(eq(taskProposal.id, proposalId))
    .returning();
  return updated;
}
