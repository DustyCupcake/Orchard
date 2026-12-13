import { notifyEventOpened } from "../cycles/notify-opened";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, type Tx } from "@/db";
import { branch, cycle, phase, requirement, task, taskMilestone, taskResource, taskWikiRevision } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { AppError, ForbiddenError, NotFoundError } from "../errors";
import {
  requireCycleInitiationEligibility,
  requireCycleTypeInCommunity,
  type ClonePreview,
  type ClonePreviewMilestone,
  type ClonePreviewPhase,
} from "../cycles";
import { recomputeBoundary, type StoredBoundary } from "../dates";
import { curationChecker } from "../curation";
import { isAdmin, isAdminHolder } from "../settings/admins";
import { ensureNewEventBudget } from "../budget/cycles";
import { copyableGrantModuleKeys, copyPermissionGrants, type PermissionModuleKey } from "../permissions";
import { getTaskPack } from "./crud";
import { findClosestNameMatch } from "./match-name";

type Member = typeof memberTable.$inferSelect;
type PackItemRow = Awaited<ReturnType<typeof getTaskPack>>["items"][number];
type PackPhaseRow = Awaited<ReturnType<typeof getTaskPack>>["phases"][number];

// --- Branch reconciliation preview ---
//
// See docs/spec.md's "Pack import review": grouped by distinct hint
// value, not by task — a 45-task/4-branch pack shows 4 rows. Each row
// starts pre-filled with an exact, case-insensitive name match against
// the destination's existing branches; failing that, a near-match
// suggestion (docs/plans/development-plan.md's Phase 59 — "Wood" vs.
// "Woods"), clearly distinguished via matchKind so the review screen
// can label it "similar match" rather than presenting it as if it
// were exact; or null when nothing clears either bar (the review
// screen itself pre-populates "create new" with the hint text when
// this comes back null — nothing here needs to know that).
export interface BranchHintSuggestion {
  hint: string;
  suggestedBranchId: string | null;
  matchKind: "exact" | "similar" | "none";
}

export async function previewPackImportBranches(actor: Member, packId: string): Promise<BranchHintSuggestion[]> {
  const { items } = await getTaskPack(actor, packId);
  const distinctHints = [...new Set(items.map((i) => i.branchNameHint))];

  const existingBranches = await db
    .select({ id: branch.id, name: branch.name })
    .from(branch)
    .where(eq(branch.communityId, actor.communityId));
  const byLowerName = new Map(existingBranches.map((b) => [b.name.toLowerCase(), b.id]));

  return distinctHints.map((hint) => {
    const exactId = byLowerName.get(hint.toLowerCase());
    if (exactId) {
      return { hint, suggestedBranchId: exactId, matchKind: "exact" as const };
    }
    // Still just a suggestion, never auto-applied — the review
    // screen's own <select> pre-fills to this, but stays exactly as
    // freely remappable/overridable to "create new" as an exact match
    // already was.
    const near = findClosestNameMatch(hint, existingBranches);
    if (near) {
      return { hint, suggestedBranchId: near.id, matchKind: "similar" as const };
    }
    return { hint, suggestedBranchId: null, matchKind: "none" as const };
  });
}

// --- Date preview ---
//
// Non-mutating — the pack-import counterpart to
// src/lib/cycles/crud.ts's previewClonePreviousCycle, computing exactly
// what commitPackImport below would produce, against a hypothetical
// destination start/end nobody's committed to yet. Sourced from a
// pack's own PackPhase/TaskPackItem rows (names, not live ids) rather
// than a live previous cycle, since this is the general cross-
// community case that function was deliberately never built for (see
// docs/plans/development-plan.md's Phase 6 scope note). Reuses the exact
// same recomputeBoundary primitive, so a preview's numbers are
// guaranteed to match what actually lands.
function packBoundary(
  basis: PackPhaseRow["startRelativeBasis"],
  value: number | null,
): StoredBoundary {
  if (!basis) {
    return { dateType: "absolute", date: null, relativeBasis: null, relativeValue: null };
  }
  return { dateType: "relative", date: null, relativeBasis: basis, relativeValue: value };
}

