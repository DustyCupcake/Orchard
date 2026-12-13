import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import { branch, community, cycle, member, permissionGrant, task, taskAssignment } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { AppError, NotFoundError } from "./errors";
import { getFounderId } from "./founder";
import { isModuleEnabled, MODULE_DEFINITIONS } from "./modules";
import {
  addPermissionGrant,
  PERMISSION_MODULE_HINTS,
  PERMISSION_MODULE_LABELS,
  type PermissionModuleKey,
} from "./permissions";
import { requireAdmins } from "./settings/admins";
import { claimTask } from "./tasks/lifecycle";
import { createTask } from "./tasks/crud";

type Member = typeof memberTable.$inferSelect;

// The founding setup walkthrough (docs/plans/permissions-overhaul-plan.md
// §4.1), in the style of src/lib/getting-started.ts: its steps are COMPUTED,
// never ticked. A step is done because the thing it asks for exists (a time
// zone, a branch, an Admins task with a holder), so an existing community
// that opens the walkthrough from Settings sees only what is missing, and a
// step comes back by itself if its thing is taken away. It is a signpost,
// never a gate: nothing reads it to decide whether somebody may do anything.
//
// Every write here goes through the library function the Settings screen
// already uses (updateCommunity, createBranch, createCycle, createTask,
// addPermissionGrant, setBranchPermissionLinks, claimTask), so every gate and
// every change-log line is the one it always was. What makes them pass in a
// brand-new community is the founder bootstrap (src/lib/founder.ts).

export type SetupStepKey = "basics" | "organisation" | "modules" | "who_holds" | "claim";

export interface SetupStep {
  key: SetupStepKey;
  title: string;
  /** One line under the title: what is in place when done, what is asked when not. */
  detail: string;
  done: boolean;
  href: string;
}

export interface FoundingSetup {
  steps: SetupStep[];
  doneCount: number;
  totalCount: number;
  /** The first step not yet done; null when complete. */
  next: SetupStep | null;
}

// The default name getOrCreateCommunity gives a community when
// COMMUNITY_NAME is not set. A community still called this has not had its
// basics done.
export const PLACEHOLDER_COMMUNITY_NAME = "My Community";

// ---------------------------------------------------------------------------
// The confirmation seam.
//
// Slice 7 (confirmation and admin succession) adds `task.confirmation_required`
// and `task.confirmation_period_months` and `community.default_confirmation_
// period_months` in migration 0141. Slice 8 was built in parallel and does not
// have those columns, so the preset step collects the choice ("holders confirm
// they are continuing") and passes it here, and this is the ONE place the merge
// wires up.
//
// TODO(slice 7 merge): set CONFIRMATION_SEAM_WIRED to true and make
// applyConfirmationChoice write `confirmationRequired` on the task (leave the
// period null so the community default applies). Then replace the review
// row's placeholder in setupDefaultsReview with the community's default
// period, and drop the "not available yet" copy on /setup/who-holds.
export const CONFIRMATION_SEAM_WIRED = false;

export async function applyConfirmationChoice(request: {
  actor: Member;
  taskId: string;
  confirmationRequired: boolean;
}): Promise<void> {
  void request;
  if (!CONFIRMATION_SEAM_WIRED) return;
  // TODO(slice 7 merge): await db.update(task).set({ confirmationRequired: request.confirmationRequired }).where(eq(task.id, request.taskId));
}

// ---------------------------------------------------------------------------
// Presets: the permission-holding tasks the founder can trim.

// Which permission module owns each community module that needs an owner.
// `budget` is in the sensitive tier (admin-only to attach), which is fine
// here: the walkthrough is only open to somebody who passes requireAdmins.
const MODULE_OWNER_PERMISSION: Record<string, PermissionModuleKey> = {
  budget: "budget",
  kitchen: "kitchen",
  shifts: "shift_management",
  recruitment: "recruitment",
  spatial_planning: "spatial_planning",
  event_scheduling: "event_scheduling_owner",
};

const MODULE_OWNER_TITLE: Record<string, string> = {
  budget: "Budget owner",
  kitchen: "Kitchen owner",
  shifts: "Shift management",
  recruitment: "Recruitment",
  spatial_planning: "Spatial planning",
  event_scheduling: "Programme owner",
};

export type SetupPresetKey = string; // "admin" | "community_coordination" | `branch:${id}` | `module:${moduleKey}`

