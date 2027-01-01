import type { PersonRef } from "./avatars";
import { personColumns } from "./person-columns";
import { and, desc, eq, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import type { DbOrTx } from "@/db";
import {
  cycle,
  MEAL_SLOTS,
  member as memberTable,
  participation,
} from "@/db/schema";
import { NotFoundError } from "./errors";
import { syncComputedTiers } from "./settings/tiers";
import { requireCycleOpen } from "./cycles/lifecycle";
import { listOpenCycles } from "./cycles/crud";
import { countCapacityHolds } from "./recruitment/joining";
import { membersOf } from "./members/current";

// The `member` table is imported as a value here (listComingMembers below
// joins against it) and used as the type through this alias, rather than
// carrying a second type-only import under another name.
type Member = typeof memberTable.$inferSelect;

async function requireCycleInCommunity(actor: Member, cycleId: string) {
  const [row] = await db
    .select()
    .from(cycle)
    .where(and(eq(cycle.id, cycleId), eq(cycle.communityId, actor.communityId)));
  if (!row) {
    throw new NotFoundError("Event not found");
  }
  return row;
}

// A clock time as a form sends it ("18:30"), or as Postgres hands it back
// ("18:30:00"). Optional everywhere: nobody has to give one.
const timeOfDay = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, "Use a time like 18:30")
  .nullable()
  .optional();

export const declareParticipationInput = z.object({
  status: z.enum(["unknown", "coming", "maybe", "not_coming"]),
  arrivalDate: z.string().min(1).nullable().optional(),
  departureDate: z.string().min(1).nullable().optional(),
  // All four are optional and independent. They let the Kitchen tell whether
  // someone who arrives or leaves part-way through a day is there for a given
  // meal; without them that day is counted and flagged as uncertain. A first
  // or last meal beats a time when both are given.
  arrivalTime: timeOfDay,
  departureTime: timeOfDay,
  firstMeal: z.enum(MEAL_SLOTS).nullable().optional(),
  lastMeal: z.enum(MEAL_SLOTS).nullable().optional(),
  note: z.string().nullable().optional(),
});
export type DeclareParticipationInput = z.infer<typeof declareParticipationInput>;

// §4.3/8d (D14) + docs/plans/archive/joining-admission-plan.md §2 — "accepting or
// redeeming seeds participation(cycle, member, 'coming') idempotently,
// whatever lane the newcomer arrived through" (J12). Extracted out of
// the three places that used to each carry their own copy (invites.ts's
// redemption, decisions.ts's applicant conversion, and now the
// consensus window's completion) so that J12 is one function with one
// definition rather than three that have to be kept agreeing.
//
// Deliberately *not* declareParticipation: this is the platform seeding
// a place for someone who is not in the room to hold a vote, and it
// runs inside the caller's transaction. The same select-then-insert
// posture every other idempotent participation write uses — there is no
// DB-level unique constraint on participation.
export async function seedCycleParticipation(
  tx: DbOrTx,
  cycleId: string | null,
  memberId: string,
) {
  if (!cycleId) return null;
  const [existing] = await tx
    .select({ id: participation.id })
    .from(participation)
    .where(and(eq(participation.cycleId, cycleId), eq(participation.memberId, memberId)));
  if (existing) return existing;
  const [created] = await tx
    .insert(participation)
    .values({ cycleId, memberId, status: "coming" })
    .returning();
  return created;
}

// "Resubmittable as plans change" — upserts in place, the same
// select-then-update-or-insert posture Assemblies' submitAssemblyResponse
// / Budget's submitBudgetVote already use.
export async function declareParticipation(actor: Member, cycleId: string, input: DeclareParticipationInput) {
  const cycleRow = await requireCycleInCommunity(actor, cycleId);
  requireCycleOpen(cycleRow);

  // An omitted arrivalDate/departureDate/note leaves whatever is already
  // stored alone; an explicit null still clears it. This is what lets the
  // Dashboard's/Community's one-click status buttons (src/components/
  // EventParticipation.tsx) submit `status` and nothing else without
  // silently wiping the dates and note someone typed into /participation's
  // own full form. Every pre-existing caller parses its form into explicit
  // nulls — the Events form always sends a value, even an empty one, which
  // parses to null — so no existing call site changes behavior, and
  // /api/cycles/[id]/participation still clears on a body that omits them
  // only if it sends them as explicit nulls, same as before.
  const values = {
    status: input.status,
    ...(input.arrivalDate !== undefined && { arrivalDate: input.arrivalDate }),
    ...(input.departureDate !== undefined && { departureDate: input.departureDate }),
    ...(input.arrivalTime !== undefined && { arrivalTime: input.arrivalTime && input.arrivalTime.slice(0, 5) }),
    ...(input.departureTime !== undefined && { departureTime: input.departureTime && input.departureTime.slice(0, 5) }),
    ...(input.firstMeal !== undefined && { firstMeal: input.firstMeal }),
    ...(input.lastMeal !== undefined && { lastMeal: input.lastMeal }),
    ...(input.note !== undefined && { note: input.note }),
    updatedAt: new Date(),
  };

  const [existing] = await db
    .select()
    .from(participation)
    .where(and(eq(participation.cycleId, cycleId), eq(participation.memberId, actor.id)));

  let result;
  if (existing) {
    const [updated] = await db
      .update(participation)
      .set(values)
      .where(eq(participation.id, existing.id))
      .returning();
    result = updated;
  } else {
    const [created] = await db
      .insert(participation)
      .values({ cycleId, memberId: actor.id, ...values })
      .returning();
    result = created;
  }

  // A status change is the only thing that could move a
  // cycle_type_count Tier's count — see docs/plans/development-plan.md's
  // Phase 40 and src/lib/settings/tiers.ts's syncComputedTiers.
  await syncComputedTiers(actor.id, actor.communityId);

  // Someone no longer coming leaves a place free for whoever is waiting for one.
  if (input.status !== "coming") {
    const { releaseWaitlist } = await import("./recruitment/admission");
    await releaseWaitlist(cycleId);
  }

  return result;
}

