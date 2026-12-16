import { and, eq, inArray, isNull, or, type SQL } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { member, openPermissionGrant, permissionGrant, task, taskAssignment } from "@/db/schema";
import { ForbiddenError, NotFoundError } from "./errors";
import { isModuleOpenToEveryone, type PermissionModuleKey } from "./permissions";
import { founderBootstrapFor } from "./founder";
import { isAdmin, isAdminHolder } from "./settings/admins";
import { holdsGrants } from "./grant-pause";

type Member = typeof member.$inferSelect;

// Task curation — who may *shape* tasks (docs/plans/permissions-overhaul-
// plan.md §2.1, §3): create one directly, activate a proposal onto the
// board, change a task's branch / event / phase / criticality / openness,
// add or remove requirements and dependencies, and delete a task that
// someone else made or that is already claimed.
//
// Modelled on src/lib/coordination.ts, and deliberately a separate pair of
// modules rather than "whoever coordinates": every gate in the codebase
// asks about *curation*, never coordination, so a community that wants to
// split "matching people" from "shaping tasks" moves the grant to another
// task and nothing else changes. Coordination tasks carry the matching
// curation grant by default (migration 0142), so the two read as one until
// someone separates them.
export const CURATION_MODULE_KEYS = [
  "task_curation",
  "community_task_curation",
] as const satisfies readonly PermissionModuleKey[];

// Where a piece of work sits. `cycleId: null` is a task outside every event.
export interface CurationPlacement {
  branchId: string;
  cycleId: string | null;
}

// The actor's curation coverage, resolved once so a loop (pack import, a
// move that needs both ends) does not repeat the query. Placement is the
// scope, exactly as for coordination:
//
// - `open`: either curation module is open to everyone — covers everything.
// - `communityWide`: a cycle-less community_task_curation task. Covers
//   every branch and every event, including ones made later.
// - `cycleIds`: a curation task placed in an event, *whichever module
//   granted it* — that whole event, any branch.
// - `branchIds`: a cycle-less task_curation task — that branch, across
//   every event.
//
// This is resolveCoordinationCoverage's rule exactly (placement first,
// module second), so the default coordination task, which carries both
// grants, curates precisely what it coordinates.
//
// `isAdmin` is not part of this: admin is checked last and only when
// coverage has already said no, so the common path costs the grant query
// alone. Shadows never count (same filter as every resolver).
export interface CurationCoverage {
  open: boolean;
  communityWide: boolean;
  cycleIds: Set<string>;
  branchIds: Set<string>;
}

//
// Two things that make "closed" less closed than it reads (plan §4, security
// review M4), and are deliberate: (1) the module counts as open when EITHER
// key is open, so closing `task_curation` while `community_task_curation`
// stays open leaves everything open; (2) admin is the last resort, and
// `isAdmin` is true for every member while Admin is open to everyone or the
// community is still in the Admins bootstrap (no admin task held yet), so
// until Admins is really held, a closed curation module still lets everyone
// in. Anything that must not follow either rule asks for real curation
// (isRealCuratorFor) or a real admin (isAdminHolder) instead.
export async function resolveCurationCoverage(
  actor: Member,
  options: { ignoreOpen?: boolean } = {},
): Promise<CurationCoverage> {
  const coverage: CurationCoverage = {
    open: false,
    communityWide: false,
    cycleIds: new Set(),
    branchIds: new Set(),
  };

  // Open first, above the join: nothing to join for a community that
  // granted no curation task at all, and it is the state every existing
  // community starts in.
  const openRows = options.ignoreOpen
    ? []
    : await db
        .select({ moduleKey: openPermissionGrant.moduleKey })
        .from(openPermissionGrant)
        .where(
          and(
            eq(openPermissionGrant.communityId, actor.communityId),
            inArray(openPermissionGrant.moduleKey, [...CURATION_MODULE_KEYS]),
          ),
        );
  if (openRows.length > 0) {
    coverage.open = true;
    return coverage;
  }

  // The founder of a fresh community curates everything until someone holds
  // community coordination (src/lib/founder.ts). Not for real curation
  // (`ignoreOpen`): that asks who actually holds the grant.
  if (!options.ignoreOpen && (await founderBootstrapFor(actor)).curator) {
    coverage.communityWide = true;
    return coverage;
  }

  const rows = await db
    .select({
      moduleKey: permissionGrant.moduleKey,
      branchId: task.branchId,
      cycleId: task.cycleId,
    })
    .from(permissionGrant)
    .innerJoin(task, eq(task.id, permissionGrant.taskId))
    .innerJoin(
      taskAssignment,
      and(
        eq(taskAssignment.taskId, task.id),
        eq(taskAssignment.isShadow, false),
        holdsGrants,
      ),
    )
    .where(
      and(
        eq(permissionGrant.communityId, actor.communityId),
        inArray(permissionGrant.moduleKey, [...CURATION_MODULE_KEYS]),
        eq(task.communityId, actor.communityId),
        eq(taskAssignment.memberId, actor.id),
      ),
    );

  for (const r of rows) {
    // Placement first, module second, as in coordination.
    if (r.cycleId !== null) coverage.cycleIds.add(r.cycleId);
    else if (r.moduleKey === "community_task_curation") coverage.communityWide = true;
    else coverage.branchIds.add(r.branchId);
  }
  return coverage;
}