export async function previewPackImportDates(
  actor: Member,
  packId: string,
  hypotheticalStart: string | null,
  hypotheticalEnd: string | null,
): Promise<ClonePreview> {
  const { pack, phases, items } = await getTaskPack(actor, packId);

  const previewPhases: ClonePreviewPhase[] = phases.map((p) => {
    const start = recomputeBoundary(
      packBoundary(p.startRelativeBasis, p.startRelativeValue),
      hypotheticalStart,
      hypotheticalEnd,
    );
    const end = recomputeBoundary(
      packBoundary(p.endRelativeBasis, p.endRelativeValue),
      hypotheticalStart,
      hypotheticalEnd,
    );
    return { name: p.name, order: p.order, start: start.date, end: end.date };
  });
  const previewByOrder = new Map(previewPhases.map((p) => [p.order, p]));

  const previewMilestones: ClonePreviewMilestone[] = [];
  for (const item of items) {
    const milestones = item.milestones as {
      label: string;
      parentType: "cycle" | "phase";
      relativeBasis: "start" | "end" | "between";
      relativeValue: number;
      phaseRef: number | null;
    }[];
    for (const m of milestones) {
      const phaseOrder = m.phaseRef ?? item.phaseRef;
      const previewPhase = m.parentType === "phase" && phaseOrder !== null ? previewByOrder.get(phaseOrder) : undefined;
      const start = m.parentType === "phase" ? (previewPhase?.start ?? null) : hypotheticalStart;
      const end = m.parentType === "phase" ? (previewPhase?.end ?? null) : hypotheticalEnd;
      const date = recomputeBoundary(
        { dateType: "relative", date: null, relativeBasis: m.relativeBasis, relativeValue: m.relativeValue },
        start,
        end,
      ).date;
      previewMilestones.push({ taskTitle: item.title, label: m.label, phaseName: previewPhase?.name ?? null, date });
    }
  }

  return { sourceCycleName: pack.name, phases: previewPhases, milestones: previewMilestones };
}

// --- Commit ---

const hintResolution = z.discriminatedUnion("action", [
  z.object({ action: z.literal("use_existing"), branchId: z.string().uuid() }),
  z.object({ action: z.literal("create_new") }),
]);

export const commitPackImportInput = z.object({
  packId: z.string().uuid(),
  cycleName: z.string().min(1),
  cycleTypeId: z.string().uuid().nullable().optional(),
  // Covers every distinct branchNameHint not individually overridden
  // below. A hint left out here is only valid if every one of its
  // items has an entry in itemBranchOverrides instead (the declined-
  // then-reassigned path — see docs/spec.md's "Screen two").
  hintResolutions: z.record(z.string(), hintResolution),
  // Per-item branch pick — only meaningful for an item whose hint was
  // declined in review; takes precedence over hintResolutions for
  // that one item. Keyed by TaskPackItem.id.
  itemBranchOverrides: z.record(z.string().uuid(), z.string().uuid()).optional(),
});
export type CommitPackImportInput = z.infer<typeof commitPackImportInput>;

async function resolvePhaseRows(tx: Tx, newCycleId: string, phases: PackPhaseRow[]) {
  const phaseIdByOrder = new Map<number, string>();
  for (const p of phases) {
    const startRel = p.startRelativeBasis !== null;
    const endRel = p.endRelativeBasis !== null;
    const [newPhase] = await tx
      .insert(phase)
      .values({
        cycleId: newCycleId,
        name: p.name,
        order: p.order,
        startDateType: startRel ? "relative" : "absolute",
        startRelativeBasis: p.startRelativeBasis,
        startRelativeValue: p.startRelativeValue,
        endDateType: endRel ? "relative" : "absolute",
        endRelativeBasis: p.endRelativeBasis,
        endRelativeValue: p.endRelativeValue,
      })
      .returning();
    phaseIdByOrder.set(p.order, newPhase.id);
  }
  return phaseIdByOrder;
}

