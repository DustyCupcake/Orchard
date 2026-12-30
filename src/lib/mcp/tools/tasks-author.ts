import { z } from "zod";
import {
  addDependencyForAgent,
  addMilestoneForAgent,
  addRequirementForAgent,
  createTaskForAgent,
  planTasksForAgent,
  removeDependencyForAgent,
  splitSubtaskForAgent,
  updateTaskForAgent,
} from "@/lib/agents/writes/tasks-author";
import { defineWriteTool } from "../define";

// docs/plans/mcp-interface-plan.md §5.1 and §9 S4b: the single-edit task tools.
// All of them are tasks:write (§10 Q1). What the member may do is decided by the
// lib, as it is for the web UI: these tools are never more able than the member
// is in the app, and a member who does not curate is pointed at propose_task.

const text = (max: number) => z.string().trim().min(1).max(max);
const name = (what: string) => text(100).describe(what);
const taskId = z.string().uuid().describe("The task's id, from list_tasks or search_tasks.");
const effort = z.enum(["one_off", "ongoing", "owns_a_thing"]);
const duration = z.enum(["under_hour", "few_hours", "half_day", "multi_day"]);
const placementNote = "Name the branch, event or phase as in describe_community.";

export const taskAuthorTools = [
  defineWriteTool({
    name: "create_task",
    title: "Create a task",
    description:
      `Creates a task on the board straight away, in the member's name, marked as made by an agent. Only a member who curates the branch and event it lands in can do this (the app's own rule); anyone else is refused and should use propose_task. It starts open to requests and is not claimed. ${placementNote} Give idempotency_key (any unique string) to make a retry safe: a repeat returns the task the first call made. A member's connections may create 200 tasks in 24 hours between them.`,
    area: "tasks",
    verb: "write",
    input: z.object({
      title: text(200).describe("A short title for the task."),
      description: z.string().trim().max(5000).optional().describe("What needs doing and why."),
      branch: name("A branch's name or id."),
      event: name("An event's name or id.").optional(),
      phase: name("A phase's name or id, in that event.").optional(),
      effort: effort.describe("The kind of effort."),
      duration: duration.optional().describe("For a one_off task. Defaults to few_hours."),
      hours_per_week: z.number().min(0).max(80).optional().describe("Required for an ongoing or owns_a_thing task."),
      tags: z.array(text(60)).max(10).optional().describe("Tags in use in the community (describe_community lists them)."),
      capacity: z.number().int().min(1).max(100).optional().describe("How many people it takes. Defaults to 1."),
      critical: z.boolean().optional().describe("Whether the community can't do without it."),
      idempotency_key: text(100).optional().describe("A unique string for this task, so a retry does not make it twice."),
    }),
    handler: async (ctx, input) => createTaskForAgent(ctx, input),
  }),
  defineWriteTool({
    name: "update_task",
    title: "Change a task",
    description:
      `Changes a task's content (title, description, tags, effort, capacity) or placement (branch, event, phase, critical), in the member's name. Content is for a holder of the task or a curator; placement and critical are for a curator at both ends of a move. Holders are told. Cannot change who may take the task (openness), and refuses any task that carries a permission grant. Send only what changes. ${placementNote} Pass event: null to take a task out of its event. A change to effort needs its duration or hours_per_week.`,
    area: "tasks",
    verb: "write",
    idempotent: true,
    input: z.object({
      task_id: taskId,
      title: text(200).optional(),
      description: z.string().trim().max(5000).optional(),
      branch: name("A branch's name or id.").optional(),
      event: name("An event's name or id.").nullable().optional(),
      phase: name("A phase's name or id, in the task's event.").nullable().optional(),
      effort: effort.optional(),
      duration: duration.optional(),
      hours_per_week: z.number().min(0).max(80).optional(),
      tags: z.array(text(60)).max(10).optional(),
      capacity: z.number().int().min(1).max(100).optional(),
      critical: z.boolean().optional(),
    }),
    handler: async (ctx, input) => updateTaskForAgent(ctx, input),
  }),
  defineWriteTool({
    name: "add_requirement",
    title: "Add a requirement to a task",
    description:
      "Adds a requirement that decides who can take a task, in the member's name: a tier (by name), a language, having completed another task, or a custom flag. Only a curator of the task's placement can. Refused for a task that carries a permission grant, or that the requirement points at. The task's holders are told. It cannot be removed through this connection: removing a requirement removes a safety gate, which is a person's decision.",
    area: "tasks",
    verb: "write",
    input: z.object({
      task_id: taskId,
      type: z.enum(["tier", "language", "completed_task", "custom"]),
      mode: z.enum(["individual_gate", "group_coverage", "soft_priority"]).optional().describe("Defaults to individual_gate: a person must meet it to take the task."),
      tier: name("For type tier: the tier's name.").optional(),
      language: text(60).optional().describe("For type language."),
      completed_task_id: z.string().uuid().optional().describe("For type completed_task: the task that must have been completed."),
      flag: text(100).optional().describe("For type custom: the flag's name."),
    }),
    handler: async (ctx, input) => addRequirementForAgent(ctx, input),
  }),
  defineWriteTool({
    name: "add_dependency",
    title: "Make a task depend on another",
    description:
      "Says a task can't be finished until another is, in the member's name. Only a curator of the dependent task's placement can. Refuses a cycle and a repeat, and a task that carries a permission grant at either end. The task's holders are told.",
    area: "tasks",
    verb: "write",
    input: z.object({ task_id: taskId.describe("The task that waits."), depends_on_task_id: z.string().uuid().describe("The task it waits for.") }),
    handler: async (ctx, input) => addDependencyForAgent(ctx, input),
  }),
  defineWriteTool({
    name: "remove_dependency",
    title: "Remove a task's dependency",
    description:
      "Removes the dependency of one task on another, in the member's name. Only a curator of the dependent task's placement can. Refused if either task carries a permission grant. The task's holders are told. Undoing it means calling add_dependency.",
    area: "tasks",
    verb: "write",
    destructive: true,
    input: z.object({ task_id: taskId.describe("The task that waits."), depends_on_task_id: z.string().uuid().describe("The task it waited for.") }),
    handler: async (ctx, input) => removeDependencyForAgent(ctx, input),
  }),
  defineWriteTool({
    name: "add_milestone",
    title: "Add a milestone to a task",
    description:
      `Adds a dated milestone to a task, in the member's name. Any member may (but not on a task that carries a permission grant); it is pending until a holder confirms it, unless the member holds the task or nobody does. date is YYYY-MM-DD. To date it relative to the event or a phase, give relative_to (event or phase), with basis and offset_days together if you want an offset. ${placementNote}`,
    area: "tasks",
    verb: "write",
    input: z.object({
      task_id: taskId,
      label: text(200),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").describe("The date, YYYY-MM-DD."),
      is_deadline: z.boolean().optional().describe("Whether it is the task's deadline. Only one milestone is."),
      relative_to: z.enum(["event", "phase"]).optional(),
      phase: name("For relative_to phase: the phase's name.").optional(),
      basis: z.enum(["start", "end", "between"]).optional(),
      offset_days: z.number().int().optional(),
    }),
    handler: async (ctx, input) => addMilestoneForAgent(ctx, input),
  }),
  defineWriteTool({
    name: "split_subtask",
    title: "Split a subtask off a task",
    description:
      "Creates a subtask of a task, in the member's name, in the parent's branch and event. For a current holder of the parent or a curator, and not for a parent that carries a permission grant. It starts open to requests. A member's connections may create 200 tasks in 24 hours between them, subtasks included.",
    area: "tasks",
    verb: "write",
    input: z.object({
      task_id: taskId.describe("The parent task."),
      title: text(200),
      description: z.string().trim().max(5000).optional(),
      effort,
      duration: duration.optional().describe("For a one_off task. Defaults to few_hours."),
      hours_per_week: z.number().min(0).max(80).optional().describe("Required for an ongoing or owns_a_thing task."),
      tags: z.array(text(60)).max(10).optional(),
      capacity: z.number().int().min(1).max(100).optional(),
    }),
    handler: async (ctx, input) => splitSubtaskForAgent(ctx, input),
  }),
  defineWriteTool({
    name: "plan_tasks",
    title: "Plan a graph of tasks",
    description:
      `Creates a whole task graph at once: tasks, their dependencies, requirements, milestones and subtasks, in the member's name, marked as made by an agent. It is all or nothing, and it defaults to dry_run: true, which writes nothing and returns exactly what would be created plus every error and warning. Review that, then call again with dry_run false and an idempotency_key (any unique string; a retry with the same key returns the first result instead of making the graph twice). At most 100 tasks a call, and a member's connections may create 200 tasks in 24 hours between them. Only a member who curates every branch and event the tasks land in can use it; anyone else is refused and should use propose_task. Give each task a ref of your own (unique in the call); dependsOn and parent take a ref, or the id of an existing task. A task with a parent is a subtask: it takes its parent's branch, event and phase, so leave those out. event (for the plan) and each branch and phase are names or ids as in describe_community. It will not refer to a task that carries a permission grant, and cannot create branches or attach grants.`,
    area: "tasks",
    verb: "write",
    input: z.object({
      dry_run: z.boolean().default(true).describe("Defaults to true: validate and preview, write nothing. Pass false to create."),
      event: name("An event's name or id, for every task in the plan. Omit for tasks outside every event.").optional(),
      idempotency_key: text(100).optional().describe("A unique string for this plan, so a retry does not make it twice."),
      tasks: z
        .array(
          z.object({
            ref: text(60).describe("Your own handle for the task, unique in this call."),
            title: text(200),
            description: z.string().trim().max(5000).optional(),
            branch: name("A branch's name or id. Leave out for a subtask.").optional(),
            phase: name("A phase's name or id, in the plan's event.").optional(),
            parent: text(100).optional().describe("A ref in this call, or an existing task's id: makes this a subtask."),
            effort,
            duration: duration.optional().describe("For a one_off task. Defaults to few_hours."),
            hours_per_week: z.number().min(0).max(80).optional().describe("Required for an ongoing or owns_a_thing task."),
            capacity: z.number().int().min(1).max(100).optional(),
            openness: z.enum(["open", "request", "coordination_approved"]).optional().describe("Who may take it. Defaults to request."),
            critical: z.boolean().optional(),
            tags: z.array(text(60)).max(10).optional(),
            dependsOn: z.array(text(100)).max(50).optional().describe("Refs in this call, or ids of existing tasks, that must finish first."),
            requirements: z
              .array(
                z.object({
                  type: z.enum(["tier", "language", "completed_task", "custom"]),
                  mode: z.enum(["individual_gate", "group_coverage", "soft_priority"]).optional(),
                  tier: name("For type tier: the tier's name.").optional(),
                  language: text(60).optional(),
                  completed_task_id: z.string().uuid().optional(),
                  flag: text(100).optional(),
                }),
              )
              .max(20)
              .optional(),
            milestones: z
              .array(
                z.object({
                  label: text(200),
                  date: z.object({
                    type: z.enum(["absolute", "relative"]),
                    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD"),
                    parent: z.enum(["event", "phase"]).optional().describe("For a relative date: what it is measured from."),
                    phase: name("For a date relative to a phase: the phase's name.").optional(),
                    basis: z.enum(["start", "end", "between"]).optional(),
                    value: z.number().int().optional().describe("Days' offset; give with basis."),
                  }),
                  is_deadline: z.boolean().optional(),
                }),
              )
              .max(20)
              .optional(),
          }),
        )
        .min(1)
        .max(1000),
    }),
    handler: async (ctx, input) => planTasksForAgent(ctx, input),
  }),
];