// Default `unknown` shape for a member who hasn't declared anything
// yet — no row is materialized until they actually submit, so a first
// visit to /participation isn't itself a write.
export async function getMyParticipation(actor: Member, cycleId: string) {
  const [row] = await db
    .select()
    .from(participation)
    .where(and(eq(participation.cycleId, cycleId), eq(participation.memberId, actor.id)));
  return (
    row ?? {
      id: null,
      cycleId,
      memberId: actor.id,
      status: "unknown" as const,
      arrivalDate: null,
      departureDate: null,
      arrivalTime: null,
      departureTime: null,
      firstMeal: null,
      lastMeal: null,
      note: null,
      updatedAt: null,
    }
  );
}

// Remaining capacity is the plain difference, not clamped at zero —
// spec is explicit that hitting zero (or going past it) early "isn't a
// special case," just a real, visible number like any other limit here.
// The returning-priority window is purely time-computed from
// returningWindowClosesAt, the same no-scheduler-job pattern Assemblies'
// computeAssemblyPhase already established — null when the Community
// hasn't set one (most communities never will, per spec, unless
// Recruitment is on). Outstanding invite links whose lane resolves to
// the direct path (docs/plans/archive/joining-admission-plan.md §2/§4.1) "hold"
// capacity slots too, so they count against what's left here the same
// way getCycleJoiningState counts them at the door; any lane that
// routes through the evaluated application holds nothing.
export async function getCycleParticipationSummary(actor: Member, cycleId: string) {
  const cycleRow = await requireCycleInCommunity(actor, cycleId);

  const comingRows = await db
    .select({ memberId: participation.memberId })
    .from(participation)
    .where(and(eq(participation.cycleId, cycleId), eq(participation.status, "coming")));
  const comingCount = comingRows.length;

  const holds = await countCapacityHolds(cycleRow.communityId, cycleId);
  const usedCapacity = comingCount + holds;

  return {
    capacity: cycleRow.capacity,
    comingCount,
    holds,
    remainingCapacity: cycleRow.capacity === null ? null : cycleRow.capacity - usedCapacity,
    returningWindowClosesAt: cycleRow.returningWindowClosesAt,
    returningWindowOpen: cycleRow.returningWindowClosesAt
      ? new Date() < cycleRow.returningWindowClosesAt
      : null,
  };
}

// "Every open cycle this member has declared Participation `coming`
// for" — the nav switcher's own aggregate definition
// (docs/plans/development-plan.md's Phase 65). Every existing caller of
// getMyParticipation above resolves one cycle first; this is the bulk
// counterpart that doesn't exist yet.
export async function listComingCycleIds(actor: Member): Promise<string[]> {
  const rows = await db
    .select({ cycleId: participation.cycleId })
    .from(participation)
    .innerJoin(cycle, eq(cycle.id, participation.cycleId))
    .where(
      and(
        eq(participation.memberId, actor.id),
        eq(cycle.communityId, actor.communityId),
        isNull(cycle.closedAt),
        eq(participation.status, "coming"),
      ),
    );
  return rows.map((r) => r.cycleId);
}

