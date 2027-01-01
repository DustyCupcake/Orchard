import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import { community, member, permissionGrant, task, taskAssignment } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { holdsGrants } from "./grant-pause";
import { membersOf } from "./members/current";

type Member = typeof memberTable.$inferSelect;

// The founder bootstrap (docs/plans/permissions-overhaul-plan.md §4.1).
//
// A community created fresh by getOrCreateCommunity starts with curation
// closed and `community.foundingBootstrap` set. Until someone holds the tasks
// that replace them, one person stands in:
//
// - as ADMIN until a task carrying the admin grant has a holder (the
//   `adminsEverClaimed` latch, set by whichever route first gives an Admins
//   task a holder), and
// - as CURATOR, community-wide, until a cycle-less task carrying
//   `community_coordination` or `community_task_curation` has had a holder (the
//   `curatorsEverClaimed` latch, set the same way and never cleared: a paused,
//   lapsed or displaced holder later does not bring the stand-in back).
//
// The two end independently, each when its own replacement exists, so once
// both are held the founder is an ordinary member again unless they hold the
// tasks themselves (which is what the walkthrough's claim step is for).
//
// Who is the founder: the earliest member of the community (joinedAt, then
// id). Nothing else is needed. Sign-up is the only way the first member can
// exist, nobody else can be in the community before them, and a fresh
// install's first login is the founder's. An explicit founder column would
// need setting at the moment the first member is created, in four different
// provisioning paths; "earliest member" gives the same answer with no
// bookkeeping.
//
// What this changes, and what it deliberately does not:
//
// - Before slice 8 the Admins bootstrap was "every member" (requireAdmins), and
//   a closed curation module still let everyone in through it (plan §4, "Closed
//   is only as closed as Admin is"). In a founding community that state is
//   narrowed to the founder alone, because an open door (a second member can
//   arrive by magic link at once) would make "closed by default" untrue on the
//   first day. Communities that existed before slice 8 have the flag false and
//   keep the old every-member bootstrap exactly as it was.
// - Acts that must not follow the bootstrap (isRealCuratorFor,
//   isAdminHolder: deleting someone else's task, importing a pack with
//   grants) still ignore it: the founder gets those by holding the tasks.

export interface FounderBootstrap {
  // The actor stands in as admin (requireAdmins passes them).
  admin: boolean;
  // The actor stands in as a community-wide curator.
  curator: boolean;
}

const NONE: FounderBootstrap = { admin: false, curator: false };

// The earliest member of a community, or null when it has none.
export async function getFounderId(communityId: string): Promise<string | null> {
  const [row] = await db
    .select({ id: member.id })
    .from(member)
    .where(membersOf(communityId))
    .orderBy(asc(member.joinedAt), asc(member.id))
    .limit(1);
  return row?.id ?? null;
}

// Whether a cycle-less task carrying any of `moduleKeys` has a real holder
// (the authority rule in grant-pause.ts). Cycle-less: an event-placed one covers one
// event only, so it does not end a *community-wide* stand-in.
export async function communityWideModuleHeld(
  communityId: string,
  moduleKeys: readonly ("community_coordination" | "community_task_curation")[],
): Promise<boolean> {
  const [row] = await db
    .select({ taskId: task.id })
    .from(permissionGrant)
    .innerJoin(task, eq(task.id, permissionGrant.taskId))
    .innerJoin(
      taskAssignment,
      and(
        eq(taskAssignment.taskId, task.id),
        holdsGrants,
      ),
    )
    .where(
      and(
        eq(permissionGrant.communityId, communityId),
        inArray(permissionGrant.moduleKey, [...moduleKeys]),
        eq(task.communityId, communityId),
        isNull(task.cycleId),
      ),
    )
    .limit(1);
  return Boolean(row);
}

// What the actor stands in for right now. Cheap for the common case (a
// community that is not a founding one is one indexed read, and an actor who
// is not the founder costs one more).
export async function founderBootstrapFor(actor: Member): Promise<FounderBootstrap> {
  const [row] = await db
    .select({
      founding: community.foundingBootstrap,
      adminsEverClaimed: community.adminsEverClaimed,
      curatorsEverClaimed: community.curatorsEverClaimed,
    })
    .from(community)
    .where(eq(community.id, actor.communityId));
  if (!row?.founding) return NONE;

  const adminActive = !row.adminsEverClaimed;
  const founderId = await getFounderId(actor.communityId);
  // A founding community whose founder is gone (there is no way to be in one
  // without a member, but a deleted member row is a state worth surviving)
  // falls back to the old behaviour rather than locking everyone out.
  if (founderId === null || founderId !== actor.id) return NONE;

  // Latched, like the admin half: once such a task has had a real holder the
  // stand-in is over for good, however that holder fares afterwards. The live
  // read stays as well for a community whose holder predates the latch.
  const curatorActive =
    !row.curatorsEverClaimed &&
    !(await communityWideModuleHeld(actor.communityId, ["community_coordination", "community_task_curation"]));
  return { admin: adminActive, curator: curatorActive };
}

// For requireAdmins: in a founding community with Admins never held, who may
// pass. `undefined` means "not in the narrowed state, carry on with the old
// rules".
export async function narrowedAdminBootstrap(actor: Member): Promise<"founder" | "not_founder" | undefined> {
  const [row] = await db
    .select({ founding: community.foundingBootstrap, adminsEverClaimed: community.adminsEverClaimed })
    .from(community)
    .where(eq(community.id, actor.communityId));
  if (!row?.founding || row.adminsEverClaimed) return undefined;
  const founderId = await getFounderId(actor.communityId);
  if (founderId === null) return undefined;
  return founderId === actor.id ? "founder" : "not_founder";
}
