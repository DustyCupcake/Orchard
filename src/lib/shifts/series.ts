import { and, count, desc, eq, gt, inArray, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { branch, community, cycle, meal, shiftOccurrence, shiftSeries, shiftSignup } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import { requireModuleEnabled } from "../modules";
import { PALETTE_KEYS } from "../palette";
import { normalizeTags } from "./views";
import { getEventTimeZone } from "../cycles/time-zone";
import {
  isShiftManagerForScope,
  listShiftManagerScopesForMember,
  requireShiftManagerForScope,
  resolveShiftManagers,
} from "./management";
import { canOrganiseShiftsForTask, getOrganisingTask, isShiftOrganiser } from "./organisers";
import { computeShiftSlots, generateShiftOccurrencesInput } from "./slots";

type Member = typeof memberTable.$inferSelect;
type ShiftSeriesRow = typeof shiftSeries.$inferSelect;

async function getCommunityRow(communityId: string) {
  const [row] = await db.select().from(community).where(eq(community.id, communityId));
  if (!row) {
    throw new NotFoundError("Community not found");
  }
  return row;
}

// A series' scope, and how it enters that scope (D9–D11): null `cycleId`
// = a standing, community-wide series (added by the manager, or put
// forward by the holder of the standing task that organises it); a real
// `cycleId` = placement in that cycle's roster. Any member can place a
// series in a still-collecting cycle (its roster opens together on the
// manager's one-way open act); placement into an already-open roster
// lands as an unconfirmed proposal.
export const createShiftSeriesInput = z.object({
  branchId: z.string().uuid().nullable().optional(),
  title: z.string().min(1),
  description: z.string().nullable().optional(),
  defaultCapacity: z.number().int().positive(),
  tags: z.array(z.string()).optional(),
  sourceTaskId: z.string().uuid().nullable().optional(),
  cycleId: z.string().uuid().nullable().optional(),
  // The first dates, so new shifts are never added without anyone seeing them.
  // Whoever may add the series may date it here: nobody can sign up until a
  // manager opens the roster or confirms the addition, dates and all.
  dates: generateShiftOccurrencesInput.optional(),
});
export type CreateShiftSeriesInput = z.infer<typeof createShiftSeriesInput>;

async function requireBranchInCommunity(actor: Member, branchId: string | null | undefined) {
  if (!branchId) return;
  const [branchRow] = await db
    .select({ id: branch.id })
    .from(branch)
    .where(and(eq(branch.id, branchId), eq(branch.communityId, actor.communityId)));
  if (!branchRow) {
    throw new NotFoundError("Branch not found in your community");
  }
}

export async function createShiftSeries(actor: Member, input: CreateShiftSeriesInput) {
  const communityRow = await getCommunityRow(actor.communityId);
  requireModuleEnabled(communityRow, "shifts");

  await requireBranchInCommunity(actor, input.branchId);

  // Shifts organised by a task go where the task is, and putting them there is
  // for the people who will run them: its holders, or the scope's manager.
  let cycleId = input.cycleId ?? null;
  if (input.sourceTaskId) {
    const organisingTask = await getOrganisingTask(actor, input.sourceTaskId);
    if (input.cycleId !== undefined && cycleId !== organisingTask.cycleId) {
      throw new ConflictError("Shifts organised by a task go to that task's own event");
    }
    cycleId = organisingTask.cycleId;
    if (!(await canOrganiseShiftsForTask(actor, organisingTask))) {
      throw new ForbiddenError("Only someone holding this task, or the shift manager, can add shifts to it");
    }
  }

  const isManager = (await resolveShiftManagers(actor.communityId, cycleId)).some((m) => m.id === actor.id);
  let confirmed: boolean;
  if (cycleId) {
    const [cycleRow] = await db
      .select()
      .from(cycle)
      .where(and(eq(cycle.id, cycleId), eq(cycle.communityId, actor.communityId)));
    if (!cycleRow) {
      throw new NotFoundError("Event not found in your community");
    }
    // §2.6/D11 composition: during the collecting window (the roster's
    // open act not yet performed) any member's placement opens with the
    // batch; once opened, a placement is a proposal awaiting the cycle's
    // shift_management holder's confirmation before it's visible or
    // claimable, unless that holder is the one placing it. A closed
    // cycle's roster is frozen — no new placements.
    if (cycleRow.closedAt) {
      throw new ForbiddenError("This event is closed — its shift roster is frozen");
    }
    confirmed = cycleRow.shiftSignupsOpenedAt === null || isManager;
  } else {
    // D10: standing series are the standing manager's to add. A standing
    // task's holder can put forward the shifts that task organises, which
    // wait for the manager like any addition to an open roster.
    if (!input.sourceTaskId) {
      await requireShiftManagerForScope(actor, null);
    }
    confirmed = isManager;
  }

  const slots = input.dates
    ? computeShiftSlots(input.dates, await getEventTimeZone(actor.communityId, cycleId))
    : [];

  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(shiftSeries)
      .values({
        communityId: actor.communityId,
        branchId: input.branchId ?? null,
        cycleId,
        title: input.title,
        description: input.description ?? null,
        defaultCapacity: input.defaultCapacity,
        tags: normalizeTags(input.tags ?? []),
        sourceTaskId: input.sourceTaskId ?? null,
        confirmedAt: confirmed ? new Date() : null,
        createdBy: actor.id,
      })
      .returning();
    if (slots.length > 0) {
      await tx
        .insert(shiftOccurrence)
        .values(slots.map((s) => ({ seriesId: created.id, startsAt: s.startsAt, endsAt: s.endsAt })));
    }
    return created;
  });
}