export function curationCovers(coverage: CurationCoverage, placement: CurationPlacement): boolean {
  if (coverage.open || coverage.communityWide) return true;
  if (coverage.branchIds.has(placement.branchId)) return true;
  if (placement.cycleId === null) return false;
  return coverage.cycleIds.has(placement.cycleId);
}

// "May this actor shape work at these placements?" — every placement must
// be covered (a move needs the source and the destination). Admin is the
// last resort and keeps full reach for structure (plan §3 step 4).
export async function isCuratorFor(
  actor: Member,
  ...placements: CurationPlacement[]
): Promise<boolean> {
  const coverage = await resolveCurationCoverage(actor);
  if (placements.every((p) => curationCovers(coverage, p))) return true;
  return isAdmin(actor);
}

// What this actor's curation reaches, as the gate itself sees it: the coverage
// (open to everyone, the founder's stand-in, community-wide, these branches and
// events) and whether Admin is their fallback (`isCuratorFor`'s last step). For a
// read-only answer to "what would I be allowed to do here?" — whoami's curation
// block, the token form's sentence — built from the same two functions the gate
// calls, so it cannot be a second opinion that drifts from it.
export async function resolveCurationReach(
  actor: Member,
): Promise<{ coverage: CurationCoverage; adminFallback: boolean }> {
  const coverage = await resolveCurationCoverage(actor);
  return { coverage, adminFallback: await isAdmin(actor) };
}

// "Does this actor curate *anywhere*?" — for a control whose placement is
// chosen afterwards (the proposal activation form), where the server still
// gates the placement actually picked. Open, community-wide, any branch or
// any event counts; so does Admin.
export async function curatesAnywhere(actor: Member): Promise<boolean> {
  const c = await resolveCurationCoverage(actor);
  if (c.open || c.communityWide || c.branchIds.size > 0 || c.cycleIds.size > 0) return true;
  return isAdmin(actor);
}

// Curation that was *granted*, ignoring the open default. For the one act
// curation shipped open must not widen: deleting a task someone else made or
// that is claimed, which only the creator (unclaimed) could ever do. A
// community that closes curation gets the same answer from both functions.
//
// The admin fallback is a *held* Admins task (isAdminHolder), never isAdmin:
// isAdmin is true for every member while Admin is open or in bootstrap, which
// would let anyone delete anyone's task in exactly the communities this
// function exists to protect.
export async function isRealCuratorFor(
  actor: Member,
  ...placements: CurationPlacement[]
): Promise<boolean> {
  const coverage = await resolveCurationCoverage(actor, { ignoreOpen: true });
  if (placements.every((p) => curationCovers(coverage, p))) return true;
  return isAdminHolder(actor);
}