export interface SetupPreset {
  key: SetupPresetKey;
  title: string;
  description: string;
  /** What the task will carry. */
  grants: PermissionModuleKey[];
  /** The branch the task sits in; null for a community-wide task (the walkthrough picks one). */
  branchId: string | null;
  /** A task that already does this exists, so the preset is not offered. */
  present: boolean;
  /** Suggested to be chosen by endorsement (plan §2.6: Admins and coordination). */
  defaultEndorsed: boolean;
  /** One of the two the community cannot run without: Admins and coordination. */
  essential: boolean;
}

// Defaults the founder can change on the task afterwards. The endorsement
// window and threshold only matter when endorsement is chosen: two
// endorsements within two weeks is a starting point for a small community,
// not a rule, and both are ordinary fields on the task.
export const SETUP_ENDORSEMENT_THRESHOLD = 2;
export const SETUP_BROWSE_DAYS = 14;

interface GrantRow {
  moduleKey: PermissionModuleKey;
  taskId: string;
  branchId: string;
  cycleId: string | null;
  held: boolean;
}

// Every grant in the community with its task's placement and whether the
// task has a real holder (not a shadow, not outgoing). One read for the
// whole walkthrough, since a community has a handful of grants.
async function loadGrants(communityId: string): Promise<GrantRow[]> {
  const rows = await db
    .select({
      moduleKey: permissionGrant.moduleKey,
      taskId: task.id,
      branchId: task.branchId,
      cycleId: task.cycleId,
    })
    .from(permissionGrant)
    .innerJoin(task, eq(task.id, permissionGrant.taskId))
    .where(and(eq(permissionGrant.communityId, communityId), eq(task.communityId, communityId)));
  if (rows.length === 0) return [];
  const heldRows = await db
    .selectDistinct({ taskId: taskAssignment.taskId })
    .from(taskAssignment)
    .where(
      and(
        inArray(taskAssignment.taskId, [...new Set(rows.map((r) => r.taskId))]),
        eq(taskAssignment.isShadow, false),
        eq(taskAssignment.isOutgoing, false),
      ),
    );
  const held = new Set(heldRows.map((r) => r.taskId));
  return rows.map((r) => ({ ...r, held: held.has(r.taskId) }));
}

async function loadSetupContext(communityId: string) {
  const [[communityRow], branches, cycles, grants] = await Promise.all([
    db.select().from(community).where(eq(community.id, communityId)),
    db
      .select()
      .from(branch)
      .where(and(eq(branch.communityId, communityId), eq(branch.status, "confirmed")))
      .orderBy(asc(branch.name)),
    db.select({ id: cycle.id, name: cycle.name }).from(cycle).where(eq(cycle.communityId, communityId)),
    loadGrants(communityId),
  ]);
  if (!communityRow) throw new NotFoundError("Community not found");
  return { communityRow, branches, cycles, grants };
}

type SetupContext = Awaited<ReturnType<typeof loadSetupContext>>;

// "Coordination is in place": a community-wide coordination task exists, or
// every branch has its own. Held: the same, with a holder. The strict
// community-wide check (cycle-less community_coordination) is what ends the
// founder's stand-in as curator (src/lib/founder.ts); a community that only
// coordinates by branch has coordination, and its founder keeps curating
// until somebody holds community-wide coordination or community curation.
function coordinationState(ctx: SetupContext) {
  const communityWide = ctx.grants.filter((g) => g.moduleKey === "community_coordination" && g.cycleId === null);
  const byBranch = ctx.grants.filter((g) => g.moduleKey === "branch_coordination" && g.cycleId === null);
  const everyBranch = (rows: GrantRow[]) =>
    ctx.branches.length > 0 && ctx.branches.every((b) => rows.some((g) => g.branchId === b.id));
  return {
    present: communityWide.length > 0 || everyBranch(byBranch),
    held: communityWide.some((g) => g.held) || everyBranch(byBranch.filter((g) => g.held)),
  };
}

function adminState(ctx: SetupContext) {
  const rows = ctx.grants.filter((g) => g.moduleKey === "admin");
  return { present: rows.length > 0, held: rows.some((g) => g.held) };
}