export async function getShiftSeries(actor: Member, seriesId: string) {
  const [row] = await db
    .select()
    .from(shiftSeries)
    .where(and(eq(shiftSeries.id, seriesId), eq(shiftSeries.communityId, actor.communityId)));
  if (!row) {
    throw new NotFoundError("Shift series not found");
  }
  return row;
}

export async function listShiftSeries(actor: Member, options: { includeArchived?: boolean } = {}) {
  const conditions = [eq(shiftSeries.communityId, actor.communityId)];
  if (!options.includeArchived) {
    conditions.push(isNull(shiftSeries.archivedAt));
  }
  return db
    .select()
    .from(shiftSeries)
    .where(and(...conditions))
    .orderBy(desc(shiftSeries.createdAt));
}

// Who runs a series: the shift manager of its scope (D10: the
// shift_management-granted task in the series' event, or the standing one),
// and whoever holds the task that organises it (sourceTaskId), for that
// task's series only. Access follows the task, so handing the task on hands
// its shifts on. The manager alone keeps the roster-wide acts: opening
// sign-ups, confirming additions, moving a series.
// The name is kept so every existing coordinator-only call site
// (occurrence generation, signup listing, no-show marking, archiving,
// nav pinning, needs-action) picks up the new authority unchanged.
export async function isShiftCoordinator(actor: Member, series: Pick<ShiftSeriesRow, "cycleId" | "sourceTaskId">) {
  if (await isShiftManagerForScope(actor, series.cycleId)) return true;
  return series.sourceTaskId !== null && (await isShiftOrganiser(actor, series.sourceTaskId));
}

export async function requireShiftCoordinator(
  actor: Member,
  series: Pick<ShiftSeriesRow, "cycleId" | "sourceTaskId">,
) {
  if (!(await isShiftCoordinator(actor, series))) {
    throw new ForbiddenError("Only the shift manager or whoever organises these shifts can do that");
  }
}

export async function archiveShiftSeries(actor: Member, seriesId: string) {
  const series = await getShiftSeries(actor, seriesId);
  await requireShiftCoordinator(actor, series);

  const [updated] = await db
    .update(shiftSeries)
    .set({ archivedAt: new Date() })
    .where(eq(shiftSeries.id, seriesId))
    .returning();
  return updated;
}