export async function requireCuratorFor(
  actor: Member,
  ...placements: CurationPlacement[]
): Promise<void> {
  if (!(await isCuratorFor(actor, ...placements))) {
    throw new ForbiddenError("Only a task curator for this part of the community can do this");
  }
}

// For bulk writes (a pack import, an event clone) that create many tasks:
// coverage and the admin answer are resolved once, then each placement is
// checked against them. The returned function throws ForbiddenError.
export async function curationChecker(
  actor: Member,
): Promise<(...placements: CurationPlacement[]) => Promise<void>> {
  const coverage = await resolveCurationCoverage(actor);
  let admin: boolean | undefined;
  return async (...placements) => {
    if (placements.every((p) => curationCovers(coverage, p))) return;
    admin ??= await isAdmin(actor);
    if (!admin) {
      throw new ForbiddenError("Only a task curator for this part of the community can do this");
    }
  };
}

// The task's own placement is what its requirements, dependencies and
// structure are curated at. NotFound first, so a task in another community
// reads as missing rather than forbidden.
//
// `executor` is the transaction the caller is writing in, when the task may have
// been made in it and not yet committed.
export async function requireCuratorForTask(actor: Member, taskId: string, executor: DbOrTx = db): Promise<void> {
  const [row] = await executor
    .select({ branchId: task.branchId, cycleId: task.cycleId })
    .from(task)
    .where(and(eq(task.id, taskId), eq(task.communityId, actor.communityId)));
  if (!row) throw new NotFoundError("Task not found");
  await requireCuratorFor(actor, { branchId: row.branchId, cycleId: row.cycleId });
}

// Whether the module is open — what Settings and pages read to say
// "anyone can shape tasks". Either key counts, as in the resolver.
export async function isCurationOpen(communityId: string): Promise<boolean> {
  return (
    (await isModuleOpenToEveryone(communityId, "task_curation")) ||
    (await isModuleOpenToEveryone(communityId, "community_task_curation"))
  );
}

// Opens both curation modules to everyone, with no member having decided it
// (`openedBy` is null). Migration 0141 did exactly this for every community
// that existed then; communities created since slice 8 start CLOSED, with the
// founder bootstrap (src/lib/founder.ts) and the setup walkthrough
// (src/lib/founding-setup.ts) instead, so nothing calls this on creation any
// more. Kept for tests that need the legacy open state.
export async function openCurationForNewCommunity(
  communityId: string,
  executor: Pick<typeof db, "insert"> = db,
): Promise<void> {
  await executor
    .insert(openPermissionGrant)
    .values(CURATION_MODULE_KEYS.map((moduleKey) => ({ communityId, moduleKey, openedBy: null })))
    .onConflictDoNothing();
}

// The real (seated, grants not paused) curators of a placement, for the few
// notices that should reach them: whoever holds a curation task whose placement
// covers it (the same placement-first rule resolveCurationCoverage applies). Open
// curation or the founder's stand-in is not expanded into "everyone": it yields
// nobody to name, like listCoordinatorIdsForScope.
export async function listCuratorIdsForScope(
  communityId: string,
  scope: { branchId: string; cycleId: string | null },
): Promise<Set<string>> {
  const covers: (SQL | undefined)[] = [
    and(eq(permissionGrant.moduleKey, "community_task_curation"), isNull(task.cycleId)),
    and(eq(permissionGrant.moduleKey, "task_curation"), isNull(task.cycleId), eq(task.branchId, scope.branchId)),
  ];
  if (scope.cycleId !== null) covers.push(eq(task.cycleId, scope.cycleId));
  const rows = await db
    .selectDistinct({ memberId: taskAssignment.memberId })
    .from(permissionGrant)
    .innerJoin(task, eq(task.id, permissionGrant.taskId))
    .innerJoin(taskAssignment, and(eq(taskAssignment.taskId, task.id), holdsGrants))
    .where(
      and(
        eq(permissionGrant.communityId, communityId),
        inArray(permissionGrant.moduleKey, [...CURATION_MODULE_KEYS]),
        eq(task.communityId, communityId),
        or(...covers)!,
      ),
    );
  return new Set(rows.map((r) => r.memberId));
}
