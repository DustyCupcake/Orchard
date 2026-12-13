import { isNull } from "drizzle-orm";
import { taskAssignment } from "@/db/schema";

// The grant pause (docs/plans/permissions-overhaul-plan.md §2.8): a handler of a
// conduct objection can suspend what a holder's task grants, without touching the
// task or the assignment, until the objection is settled.
//
// There is no single holder query behind the authority resolvers — each module's
// helper joins task_assignment itself — so the pause is one column
// (task_assignment.grants_paused_at) and this one predicate. Every query that
// answers "does this member hold a task that grants X?" adds it beside its
// is_shadow / is_outgoing conditions. Queries about the TASK (who holds it, how
// many seats, who to message about it, who may finish or park it) deliberately
// do not: a paused holder still holds the task, only its grants are suspended.
// tests/grant-pause.test.ts walks the source and fails when a grant resolver
// leaves it out.
export const holdsGrants = isNull(taskAssignment.grantsPausedAt);