export async function unarchiveShiftSeries(actor: Member, seriesId: string) {
  const series = await getShiftSeries(actor, seriesId);
  await requireShiftCoordinator(actor, series);

  const [updated] = await db
    .update(shiftSeries)
    .set({ archivedAt: null })
    .where(eq(shiftSeries.id, seriesId))
    .returning();
  return updated;
}

// What a manager can change on a series after creating it. Placement has
// its own act (setShiftSeriesScope) and is not part of this.
export const updateShiftSeriesInput = z.object({
  branchId: z.string().uuid().nullable().optional(),
  title: z.string().trim().min(1).optional(),
  description: z.string().trim().nullable().optional(),
  defaultCapacity: z.number().int().positive().optional(),
  tags: z.array(z.string()).optional(),
  color: z.enum(PALETTE_KEYS).nullable().optional(),
  // Which task organises it: the scope's manager's to set, since it decides
  // who else can run the series.
  sourceTaskId: z.string().uuid().nullable().optional(),
});
export type UpdateShiftSeriesInput = z.infer<typeof updateShiftSeriesInput>;

export async function updateShiftSeries(actor: Member, seriesId: string, input: UpdateShiftSeriesInput) {
  const series = await getShiftSeries(actor, seriesId);
  await requireShiftCoordinator(actor, series);
  await requireShiftRosterNotClosed(series);
  await requireBranchInCommunity(actor, input.branchId);
  if (input.sourceTaskId !== undefined && input.sourceTaskId !== series.sourceTaskId) {
    if (!(await isShiftManagerForScope(actor, series.cycleId))) {
      throw new ForbiddenError("Only the shift manager can change which task organises these shifts");
    }
    if (input.sourceTaskId && (await getOrganisingTask(actor, input.sourceTaskId)).cycleId !== series.cycleId) {
      throw new ConflictError("Choose a task from the same event as the shifts");
    }
  }

  // A shift with its own capacity keeps it; only the ones that follow the
  // default move. Of those, a shift that hasn't ended can't drop below
  // the people already on it. Ended shifts are history and don't block.
  if (input.defaultCapacity !== undefined && input.defaultCapacity < series.defaultCapacity) {
    const [fullest] = await db
      .select({ signups: count(shiftSignup.id) })
      .from(shiftOccurrence)
      .innerJoin(shiftSignup, eq(shiftSignup.occurrenceId, shiftOccurrence.id))
      .where(
        and(
          eq(shiftOccurrence.seriesId, seriesId),
          isNull(shiftOccurrence.capacity),
          gt(shiftOccurrence.endsAt, new Date()),
        ),
      )
      .groupBy(shiftOccurrence.id)
      .orderBy(desc(count(shiftSignup.id)))
      .limit(1);
    if (fullest && fullest.signups > input.defaultCapacity) {
      throw new ConflictError(
        `A shift that uses the default already has ${fullest.signups} people signed up — the default can't go below that`,
      );
    }
  }

  const [updated] = await db
    .update(shiftSeries)
    .set({
      ...(input.title !== undefined && { title: input.title }),
      ...(input.description !== undefined && { description: input.description || null }),
      ...(input.branchId !== undefined && { branchId: input.branchId }),
      ...(input.defaultCapacity !== undefined && { defaultCapacity: input.defaultCapacity }),
      ...(input.tags !== undefined && { tags: normalizeTags(input.tags) }),
      ...(input.color !== undefined && { color: input.color }),
      ...(input.sourceTaskId !== undefined && { sourceTaskId: input.sourceTaskId }),
    })
    .where(eq(shiftSeries.id, seriesId))
    .returning();
  return updated;
}

