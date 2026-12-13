import { eq } from "drizzle-orm";
import { db } from "@/db";
import { branch, cycle } from "@/db/schema";
import { AppError } from "@/lib/errors";
import { createProposal, createProposalInput } from "@/lib/proposals";
import { addComment, addCommentInput } from "@/lib/tasks/notes";
import type { AgentContext } from "../auth";
import { resolveNamed, taskUrl } from "../reads/tasks";

// docs/plans/mcp-interface-plan.md §5.1 and §9 S2: the two writes that ship
// before the curation gate, `propose_task` and `add_comment`. Both end at a
// person (a proposal waits for review, a comment is a comment) and both call
// the same lib functions the app's own forms and routes call, with the same
// zod input schemas, so what is valid and who may do it is decided in one
// place. What this layer adds is three things the app has no need of: names in
// place of ids, a mark on what the agent created saying which of the member's
// connections wrote it (D4), and a result that says where a person can see it.

export type ProposeTaskArgs = {
  title: string;
  description?: string;
  branch?: string;
  event?: string;
  effort?: "one_off" | "ongoing" | "owns_a_thing";
  duration?: "under_hour" | "few_hours" | "half_day" | "multi_day";
  hours_per_week?: number;
  tags?: string[];
  capacity?: number;
  critical?: boolean;
  due_date?: string;
};

export function proposalsUrl(): string {
  const base = process.env.APP_URL?.replace(/\/+$/, "");
  return `${base ?? ""}/proposals`;
}

export async function proposeTaskForAgent(ctx: AgentContext, args: ProposeTaskArgs) {
  const actor = ctx.member;

  const [branchRows, cycleRows] = await Promise.all([
    args.branch
      ? db.select({ id: branch.id, name: branch.name }).from(branch).where(eq(branch.communityId, actor.communityId))
      : Promise.resolve([]),
    args.event
      ? db.select({ id: cycle.id, name: cycle.name }).from(cycle).where(eq(cycle.communityId, actor.communityId))
      : Promise.resolve([]),
  ]);

  // The same magnitude shapes /propose builds from its form: a duration bucket
  // for a one-off, hours a week for anything that goes on.
  let effortMagnitude: Record<string, unknown> | null = null;
  if (args.effort === "one_off") effortMagnitude = { duration: args.duration ?? "few_hours" };
  else if (args.effort) {
    if (args.hours_per_week === undefined) throw new AppError("An ongoing or owns-a-thing proposal needs hours_per_week");
    effortMagnitude = { hours_per_week: args.hours_per_week };
  }
  if (!args.effort && (args.duration || args.hours_per_week !== undefined)) {
    throw new AppError("Say which effort it is (one_off, ongoing or owns_a_thing) to give a duration or hours per week");
  }

  // Not offered to an agent: wantsToClaim (claiming is a personal commitment,
  // which is the reserved `act` verb, D3) and naming another member for it.
  const input = createProposalInput.parse({
    title: args.title,
    description: args.description ?? "",
    suggestedBranchId: args.branch ? resolveNamed("branch", args.branch, branchRows).id : null,
    suggestedCycleId: args.event ? resolveNamed("event", args.event, cycleRows).id : null,
    suggestedEffort: args.effort ?? null,
    suggestedEffortMagnitude: effortMagnitude,
    suggestedTags: args.tags && args.tags.length > 0 ? args.tags : null,
    suggestedCapacity: args.capacity ?? null,
    suggestedCritical: args.critical ?? null,
    suggestedDueDate: args.due_date ?? null,
  });

  const created = await createProposal(actor, input, { viaTokenId: ctx.token.id });
  return {
    proposal: {
      id: created.id,
      title: created.title,
      status: created.status,
      url: proposalsUrl(),
      via_agent: true,
    },
    note: "This is a proposal, not a task. It waits in the community's review queue until a person activates it onto the board.",
  };
}

export type AddCommentArgs = { task_id: string; body: string };

export async function addCommentForAgent(ctx: AgentContext, args: AddCommentArgs) {
  const input = addCommentInput.parse({ body: args.body });
  const created = await addComment(ctx.member, args.task_id, input, { viaTokenId: ctx.token.id });
  return {
    comment: {
      id: created.id,
      task_id: created.taskId,
      url: taskUrl(created.taskId),
      created_at: created.createdAt.toISOString(),
      via_agent: true,
    },
    note: "The comment is visible to every member now, marked as written by an agent on your connection.",
  };
}