// Gated the same way starting (or exporting) a cycle already is —
// importing a pack is just another way of starting one. Whether a
// newly-created branch resolves confirmed or pending is a *separate*
// gate (Admins), checked once per commit and applied to every "create
// new" resolution in it — see docs/spec.md's "'Create new branch'
// needs its own check."
export async function commitPackImport(actor: Member, input: CommitPackImportInput) {
  await requireCycleInitiationEligibility(actor);
  if (input.cycleTypeId) {
    await requireCycleTypeInCommunity(actor.communityId, input.cycleTypeId);
  }

  const { pack, phases, items } = await getTaskPack(actor, input.packId);
  const actorIsAdmin = await isAdmin(actor);
  // A pack that carries permission grants hands authority to whoever claims
  // the imported tasks, so importing one is an Admin's act — a real holder
  // of an Admins task, not the "everyone may" bootstrap/open fallback.
  // Sensitive modules are dropped regardless (copyableGrantModuleKeys), so
  // only the non-sensitive ones count here.
  if (
    items.some((item) => copyableGrantModuleKeys(item.grantModuleKeys).length > 0) &&
    !(await isAdminHolder(actor))
  ) {
    throw new ForbiddenError("Only an Admins holder can import a pack that carries permission grants");
  }
  // Importing creates tasks, so it needs curation over every branch it puts
  // one in, at the new event (admin passes). A branch the import creates has
  // no curator of its own, so only community-wide curation, an open module
  // or admin covers it. Resolved once; checked per item below.
  const requireCurationFor = await curationChecker(actor);
  const existingBranches = await db
    .select({ id: branch.id })
    .from(branch)
    .where(eq(branch.communityId, actor.communityId));
  const existingBranchIds = new Set(existingBranches.map((b) => b.id));

  const created = await db.transaction(async (tx) => {
    const [newCycle] = await tx
      .insert(cycle)
      .values({
        communityId: actor.communityId,
        name: input.cycleName,
        status: "active",
        startedBy: actor.id,
        startedAt: new Date(),
        sourceType: "pack",
        sourcePackId: pack.id,
        cycleTypeId: input.cycleTypeId ?? null,
      })
      .returning();

    const phaseIdByOrder = await resolvePhaseRows(tx, newCycle.id, phases);

    // Resolved (or created) lazily, once per distinct hint — several
    // items sharing a hint all land on the same branch.
    const branchIdByHint = new Map<string, string>();

    // Grants collected during the item loop below and applied in one
    // shared copyPermissionGrants call afterwards (§4.4): an imported
    // task keeps every module its source granted, and — because every
    // imported task sits in newCycle — those copied rows are automatically
    // scoped to the imported cycle (§2.1), exactly like a cloned cycle's.
    const grantModuleKeysByTask = new Map<string, PermissionModuleKey[]>();

    async function resolveBranchForItem(item: PackItemRow): Promise<string> {
      const override = input.itemBranchOverrides?.[item.id];
      if (override) {
        if (!existingBranchIds.has(override)) {
          throw new NotFoundError("Reassigned branch not found in your community");
        }
        return override;
      }

      const cached = branchIdByHint.get(item.branchNameHint);
      if (cached) return cached;

      const resolution = input.hintResolutions[item.branchNameHint];
      if (!resolution) {
        throw new AppError(`No branch resolution given for "${item.branchNameHint}"`);
      }

      if (resolution.action === "use_existing") {
        if (!existingBranchIds.has(resolution.branchId)) {
          throw new NotFoundError("Branch not found in your community");
        }
        branchIdByHint.set(item.branchNameHint, resolution.branchId);
        return resolution.branchId;
      }

      const [created] = await tx
        .insert(branch)
        .values({
          communityId: actor.communityId,
          name: item.branchNameHint,
          status: actorIsAdmin ? "confirmed" : "pending",
        })
        .returning();
      branchIdByHint.set(item.branchNameHint, created.id);
      return created.id;
    }

    for (const item of items) {
      const branchId = await resolveBranchForItem(item);
      await requireCurationFor({ branchId, cycleId: newCycle.id });

      const [newTask] = await tx
        .insert(task)
        .values({
          communityId: actor.communityId,
          branchId,
          cycleId: newCycle.id,
          phaseId: item.phaseRef !== null ? (phaseIdByOrder.get(item.phaseRef) ?? null) : null,
          title: item.title,
          description: item.description,
          tags: item.tags,
          effort: item.effort,
          effortMagnitude: item.effortMagnitude as object,
          critical: item.critical,
          capacity: item.capacity,
          openness: item.openness,
          endorsementThreshold: item.endorsementThreshold,
          createdBy: actor.id,
        })
        .returning();

      const requirements = item.requirements as { type: string; mode: string; value: unknown }[];
      if (requirements.length > 0) {
        await tx.insert(requirement).values(
          requirements.map((r) => ({
            taskId: newTask.id,
            // Cast: requirement.type/mode are real enums; a pack's own
            // items were only ever populated by exportCycleAsTaskPack
            // or a zod-validated file upload, both already constrained
            // to these enums.
            type: r.type as (typeof requirement.$inferInsert)["type"],
            mode: r.mode as (typeof requirement.$inferInsert)["mode"],
            value: r.value as object,
          })),
        );
      }

      // Same "unmappable phase -> drop the milestone rather than
      // silently reinterpreting it as cycle-anchored" rule
      // src/lib/cycles/crud.ts's cloneTaskMilestones already applies.
      const milestones = item.milestones as {
        label: string;
        parentType: "cycle" | "phase";
        relativeBasis: "start" | "end" | "between";
        relativeValue: number;
        phaseRef: number | null;
        isDeadline: boolean;
      }[];
      const milestoneRows = milestones
        .map((m) => {
          const phaseOrder = m.phaseRef ?? item.phaseRef;
          const newPhaseId = phaseOrder !== null ? phaseIdByOrder.get(phaseOrder) : undefined;
          if (m.parentType === "phase" && phaseOrder !== null && !newPhaseId) return null;
          return {
            taskId: newTask.id,
            label: m.label,
            dateType: "relative" as const,
            absoluteDate: null,
            relativeBasis: m.relativeBasis,
            relativeValue: m.relativeValue,
            parentType: m.parentType,
            phaseId: m.parentType === "phase" ? (newPhaseId ?? null) : null,
            status: "confirmed" as const,
            isDeadline: m.isDeadline,
            proposedBy: actor.id,
            createdBy: actor.id,
          };
        })
        .filter((r): r is NonNullable<typeof r> => r !== null);
      if (milestoneRows.length > 0) {
        await tx.insert(taskMilestone).values(milestoneRows);
      }

      // Attribution falls to the importing actor, never a member id
      // carried in the pack — the pack stores no such reference in
      // the first place (see task-pack.ts's own comment).
      if (item.wikiSummarySeed) {
        await tx.insert(taskWikiRevision).values({ taskId: newTask.id, content: item.wikiSummarySeed, editedBy: actor.id });
      }

      const resources = item.resources as { label: string; url: string; tag: string | null }[];
      if (resources.length > 0) {
        await tx.insert(taskResource).values(
          resources.map((r) => ({ taskId: newTask.id, addedBy: actor.id, label: r.label, url: r.url, tag: r.tag })),
        );
      }

      // A pack item's grantModuleKeys are a clean module-key list from
      // its source (export) or the file shape's own validation — re-
      // granted below via the shared copy helper alongside every other
      // imported task's, not here one-by-one.
      // The sensitive tier never travels (plan §2.2), whatever a stored
      // pack holds; commitPackImport has already required a real Admin
      // holder for any grant that remains.
      const grantModuleKeys = copyableGrantModuleKeys(item.grantModuleKeys);
      if (grantModuleKeys.length > 0) {
        grantModuleKeysByTask.set(newTask.id, grantModuleKeys);
      }
    }

    if (grantModuleKeysByTask.size > 0) {
      await copyPermissionGrants(tx, actor.communityId, grantModuleKeysByTask, actor);
    }

    return newCycle;
  });

  // An event's budget is made with it, when Budget is on.
  await ensureNewEventBudget(actor, created.id);
  // Everyone is told it's open (getting-started slice C).
  await notifyEventOpened(created, actor.id);
  return created;
}