// Deleting is only for a roster still being prepared: an event whose
// sign-ups haven't opened. Once people can see and claim it, Archive is
// the way out, so nobody's history disappears. A standing series is
// always open, so it is never deletable.
export async function isShiftRosterOpen(series: Pick<ShiftSeriesRow, "cycleId">): Promise<boolean> {
  if (!series.cycleId) return true;
  const [cycleRow] = await db
    .select({ shiftSignupsOpenedAt: cycle.shiftSignupsOpenedAt })
    .from(cycle)
    .where(eq(cycle.id, series.cycleId));
  return cycleRow?.shiftSignupsOpenedAt != null;
}

// A closed event's roster is frozen, the same rule createShiftSeries and
// setShiftSeriesScope already apply: nothing in it is edited or deleted.
export async function requireShiftRosterNotClosed(series: Pick<ShiftSeriesRow, "cycleId">) {
  if (!series.cycleId) return;
  const [cycleRow] = await db
    .select({ closedAt: cycle.closedAt })
    .from(cycle)
    .where(eq(cycle.id, series.cycleId));
  if (cycleRow?.closedAt) {
    throw new ForbiddenError("This event is closed — its shift roster is frozen");
  }
}

export async function requireShiftRosterNotOpen(series: Pick<ShiftSeriesRow, "cycleId">) {
  if (await isShiftRosterOpen(series)) {
    throw new ConflictError("Sign-ups for this roster are open — archive it instead of deleting");
  }
}

export async function deleteShiftSeries(actor: Member, seriesId: string) {
  const series = await getShiftSeries(actor, seriesId);
  await requireShiftCoordinator(actor, series);
  await requireShiftRosterNotClosed(series);
  await requireShiftRosterNotOpen(series);

  // Sign-ups can exist before the roster opens (a standing series moved
  // into a collecting event keeps them). Never delete people's sign-ups.
  const [taken] = await db
    .select({ id: shiftSignup.id })
    .from(shiftSignup)
    .innerJoin(shiftOccurrence, eq(shiftOccurrence.id, shiftSignup.occurrenceId))
    .where(eq(shiftOccurrence.seriesId, seriesId))
    .limit(1);
  const signedUp = new ConflictError("Someone is signed up for a shift in this series — archive it instead of deleting");
  if (taken) {
    throw signedUp;
  }

  // A sign-up that lands between the check and the delete makes the
  // transaction fail on its foreign key; report it the same way.
  await db.transaction(async (tx) => {
    // A Kitchen meal may point at this series as its cooking roster; the
    // meal stays, it just loses the link.
    await tx.update(meal).set({ shiftSeriesId: null }).where(eq(meal.shiftSeriesId, seriesId));
    await tx.delete(shiftOccurrence).where(eq(shiftOccurrence.seriesId, seriesId));
    await tx.delete(shiftSeries).where(eq(shiftSeries.id, seriesId));
  }).catch((err) => {
    throw isForeignKeyViolation(err) ? signedUp : err;
  });
}

// Postgres foreign_key_violation. Drizzle wraps the driver's error, so the
// code can be on the error or on its cause.
export function isForeignKeyViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code === "23503" || e?.cause?.code === "23503";
}

// D11 — the roster's one-way open act. Only the cycle's own
// shift_management holder can open its sign-ups; the window is the
// single call that flips the roster from "collecting" (placements open
// to any member, sign-ups closed) to "open" (sign-ups live, new
// placements become proposals). Irreversible: once set, it's never
// unset.
export async function openCycleShiftSignups(actor: Member, cycleId: string) {
  const communityRow = await getCommunityRow(actor.communityId);
  requireModuleEnabled(communityRow, "shifts");

  const [cycleRow] = await db
    .select()
    .from(cycle)
    .where(and(eq(cycle.id, cycleId), eq(cycle.communityId, actor.communityId)));
  if (!cycleRow) {
    throw new NotFoundError("Event not found");
  }
  if (cycleRow.closedAt) {
    throw new ForbiddenError("This event is closed — its shift roster is frozen");
  }
  await requireShiftManagerForScope(actor, cycleId);
  if (cycleRow.shiftSignupsOpenedAt !== null) {
    throw new ForbiddenError("This event's shift sign-ups are already open");
  }

  const [updated] = await db
    .update(cycle)
    .set({ shiftSignupsOpenedAt: new Date() })
    .where(eq(cycle.id, cycleId))
    .returning();
  return updated;
}