function buildPresets(ctx: SetupContext): SetupPreset[] {
  const { grants, branches, communityRow } = ctx;
  const has = (pred: (g: GrantRow) => boolean) => grants.some(pred);
  const presets: SetupPreset[] = [
    {
      key: "admin",
      title: "Admins",
      description:
        "Gates the whole settings screen and the sensitive permissions: money, View-as, the conflict team. Several people can hold it, and it can be chosen by endorsement.",
      grants: ["admin"],
      branchId: null,
      present: has((g) => g.moduleKey === "admin"),
      defaultEndorsed: true,
      essential: true,
    },
    {
      key: "community_coordination",
      title: "Community coordination",
      description: `${PERMISSION_MODULE_HINTS.community_coordination} Also carries community task curation, so its holders can shape tasks.`,
      grants: ["community_coordination", "community_task_curation"],
      branchId: null,
      present: has((g) => g.moduleKey === "community_coordination" && g.cycleId === null),
      defaultEndorsed: true,
      essential: true,
    },
  ];
  for (const b of branches) {
    presets.push({
      key: `branch:${b.id}`,
      title: `${b.name} coordination`,
      description: `Coordinates the ${b.name} branch across every event. Also carries task curation for the branch.`,
      grants: ["branch_coordination", "task_curation"],
      branchId: b.id,
      present: has((g) => g.moduleKey === "branch_coordination" && g.cycleId === null && g.branchId === b.id),
      defaultEndorsed: true,
      essential: false,
    });
  }
  for (const def of MODULE_DEFINITIONS) {
    if (!isModuleEnabled(communityRow, def.key)) continue;
    const moduleKey = MODULE_OWNER_PERMISSION[def.key];
    if (!moduleKey) continue;
    presets.push({
      key: `module:${moduleKey}`,
      title: MODULE_OWNER_TITLE[def.key] ?? PERMISSION_MODULE_LABELS[moduleKey],
      description: PERMISSION_MODULE_HINTS[moduleKey],
      grants: [moduleKey],
      branchId: null,
      present: has((g) => g.moduleKey === moduleKey),
      defaultEndorsed: false,
      essential: false,
    });
  }
  return presets;
}

// The preset list for a community: Admins, community coordination, one
// coordination task per branch, and one owner per enabled module. Each is
// marked `present` when a task already does that job, so an existing
// community is offered only what is missing.
export async function listSetupPresets(communityId: string): Promise<SetupPreset[]> {
  return buildPresets(await loadSetupContext(communityId));
}

export interface SetupTaskChoice {
  key: SetupPresetKey;
  /** Chosen by endorsement (community_endorsed) rather than by request. */
  endorsed: boolean;
  /** Holders confirm they are continuing. Passed to the confirmation seam. */
  confirmation: boolean;
}

export interface CreatedSetupTask {
  key: SetupPresetKey;
  taskId: string;
  title: string;
}

// Create the chosen preset tasks with their grants. Skips any preset a task
// already covers, so running it twice (or after a community already has an
// Admins task) creates no duplicates. `homeBranchId` is where the
// community-wide tasks (Admins, community coordination, module owners) sit:
// a task needs a branch, and the walkthrough has no "no branch" to offer.
// Everything is cycle-less, which is what makes it community-wide (or
// branch-wide for branch coordination): placement is the scope.
//
// Gated by requireAdmins, and createTask applies its own curation gate; both
// pass for the founder of a fresh community (src/lib/founder.ts).
export async function createSetupTasks(
  actor: Member,
  homeBranchId: string,
  choices: readonly SetupTaskChoice[],
): Promise<CreatedSetupTask[]> {
  await requireAdmins(actor);
  const ctx = await loadSetupContext(actor.communityId);
  if (!ctx.branches.some((b) => b.id === homeBranchId)) {
    throw new AppError("Choose a branch for the community-wide tasks");
  }
  const presets = new Map(buildPresets(ctx).map((p) => [p.key, p]));
  const created: CreatedSetupTask[] = [];
  const seen = new Set<string>();
  for (const choice of choices) {
    if (seen.has(choice.key)) continue;
    seen.add(choice.key);
    const preset = presets.get(choice.key);
    if (!preset) throw new AppError("That isn't one of the suggested tasks");
    if (preset.present) continue;

    const endorsed = choice.endorsed;
    const row = await createTask(actor, {
      branchId: preset.branchId ?? homeBranchId,
      cycleId: null,
      title: preset.title,
      description: preset.description,
      effort: "ongoing",
      effortMagnitude: { hours_per_week: 1 },
      // Several people can hold the shared roles; a module owner is one
      // person. Endorsed tasks are uncapped (createTask's own rule).
      ...(endorsed ? {} : { capacity: preset.essential ? 3 : preset.key.startsWith("branch:") ? 2 : 1 }),
      openness: endorsed ? "community_endorsed" : "request",
      ...(endorsed
        ? {
            endorsementThreshold: SETUP_ENDORSEMENT_THRESHOLD,
            browsePeriodEnd: new Date(Date.now() + SETUP_BROWSE_DAYS * 86_400_000).toISOString(),
          }
        : {}),
    });
    for (const moduleKey of preset.grants) {
      await addPermissionGrant(actor, moduleKey, row.id);
    }
    await applyConfirmationChoice({ actor, taskId: row.id, confirmationRequired: choice.confirmation });
    created.push({ key: preset.key, taskId: row.id, title: preset.title });
  }
  return created;
}

