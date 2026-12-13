import { z } from "zod";
import { addCommentForAgent, proposeTaskForAgent } from "@/lib/agents/writes/tasks";
import { defineWriteTool } from "../define";

// docs/plans/mcp-interface-plan.md §5.1 and §9 S2: the two writes that come
// before the curation gate (D9). Each ends at a person. Neither is idempotent,
// so a client that retries after a timeout may leave two; they say so.

const text = (max: number) => z.string().trim().min(1).max(max);

export const taskWriteTools = [
  defineWriteTool({
    name: "propose_task",
    title: "Propose a task",
    description:
      "Puts a task idea in the community's proposal queue, in the member's name. It is only a proposal: it does not create a task, claim anything or reach the board until a person reviews and activates it, and the reviewer sees that an agent wrote it. It cannot carry requirements, milestones or dependencies. Name the branch or event as in describe_community. Not idempotent: calling twice makes two proposals.",
    area: "tasks",
    verb: "write",
    input: z.object({
      title: text(200).describe("A short title for the task."),
      description: z.string().trim().max(5000).optional().describe("What needs doing and why."),
      branch: z.string().trim().min(1).max(100).optional().describe("A branch's name or id. See describe_community."),
      event: z.string().trim().min(1).max(100).optional().describe("An event's name or id. See describe_community."),
      effort: z.enum(["one_off", "ongoing", "owns_a_thing"]).optional().describe("The kind of effort, if you know it."),
      duration: z
        .enum(["under_hour", "few_hours", "half_day", "multi_day"])
        .optional()
        .describe("For a one_off task. Defaults to few_hours when effort is one_off."),
      hours_per_week: z.number().min(0).max(80).optional().describe("Required for an ongoing or owns_a_thing task."),
      tags: z.array(text(60)).max(10).optional().describe("Tags in use in the community (describe_community lists them)."),
      capacity: z.number().int().min(1).max(100).optional().describe("How many people it takes."),
      critical: z.boolean().optional().describe("Whether the community can't do without it."),
      due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional().describe("A due date, YYYY-MM-DD."),
    }),
    handler: async (ctx, input) => proposeTaskForAgent(ctx, input),
  }),
  defineWriteTool({
    name: "add_comment",
    title: "Comment on a task",
    description:
      "Adds a comment to a task's thread, in the member's name. It appears at once to every member, marked as written by an agent. Comments are public to the community: do not include anything private. Not idempotent: calling twice posts twice.",
    area: "tasks",
    verb: "write",
    input: z.object({
      task_id: z.string().uuid().describe("The task's id, from list_tasks or search_tasks."),
      body: text(4000).describe("The comment, in plain text."),
    }),
    handler: async (ctx, input) => addCommentForAgent(ctx, input),
  }),
];