// D11 — confirm a pending proposal: the scope's shift_management holder
// admits a series that was placed after the open act, or put forward for the
// standing list, into the visible, claimable roster. Only that scope's
// manager can do it, and only while the series is unconfirmed.
export async function confirmShiftProposal(actor: Member, seriesId: string) {
  const series = await getShiftSeries(actor, seriesId);
  if (series.confirmedAt) {
    throw new ForbiddenError("This series isn't a pending proposal");
  }
  await requireShiftManagerForScope(actor, series.cycleId);

  const [updated] = await db
    .update(shiftSeries)
    .set({ confirmedAt: new Date() })
    .where(eq(shiftSeries.id, seriesId))
    .returning();
  return updated;
}

// Every unconfirmed placement in scopes the actor currently manages —
// the proposal-confirmation surface for the /shifts page and the cycle
// view. Empty for a member who manages nothing (or nothing pending).
export async function listPendingShiftProposals(actor: Member) {
  const managedScopes = await listShiftManagerScopesForMember(actor);
  if (managedScopes.length === 0) return [];
  const managedCycleIds = managedScopes.filter((s): s is string => s !== null);

  return db
    .select({ series: shiftSeries, cycleName: cycle.name, cycleId: cycle.id })
    .from(shiftSeries)
    .leftJoin(cycle, eq(cycle.id, shiftSeries.cycleId))
    .where(
      and(
        eq(shiftSeries.communityId, actor.communityId),
        isNull(shiftSeries.confirmedAt),
        isNull(shiftSeries.archivedAt),
        or(
          inArray(shiftSeries.cycleId, managedCycleIds),
          managedScopes.includes(null) ? isNull(shiftSeries.cycleId) : undefined,
        ),
      ),
    )
    .orderBy(desc(shiftSeries.createdAt));
}

// Re-place an existing series into another scope — standing → cycle,
// cycle → standing, or cycle → cycle (D10: every re-placement is the
// destination scope's manager's act, never an open free-for-all).
// Because the manager is personally placing it, the series lands
// confirmed immediately regardless of the target roster's window state
// — the proposal path exists for non-managers.
export async function setShiftSeriesScope(actor: Member, seriesId: string, cycleId: string | null) {
  const series = await getShiftSeries(actor, seriesId);
  if (series.cycleId === cycleId) {
    return series;
  }

  const communityRow = await getCommunityRow(actor.communityId);
  requireModuleEnabled(communityRow, "shifts");

  if (cycleId) {
    const [cycleRow] = await db
      .select()
      .from(cycle)
      .where(and(eq(cycle.id, cycleId), eq(cycle.communityId, actor.communityId)));
    if (!cycleRow) {
      throw new NotFoundError("Event not found in your community");
    }
    if (cycleRow.closedAt) {
      throw new ForbiddenError("This event is closed — its shift roster is frozen");
    }
  }
  await requireShiftManagerForScope(actor, cycleId);

  const [updated] = await db
    .update(shiftSeries)
    .set({ cycleId, confirmedAt: new Date() })
    .where(eq(shiftSeries.id, seriesId))
    .returning();
  return updated;
}

/**
 * The clock a series' times are read in: its event's zone, else the
 * Community's. Shifts happen at the venue, so this is the zone both the
 * coordinator's typed times and the roster's displayed ones belong to.
 */
export async function getShiftSeriesTimeZone(actor: Member, seriesId: string): Promise<string> {
  const series = await getShiftSeries(actor, seriesId);
  return getEventTimeZone(actor.communityId, series.cycleId);
}