export type SetupClaimKey = "admin" | "community_coordination";

// The founder claims Admins and/or community coordination (the founding
// claim). This goes through claimTask directly rather than the claim-or-
// request path and the endorsement process: at founding nobody else exists to
// endorse or approve, which is the whole reason the founder stands in until
// somebody holds these tasks. A task chosen by endorsement keeps that for
// everyone who comes after (its capacity is unlimited). A role already held
// by the actor, or with no task to claim, is skipped. Returns the keys claimed.
export async function claimFoundingTasks(actor: Member, keys: readonly SetupClaimKey[]): Promise<SetupClaimKey[]> {
  await requireAdmins(actor);
  const claimed: SetupClaimKey[] = [];
  for (const key of new Set(keys)) {
    const moduleKey: PermissionModuleKey = key === "admin" ? "admin" : "community_coordination";
    const rows = await db
      .select({ taskId: task.id })
      .from(permissionGrant)
      .innerJoin(task, eq(task.id, permissionGrant.taskId))
      .where(
        and(
          eq(permissionGrant.communityId, actor.communityId),
          eq(permissionGrant.moduleKey, moduleKey),
          eq(task.communityId, actor.communityId),
          isNull(task.cycleId),
        ),
      )
      .orderBy(asc(task.createdAt));
    if (rows.length === 0) continue;
    const mine = await db
      .select({ taskId: taskAssignment.taskId })
      .from(taskAssignment)
      .where(
        and(
          inArray(taskAssignment.taskId, rows.map((r) => r.taskId)),
          eq(taskAssignment.memberId, actor.id),
          eq(taskAssignment.isShadow, false),
        ),
      );
    if (mine.length > 0) continue;
    for (const r of rows) {
      try {
        await claimTask(actor, r.taskId);
        claimed.push(key);
        break;
      } catch (err) {
        // At capacity or not claimable: try the next task carrying the grant.
        if (err instanceof AppError) continue;
        throw err;
      }
    }
  }
  return claimed;
}

export interface FoundingRoleStatus {
  key: SetupClaimKey;
  title: string;
  /** A cycle-less task carries it. */
  exists: boolean;
  /** Who holds it now (real holders). */
  holders: { memberId: string; name: string }[];
  heldByActor: boolean;
}

