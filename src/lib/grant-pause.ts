import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import { taskAssignment } from "@/db/schema";

// THE authority rule (docs/plans/permissions-overhaul-plan.md §2.6 and §2.8): a
// member holds what a task grants while they are a real, seated holder of it.
// That is five conditions, all in the one predicate below:
//
//   - not a shadow (a learner trailing a holder carries no authority);
//   - not paused: a handler of a conduct objection can suspend what a holder's task
//     grants, without touching the task or the assignment, until it is settled
//     (a grant_pause row for that task and member, which is keyed on the pair and
//     not on the assignment, so releasing and claiming again does not clear it);
//   - not lapsed: a missed confirmation (confirmation_lapsed_at) keeps the task and
//     takes every grant it carries, at once;
//   - not displaced: an endorsement round opened by objections that did not
//     endorse the holder (displaced_at) ends their authority the same way;
//   - still a member: somebody who left keeps the finished tasks they did, and
//     nothing those tasks grant.
//
// A holder who is merely outgoing (stepped back, handover in progress) is NOT
// excluded: they keep their authority until they actually leave the task, so a
// handover never leaves a gap. is_outgoing on its own therefore never appears in an
// authority query; the lapse and displacement markers carry what "outgoing" used to
// stand in for. (seatedCount in lifecycle.ts makes the same split for capacity: a
// lapsed or displaced seat reads as open, a voluntarily outgoing one stays seated.)
//
// There is no single holder query behind the authority resolvers — each module's
// helper joins task_assignment itself — so every one of them adds this one predicate
// to its conditions. Queries about the TASK (who holds it, how many seats, who to
// message about it, who may finish or park it) deliberately do not: a paused or
// lapsed holder still holds the task, only its grants are gone.
// tests/grant-pause.test.ts walks the source and fails when a grant resolver
// leaves it out.
export const holdsGrants: SQL = and(
  eq(taskAssignment.isShadow, false),
  // Written with the literal table names, not drizzle column objects: the predicate
  // is also used inside UPDATE statements, where drizzle drops the table qualifier
  // and the correlated subquery would compare the pause row with itself.
  sql`not exists (select 1 from grant_pause where grant_pause.task_id = task_assignment.task_id and grant_pause.member_id = task_assignment.member_id)`,
  sql`not exists (select 1 from member where member.id = task_assignment.member_id and member.left_at is not null)`,
  isNull(taskAssignment.confirmationLapsedAt),
  isNull(taskAssignment.displacedAt),
) as SQL;