// "Everyone in this Community who has declared Participation `coming`
// for this one event" — the other half of the pair above, and the ONE
// definition of who an event's attendees are.
//
// It is here, rather than in either of its two callers, because they have
// to agree: /members' cycle-scoped directory lists these rows, and a
// community indicator's event population *is* these members. Two queries
// that look the same and are written twice is a chart reading "of 8" above
// a list of 9, which is exactly the disagreement the indicator's own
// denominator exists to prevent (see
// src/lib/profile-questions/indicators.ts's populationFor).
//
// Not "everyone attached to the cycle" — `maybe` and `not_coming` are
// deliberately absent, because a "coming" count that includes the
// maybes is a capacity number, and a person who said they'd rather not is
// not someone a chart or a roster should be counting.
export async function listComingMembers(
  actor: Member,
  cycleId: string,
): Promise<PersonRef[]> {
  return db
    .select(personColumns)
    .from(participation)
    .innerJoin(memberTable, eq(participation.memberId, memberTable.id))
    .where(
      and(
        eq(participation.cycleId, cycleId),
        eq(participation.status, "coming"),
        // The actor's own community, not the caller's assumption about
        // it: scoping to another community's event is impossible via
        // participation, but the member filter doubles as the check.
        membersOf(actor.communityId),
      ),
    )
    .orderBy(memberTable.name);
}

// "Which open cycle has THIS member actually declared coming/maybe/
// not_coming to" — distinct from the nav's own view-scope resolvers
// (src/lib/cycles/view-scope.ts): a member glancing at a different
// cycle in their nav should never stop seeing their own outstanding
// profile questions (docs/plans/development-plan.md's Phase 65). Most-
// recently-started wins if a member has somehow declared on more than
// one open cycle. Falls back to the community's single open cycle when
// this member has declared on nothing at all — reproduces the old
// community-wide heuristic exactly for the overwhelmingly common
// single-cycle case; only returns null when there's genuinely nothing
// to resolve (0 or 2+ open cycles and no real declaration).
export async function getMemberDeclaredCycleId(actor: Member): Promise<string | null> {
  const [declared] = await db
    .select({ cycleId: participation.cycleId })
    .from(participation)
    .innerJoin(cycle, eq(cycle.id, participation.cycleId))
    .where(
      and(
        eq(participation.memberId, actor.id),
        eq(cycle.communityId, actor.communityId),
        isNull(cycle.closedAt),
        ne(participation.status, "unknown"),
      ),
    )
    .orderBy(desc(cycle.startedAt))
    .limit(1);
  if (declared) return declared.cycleId;

  const openCycles = await db
    .select({ id: cycle.id })
    .from(cycle)
    .where(and(eq(cycle.communityId, actor.communityId), isNull(cycle.closedAt)));
  return openCycles.length === 1 ? openCycles[0].id : null;
}

export type OpenEventParticipationCard = {
  id: string;
  name: string;
  startDate: string | null;
  endDate: string | null;
  capacity: number | null;
  comingCount: number;
  holds: number;
  remainingCapacity: number | null;
  myStatus: "unknown" | "coming" | "maybe" | "not_coming";
};

// "What's open, and am I in it" — the bulk counterpart to
// getCycleParticipationSummary/getMyParticipation above, for the
// Dashboard's and Community's declare-joining cards
// (src/components/EventParticipation.tsx).
//
// Deliberately assembled from those two per-cycle functions rather than a
// hand-rolled group-by COUNT: outstanding direct-lane invitees "hold"
// capacity slots just like a declaration does (docs/plans/archive/joining-admission-plan.md
// §2/§4.1), so a second counting path here would be a second thing to keep
// honest against the Events page. The query count is bounded by the number
// of open cycles, which is near-always 1 — starting a second one while one's
// already open already takes an explicit confirmation (createCycle).
export async function listOpenEventParticipationCards(actor: Member): Promise<OpenEventParticipationCard[]> {
  const open = await listOpenCycles(actor);
  const cards = await Promise.all(
    open.map(async (c) => {
      const [summary, mine] = await Promise.all([
        getCycleParticipationSummary(actor, c.id),
        getMyParticipation(actor, c.id),
      ]);
      return {
        id: c.id,
        name: c.name,
        startDate: c.startDate,
        endDate: c.endDate,
        capacity: summary.capacity,
        comingCount: summary.comingCount,
        holds: summary.holds,
        remainingCapacity: summary.remainingCapacity,
        myStatus: mine.status,
      };
    }),
  );
  return sortEventsForDisplay(cards);
}

// Display order for the "current and upcoming" cards: soonest first, with
// undated events last (a community that hasn't set dates yet has no
// "upcoming" to speak of), then by name so the order is deterministic
// rather than whatever order rows came back in. listOpenCycles' own
// startedAt-desc order is the right order for an admin list, not this one.
function sortEventsForDisplay(cards: OpenEventParticipationCard[]): OpenEventParticipationCard[] {
  return [...cards].sort((a, b) => {
    if (a.startDate && b.startDate && a.startDate !== b.startDate) {
      return a.startDate < b.startDate ? -1 : 1;
    }
    if (a.startDate && !b.startDate) return -1;
    if (!a.startDate && b.startDate) return 1;
    return a.name.localeCompare(b.name);
  });
}