// For the claim step: who holds Admins and community coordination right now.
export async function listFoundingRoleStatus(actor: Member): Promise<FoundingRoleStatus[]> {
  const out: FoundingRoleStatus[] = [];
  for (const [key, moduleKey, title] of [
    ["admin", "admin", "Admins"],
    ["community_coordination", "community_coordination", "Community coordination"],
  ] as const) {
    const rows = await db
      .select({ taskId: task.id })
      .from(permissionGrant)
      .innerJoin(task, eq(task.id, permissionGrant.taskId))
      .where(
        and(
          eq(permissionGrant.communityId, actor.communityId),
          eq(permissionGrant.moduleKey, moduleKey),
          eq(task.communityId, actor.communityId),
          isNull(task.cycleId),
        ),
      );
    const holders =
      rows.length === 0
        ? []
        : await db
            .selectDistinct({ memberId: member.id, name: member.name })
            .from(taskAssignment)
            .innerJoin(member, eq(member.id, taskAssignment.memberId))
            .where(
              and(
                inArray(taskAssignment.taskId, rows.map((r) => r.taskId)),
                eq(taskAssignment.isShadow, false),
                eq(taskAssignment.isOutgoing, false),
              ),
            );
    out.push({ key, title, exists: rows.length > 0, holders, heldByActor: holders.some((h) => h.memberId === actor.id) });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Computed steps.

export async function computeFoundingSetup(actor: Member): Promise<FoundingSetup> {
  const ctx = await loadSetupContext(actor.communityId);
  const { communityRow, branches, cycles } = ctx;
  const admin = adminState(ctx);
  const coordination = coordinationState(ctx);

  const basicsDone = communityRow.timeZone !== null && communityRow.name !== PLACEHOLDER_COMMUNITY_NAME;
  const orgDone = branches.length > 0 && (!communityRow.cyclesEnabled || cycles.length > 0);
  // Which modules to turn on is a choice with no "unset" state (none on is a
  // legitimate answer), so it is computed from what followed from it: a
  // module is on, or the community has got as far as holding Admins, by
  // which point it has been through here.
  const modulesDone = communityRow.modulesEnabled.length > 0 || admin.held;
  const holdsDone = admin.present && coordination.present;
  const claimDone = admin.held && coordination.held;

  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const steps: SetupStep[] = [
    {
      key: "basics",
      title: "The basics",
      detail: basicsDone
        ? `${communityRow.name} · ${communityRow.timeZone} · dates read ${communityRow.defaultDateDisplayMode === "period" ? "as periods" : "exactly"}`
        : "Name, time zone and how dates read",
      done: basicsDone,
      href: "/setup/basics",
    },
    {
      key: "organisation",
      title: "How you're organised",
      detail: orgDone
        ? `${plural(branches.length, "branch", "branches")}${communityRow.cyclesEnabled ? ` · ${plural(cycles.length, "event", "events")}` : " · no events"}`
        : branches.length === 0
          ? "Add your branches, and say whether you run events"
          : "You run events, so start the first one",
      done: orgDone,
      href: "/setup/organisation",
    },
    {
      key: "modules",
      title: "What you use",
      detail:
        communityRow.modulesEnabled.length > 0
          ? MODULE_DEFINITIONS.filter((m) => communityRow.modulesEnabled.includes(m.key))
              .map((m) => m.label)
              .join(", ")
          : modulesDone
            ? "Just the task board"
            : "Which areas of the app to switch on",
      done: modulesDone,
      href: "/setup/modules",
    },
    {
      key: "who_holds",
      title: "Who holds what",
      detail: holdsDone
        ? "Admins and coordination are set up"
        : !admin.present
          ? "Create the Admins and coordination tasks"
          : "Create the coordination task",
      done: holdsDone,
      href: "/setup/who-holds",
    },
    {
      key: "claim",
      title: "Claim your tasks",
      detail: claimDone
        ? "Admins and coordination each have someone holding them"
        : "Take Admins and coordination, or leave them for candidates",
      done: claimDone,
      href: "/setup/claim",
    },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  return { steps, doneCount, totalCount: steps.length, next: steps.find((s) => !s.done) ?? null };
}

// What the Settings page and the login redirect need: is there anything left.
export async function foundingSetupIncomplete(actor: Member): Promise<boolean> {
  return (await computeFoundingSetup(actor)).next !== null;
}

// A new community's founder, on their first ever login, lands on the setup
// (the caller stamps gettingStartedShownAt so it is once: never a lock).
export async function shouldLandOnFoundingSetup(actor: Member): Promise<boolean> {
  if (actor.gettingStartedShownAt !== null) return false;
  const [row] = await db
    .select({ founding: community.foundingBootstrap })
    .from(community)
    .where(eq(community.id, actor.communityId));
  if (!row?.founding) return false;
  if ((await getFounderId(actor.communityId)) !== actor.id) return false;
  return foundingSetupIncomplete(actor);
}

// ---------------------------------------------------------------------------
// The review screen: defaults shown, not asked.

export interface SetupDefaultRow {
  key: string;
  label: string;
  value: string;
  /** The Settings tab where it is changed; null where no Settings screen edits it yet. */
  href: string | null;
}

export async function setupDefaultsReview(communityId: string): Promise<SetupDefaultRow[]> {
  const [row] = await db.select().from(community).where(eq(community.id, communityId));
  if (!row) throw new NotFoundError("Community not found");
  const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
  return [
    {
      key: "confirmation",
      label: "How often holders confirm they are continuing",
      // TODO(slice 7 merge): the community's default confirmation period.
      value: "Not available yet — it arrives with yearly confirmation",
      href: null,
    },
    {
      key: "staleness",
      label: "When a quiet task is flagged",
      value: `After ${days(row.stalenessSoftDays)}, and again after ${days(row.stalenessHardDays)}`,
      // No Settings screen edits these two yet.
      href: null,
    },
    {
      key: "nomination",
      label: "How long someone has to answer a task nomination",
      value: days(row.taskNominationResponseDays),
      href: "/settings?tab=operations#response-windows",
    },
    {
      key: "input_round",
      label: "How often an input round closes",
      value: `Every ${days(row.inputRoundIntervalDays)}`,
      href: null,
    },
    {
      key: "recruitment",
      label: "How applications are decided",
      value: row.recruitmentApplicationsOpen
        ? "Applications are open; the admission rules are the ones set on the Recruitment tab"
        : "Applications are closed",
      href: "/settings?tab=recruitment#admission-lanes",
    },
    {
      key: "accompaniment",
      label: "Someone accompanying each new member",
      value: row.accompanimentEnabled ? `On, for ${days(row.accompanimentEndsAfterDays)}` : "Off",
      href: "/settings?tab=recruitment#accompaniment",
    },
  ];
}
