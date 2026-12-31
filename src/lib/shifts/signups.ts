import { and, asc, desc, eq, inArray, lt } from "drizzle-orm";
import { getEventClocks } from "../cycles/time-zone";
import { db } from "@/db";
import { notInClosedEvent } from "../cycles/open-filter";
import { cycle, member, shiftOccurrence, shiftSeries, shiftSignup } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import type { PersonRef } from "../avatars";
import { personColumns } from "../person-columns";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import { type NeedsAction } from "../needs-action";
import { listShiftManagerScopesForMember } from "./management";
import { listShiftOrganisers } from "./organisers";
import { isShiftCoordinator, listShiftSeries, requireShiftCoordinator } from "./series";
import { effectiveCapacity, getShiftOccurrence } from "./occurrences";

type Member = typeof memberTable.$inferSelect;

// "Any member can sign up for an occurrence up to its capacity (first-
// come ... no waitlist for v1)."
export async function signUpForShift(actor: Member, occurrenceId: string) {
  const { occurrence, series } = await getShiftOccurrence(actor, occurrenceId);

  // D11 roster gate: a cycle-placed series is claimable only when it's
  // both confirmed into its roster AND that roster has been opened by
  // its shift_management holder. An unconfirmed proposal is hidden and
  // never claimable; a confirmed series in a still-collecting roster is
  // visible-but-closed until the open act. Standing series stay
  // always-open.
  if (!series.confirmedAt) {
    throw new ConflictError("The shift manager hasn't confirmed these shifts yet");
  }
  if (series.cycleId) {
    const [cycleRow] = await db
      .select({ shiftSignupsOpenedAt: cycle.shiftSignupsOpenedAt })
      .from(cycle)
      .where(eq(cycle.id, series.cycleId));
    if (!cycleRow?.shiftSignupsOpenedAt) {
      throw new ConflictError("This event's shift sign-ups aren't open yet — its shift manager opens them with a single act");
    }
  }

  if (series.archivedAt) {
    throw new ConflictError("This shift series is archived");
  }
  if (new Date() >= new Date(occurrence.startsAt)) {
    throw new ConflictError("This occurrence has already started");
  }

  const [existing] = await db
    .select({ id: shiftSignup.id })
    .from(shiftSignup)
    .where(and(eq(shiftSignup.occurrenceId, occurrenceId), eq(shiftSignup.memberId, actor.id)));
  if (existing) {
    throw new ConflictError("You're already signed up for this occurrence");
  }

  const currentSignups = await db
    .select({ id: shiftSignup.id })
    .from(shiftSignup)
    .where(eq(shiftSignup.occurrenceId, occurrenceId));
  if (currentSignups.length >= effectiveCapacity(occurrence, series)) {
    throw new ConflictError("This shift is full");
  }

  const [created] = await db.insert(shiftSignup).values({ occurrenceId, memberId: actor.id }).returning();
  return created;
}

// "Can withdraw before it starts" — a real delete, freeing the slot;
// there's no "withdrawn" status in the shift_signup_status enum.
export async function withdrawFromShift(actor: Member, occurrenceId: string) {
  const { occurrence } = await getShiftOccurrence(actor, occurrenceId);
  if (new Date() >= new Date(occurrence.startsAt)) {
    throw new ConflictError("This occurrence has already started");
  }

  const deleted = await db
    .delete(shiftSignup)
    .where(and(eq(shiftSignup.occurrenceId, occurrenceId), eq(shiftSignup.memberId, actor.id)))
    .returning();
  if (deleted.length === 0) {
    throw new NotFoundError("You're not signed up for this occurrence");
  }
  return deleted[0];
}

// Safe without an explicit community filter — a member's own signups
// can only ever point at occurrences from their own community, since
// signUpForShift already validated that at creation time.
export async function listMySignups(actor: Member) {
  return db
    .select()
    .from(shiftSignup)
    .where(eq(shiftSignup.memberId, actor.id))
    .orderBy(desc(shiftSignup.signedUpAt));
}

// Who is signed up for one shift, for any member of the community. Whether
// each person turned up (`status`) is only for whoever runs the shifts: it is
// what they mark, not something to publish about people.
export async function listSignupsForOccurrence(actor: Member, occurrenceId: string) {
  const { series } = await getShiftOccurrence(actor, occurrenceId);
  const runsIt = await isShiftCoordinator(actor, series);
  if (!series.confirmedAt && !runsIt) {
    throw new NotFoundError("Shift occurrence not found");
  }

  const rows = await db
    .select({ signup: shiftSignup, memberName: member.name })
    .from(shiftSignup)
    .innerJoin(member, eq(member.id, shiftSignup.memberId))
    .where(eq(shiftSignup.occurrenceId, occurrenceId))
    .orderBy(asc(shiftSignup.signedUpAt));
  return rows.map(({ signup, memberName }) => ({
    id: signup.id,
    occurrenceId: signup.occurrenceId,
    memberId: signup.memberId,
    memberName,
    signedUpAt: signup.signedUpAt,
    ...(runsIt && { status: signup.status }),
  }));
}

// Who is signed up for each of these occurrences, in sign-up order. Open to
// every member of the community — seeing who is on a shift is how people tell
// which ones still need someone — so it asks for no coordinator role, only
// that the names are the viewer's own community's. An occurrence nobody has
// joined has no entry.
export async function listSignupPeopleForOccurrences(
  actor: Member,
  occurrenceIds: string[],
): Promise<Map<string, PersonRef[]>> {
  const byOccurrence = new Map<string, PersonRef[]>();
  if (occurrenceIds.length === 0) return byOccurrence;

  const rows = await db
    .select({ occurrenceId: shiftSignup.occurrenceId, person: personColumns })
    .from(shiftSignup)
    .innerJoin(member, eq(shiftSignup.memberId, member.id))
    .innerJoin(shiftOccurrence, eq(shiftSignup.occurrenceId, shiftOccurrence.id))
    .innerJoin(shiftSeries, eq(shiftOccurrence.seriesId, shiftSeries.id))
    .where(and(inArray(shiftSignup.occurrenceId, occurrenceIds), eq(shiftSeries.communityId, actor.communityId)))
    .orderBy(asc(shiftSignup.signedUpAt));
  for (const row of rows) {
    const people = byOccurrence.get(row.occurrenceId) ?? [];
    people.push(row.person);
    byOccurrence.set(row.occurrenceId, people);
  }
  return byOccurrence;
}

/** The same, as names only (the agent tools read this). */
export async function listSignupNamesForOccurrences(
  actor: Member,
  occurrenceIds: string[],
): Promise<Map<string, string[]>> {
  const people = await listSignupPeopleForOccurrences(actor, occurrenceIds);
  return new Map([...people].map(([id, list]) => [id, list.map((p) => p.name)] as const));
}

// Joined with occurrence/series info — the shape the /shifts page needs
// to show "your past shifts" alongside a mark-completed prompt, without
// a second round of per-occurrence lookups. Same community-scoping
// argument as listMySignups above (a member's own signups can only
// ever point at their own community's occurrences). openEventsOnly
// leaves out shifts from an event that has since closed, for the
// dashboard's "mark it complete" prompt: those are history, not chores.
export async function listMySignupsWithOccurrence(
  actor: Member,
  { openEventsOnly = false }: { openEventsOnly?: boolean } = {},
) {
  return db
    .select({ signup: shiftSignup, occurrence: shiftOccurrence, series: shiftSeries })
    .from(shiftSignup)
    .innerJoin(shiftOccurrence, eq(shiftSignup.occurrenceId, shiftOccurrence.id))
    .innerJoin(shiftSeries, eq(shiftOccurrence.seriesId, shiftSeries.id))
    .where(
      and(eq(shiftSignup.memberId, actor.id), openEventsOnly ? notInClosedEvent(shiftSeries.cycleId) : undefined),
    )
    .orderBy(desc(shiftOccurrence.startsAt));
}

async function getSignupWithContext(actor: Member, signupId: string) {
  const [row] = await db
    .select({ signup: shiftSignup, occurrence: shiftOccurrence, series: shiftSeries })
    .from(shiftSignup)
    .innerJoin(shiftOccurrence, eq(shiftSignup.occurrenceId, shiftOccurrence.id))
    .innerJoin(shiftSeries, eq(shiftOccurrence.seriesId, shiftSeries.id))
    .where(and(eq(shiftSignup.id, signupId), eq(shiftSeries.communityId, actor.communityId)));
  if (!row) {
    throw new NotFoundError("Signup not found");
  }
  return row;
}

function requireOccurrenceEnded(occurrence: { endsAt: Date | string }) {
  if (new Date() < new Date(occurrence.endsAt)) {
    throw new ConflictError("This occurrence hasn't ended yet");
  }
}

// "Self-reported by the signed-up member once the occurrence's endsAt
// has passed" — the same trust posture (access follows the task, not a
// verification chain) everything else in this codebase already uses.
export async function markShiftSignupCompleted(actor: Member, signupId: string) {
  const { signup, occurrence } = await getSignupWithContext(actor, signupId);
  if (signup.memberId !== actor.id) {
    throw new ForbiddenError("Only the signed-up member can mark their own completion");
  }
  requireOccurrenceEnded(occurrence);
  if (signup.status !== "signed_up") {
    throw new ConflictError(`This signup is already ${signup.status}`);
  }

  const [updated] = await db
    .update(shiftSignup)
    .set({ status: "completed" })
    .where(eq(shiftSignup.id, signupId))
    .returning();
  return updated;
}

// "A series coordinator can also mark a signup no_show — a real,
// visible, logged call, not automatic, the same posture Requirement
// waiving already established."
export async function markShiftSignupNoShow(actor: Member, signupId: string) {
  const { signup, occurrence, series } = await getSignupWithContext(actor, signupId);
  await requireShiftCoordinator(actor, series);
  requireOccurrenceEnded(occurrence);
  if (signup.status !== "signed_up") {
    throw new ConflictError(`This signup is already ${signup.status}`);
  }

  const [updated] = await db
    .update(shiftSignup)
    .set({ status: "no_show" })
    .where(eq(shiftSignup.id, signupId))
    .returning();
  return updated;
}

export interface ShiftCoordinatorNeedsAction {
  occurrenceId: string;
  seriesTitle: string;
  startsAt: Date;
  /** The venue clock the shift ran on, so its date reads the same for everyone. */
  timeZone: string;
  /** The event the shift belongs to, so its date can be read in terms of it; null for a standing series. */
  cycleId: string | null;
  unresolvedCount: number;
}

// Dashboard's own needs-action surface for a shift manager — see
// docs/plans/development-plan.md's Phase 49. A series somebody organises
// through its task is that person's to mark up, and the scope's shift
// manager's otherwise. Checked per series since no existing
// query already knows "every series I manage" the way
// isRecruitmentTaskHolder knows a single task pointer. Gracefully
// returns [] for a member who manages nothing, same posture as this
// phase's other three needs-action functions. A scope with no filled
// manager surfaces as an unmanaged gap on the roster views instead of
// a per-person dashboard entry.
export async function listShiftCoordinatorNeedsAction(actor: Member): Promise<NeedsAction<ShiftCoordinatorNeedsAction>> {
  const allSeries = await listShiftSeries(actor);
  const organisers = await listShiftOrganisers(allSeries.map((s) => s.sourceTaskId));
  const coordinated: string[] = [];
  const mine = new Set<string>();
  for (const s of allSeries) {
    const organiser = s.sourceTaskId ? organisers.get(s.sourceTaskId) : undefined;
    if (organiser?.active) {
      if (organiser.holders.some((h) => h.id === actor.id)) {
        coordinated.push(s.id);
        mine.add(s.id);
      }
    } else if (await isShiftCoordinator(actor, s)) {
      coordinated.push(s.id);
    }
  }
  if (coordinated.length === 0) return { personal: [], shared: [] };

  const rows = await db
    .select({ occurrence: shiftOccurrence, seriesTitle: shiftSeries.title, cycleId: shiftSeries.cycleId })
    .from(shiftOccurrence)
    .innerJoin(shiftSeries, eq(shiftOccurrence.seriesId, shiftSeries.id))
    .innerJoin(shiftSignup, eq(shiftSignup.occurrenceId, shiftOccurrence.id))
    .where(
      and(
        inArray(shiftOccurrence.seriesId, coordinated),
        lt(shiftOccurrence.endsAt, new Date()),
        eq(shiftSignup.status, "signed_up"),
        notInClosedEvent(shiftSeries.cycleId),
      ),
    );

  const clockFor = await getEventClocks(actor.communityId);
  const seriesByOccurrence = new Map(rows.map((r) => [r.occurrence.id, r.occurrence.seriesId]));
  const byOccurrence = new Map<string, ShiftCoordinatorNeedsAction>();
  for (const r of rows) {
    const existing = byOccurrence.get(r.occurrence.id);
    if (existing) {
      existing.unresolvedCount++;
    } else {
      byOccurrence.set(r.occurrence.id, {
        occurrenceId: r.occurrence.id,
        seriesTitle: r.seriesTitle,
        startsAt: r.occurrence.startsAt,
        timeZone: clockFor(r.cycleId),
        cycleId: r.cycleId,
        unresolvedCount: 1,
      });
    }
  }
  const items = [...byOccurrence.values()].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());

  // Split per D12. Note the *coordinated* list above was built by
  // isShiftCoordinator, which an open module makes true for every series in
  // every scope — so without this, marking up a past occurrence's shifts
  // would appear as a personal chore on every member's dashboard. The
  // manager ids are the same ones isSharedByOpenness checks, and
  // resolveShiftManager is a `.limit(1)` among them, so "is this member one
  // of the managers" is the right test, not "is this the picked manager".
  const reallyHolds = (await listShiftManagerScopesForMember(actor)).length > 0;
  // What the actor organises through a task of their own is always theirs.
  const isPersonal = (i: ShiftCoordinatorNeedsAction) =>
    reallyHolds || mine.has(seriesByOccurrence.get(i.occurrenceId)!);
  return { personal: items.filter(isPersonal), shared: items.filter((i) => !isPersonal(i)) };
}
