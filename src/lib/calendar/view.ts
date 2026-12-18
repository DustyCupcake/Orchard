import type { member as memberTable } from "@/db/schema";
import { effectiveTimeZone, formatTimeInZone, localDateInZone, sameTimeZone, type DayItem } from "../dates";
import { listOnceEverAnswers } from "../profile-questions";
import { getCycle, getEventClocks, listCycles, resolveDefaultScopeSegment, resolveViewScopeFromSegment } from "../cycles";
import { listBranches } from "../settings/branches";
import { listMyTaskMilestones, milestoneDayItem } from "../tasks";
import { listMyCalendarEvents } from "../calendar-events";
import { getNextCutoffAt } from "../input-rounds";
import { listAssemblies } from "../assemblies";
import { listPolls } from "../scheduling-polls";
import { listPublishedSchedule } from "../event-scheduling";
import { isModuleEnabled } from "../modules";
import { getCommunity } from "../settings";
import { listActiveBudgetCycles } from "../budget";
import { listMySignupsWithOccurrence } from "../shifts";
import {
  buildLayerTree,
  eventWideLayerKey,
  isEntryVisible,
  NO_OVERRIDES,
  normalizeOverrides,
  resolveVisibility,
  type EntryLayer,
  type LayerEvent,
  type LayerOverrides,
} from "./layers";

type Member = typeof memberTable.$inferSelect;

export type CalendarEntryKind =
  | "phase_start"
  | "phase_end"
  | "milestone"
  | "calendar_event"
  | "input_round_cutoff"
  | "assembly_agenda_ends"
  | "assembly_notice_ends"
  | "assembly_voting_ends"
  | "poll_confirmed"
  | "event_confirmed"
  | "birthday"
  | "shift_occurrence"
  | "budget_deadline";

export interface CalendarEntry {
  date: string; // YYYY-MM-DD
  kind: CalendarEntryKind;
  label: string;
  href: string;
  /**
   * Which event and phase the entry belongs to, so the page can write its day
   * in terms of them (src/lib/dates/day-labeler.ts). Display-only; never used
   * for sorting or identity. Absent, or with no event, it reads as a plain date.
   */
  scope?: DayItem;
  /**
   * Which calendar layer the entry belongs to — an event (with a branch, when
   * the thing has one) or a part of the community layer. What the member's
   * layer choices show and hide (src/lib/calendar/layers.ts).
   */
  layer: EntryLayer;
  /** Set when the entry sits on the venue's day and the venue is on another clock than the viewer — "09:00 Asia/Tokyo, venue time". */
  note?: string;
}

// The calendar day a moment falls on *for the viewer*. Only for real
// instants — a deadline, a confirmed slot, a shift. A stored calendar
// date (a phase boundary, a milestone, a birthday) is already a day and
// must not be passed through here: 2026-09-14 is the 14th everywhere,
// and shifting it by a zone would move it.
function dayInZone(d: Date | string, timeZone: string): string {
  return localDateInZone(typeof d === "string" ? d : d.toISOString(), timeZone);
}

// A birthday's stored answer is one fixed YYYY-MM-DD with no year that
// still means anything on a forward-looking calendar — resolved as
// "the next time this month/day comes around," recomputed fresh on
// every read rather than stored, the same live-on-read posture this
// codebase defaults to everywhere it isn't a documented caching
// exception (see src/lib/dates/resolve.ts's own header comment).
function nextYearlyOccurrence(storedDate: string, today: string): string {
  const [, month, day] = storedDate.split("-");
  const year = Number(today.slice(0, 4));
  const thisYear = `${year}-${month}-${day}`;
  return thisYear >= today ? thisYear : `${year + 1}-${month}-${day}`;
}

// The Calendar view's own read layer — docs/plans/development-plan.md's
// Phase 44: "one Community-wide calendar reading every dated thing
// that already exists across the app as its own layer." Every source
// below is read as-is, no schema or scope changes to any of them (see
// that phase's own Depends-on list) — Phase boundaries/milestones/
// events are the current Cycle's / the actor's own; Input rounds,
// Assemblies, Scheduling polls, and Event scheduling are core (not
// module-gated) so every member sees the same community-wide layer
// there.
//
// Dates that are instants are placed on the day they fall on in the
// viewer's own zone — Member.timeZone, else the Community's, else UTC —
// except the programme and shifts, which sit on their venue's day; dates
// that are already plain days are left exactly as stored.
export interface CalendarViewOptions {
  /** The member's own layer choices, on top of the defaults. */
  overrides?: LayerOverrides;
  /** The events the view scope covers. Resolved from the member's own scope when left out. */
  inView?: string[];
}

// The events the view scope covers: the selected event, or every active event.
async function resolveInViewEventIds(actor: Member): Promise<string[]> {
  const scope = await resolveViewScopeFromSegment(actor, await resolveDefaultScopeSegment(actor));
  if (!scope) return [];
  return scope.kind === "aggregate" ? scope.cycles.map((c) => c.id) : [scope.cycle.id];
}

export async function getCalendarView(actor: Member, options: CalendarViewOptions = {}) {
  const entries: CalendarEntry[] = [];

  const communityRow = await getCommunity(actor);
  const timeZone = effectiveTimeZone(actor, communityRow);
  const now = new Date();
  const today = dayInZone(now, timeZone);

  // The programme and shifts happen at the venue, so they sit on the day
  // they fall on *there* — a Saturday-morning shift is on Saturday for
  // everyone, including a member whose own clock puts it on Friday night.
  // Everything else that is an instant (deadlines and the like) is placed
  // on the viewer's own day.
  const venueZone = await getEventClocks(actor.communityId);
  // The entry already sits on the venue's day; when the venue's clock is not
  // the viewer's, say what time that is there, so the day isn't a surprise.
  const venueNote = (startsAt: Date | string, zone: string): { note?: string } =>
    sameTimeZone(zone, timeZone)
      ? {}
      : { note: `${formatTimeInZone(typeof startsAt === "string" ? startsAt : startsAt.toISOString(), zone)} ${zone}, venue time` };

  const myMilestones = await listMyTaskMilestones(actor);
  for (const m of myMilestones) {
    if (m.resolvedDate) {
      entries.push({
        date: m.resolvedDate,
        kind: "milestone",
        label: `${m.label} — ${m.taskTitle}`,
        href: `/tasks/${m.taskId}`,
        scope: milestoneDayItem(m, { cycleId: m.taskCycleId, phaseId: m.taskPhaseId }),
        // Held tasks with no event are the member's own, not any event's.
        layer: m.taskCycleId ? { eventId: m.taskCycleId, branchId: m.taskBranchId } : { community: "yours" },
      });
    }
  }

  const myEvents = await listMyCalendarEvents(actor);
  for (const e of myEvents) {
    if (e.date) {
      entries.push({
        date: e.date,
        kind: "calendar_event",
        label: e.title,
        href: "/calendar",
        scope: { cycleId: e.cycleId },
        // An entry with no event is the member's own, or one someone shared with the community.
        layer: e.cycleId
          ? { eventId: e.cycleId, branchId: e.sharedBranchId }
          : { community: e.memberId === actor.id ? "yours" : "community_events" },
      });
    }
  }

  const nextCutoff = await getNextCutoffAt(actor);
  if (nextCutoff) {
    entries.push({ date: dayInZone(nextCutoff, timeZone), kind: "input_round_cutoff", label: "Input round cutoff", href: "/input-rounds", layer: { community: "input_rounds" } });
  }

  const assemblies = await listAssemblies(actor);
  for (const a of assemblies) {
    if (a.phase === "closed") continue; // a settled Assembly stops being calendar-relevant
    entries.push({ date: dayInZone(a.agendaEndsAt, timeZone), kind: "assembly_agenda_ends", label: `${a.title} — agenda closes`, href: "/assemblies", layer: { community: "assemblies" } });
    entries.push({ date: dayInZone(a.noticeEndsAt, timeZone), kind: "assembly_notice_ends", label: `${a.title} — notice ends`, href: "/assemblies", layer: { community: "assemblies" } });
    entries.push({ date: dayInZone(a.votingEndsAt, timeZone), kind: "assembly_voting_ends", label: `${a.title} — voting closes`, href: "/assemblies", layer: { community: "assemblies" } });
  }

  const polls = await listPolls(actor);
  for (const poll of polls) {
    // Only a resolved poll produces a single dated moment worth
    // plotting — an open-ended availability range isn't "a date" yet.
    if (poll.confirmedSlotStart) {
      entries.push({ date: dayInZone(poll.confirmedSlotStart, timeZone), kind: "poll_confirmed", label: poll.title, href: "/scheduling-polls", layer: { community: "polls" } });
    }
  }

  const publishedSchedule = await listPublishedSchedule(actor);
  for (const p of publishedSchedule) {
    const slot = p.confirmedSlot as { startsAt: string; endsAt: string } | null;
    if (p.status === "confirmed" && slot?.startsAt) {
      entries.push({
        date: dayInZone(slot.startsAt, venueZone(p.cycleId)),
        kind: "event_confirmed",
        label: p.title,
        href: "/schedule",
        scope: { cycleId: p.cycleId },
        layer: p.cycleId ? { eventId: p.cycleId } : { community: "community_events" },
        ...venueNote(slot.startsAt, venueZone(p.cycleId)),
      });
    }
  }

  // Shifts and Budget both predate this view (Phases 29-30, 26-27) but
  // never got picked up as a layer here — see docs/plans/development-plan.md's
  // Phase 49. A member's own upcoming signed-up occurrences (not every
  // occurrence community-wide, matching every other layer here staying
  // "the actor's own" wherever that reading applies).
  if (isModuleEnabled(communityRow, "shifts")) {
    const mySignups = await listMySignupsWithOccurrence(actor);
    for (const s of mySignups) {
      if (s.signup.status === "signed_up" && new Date(s.occurrence.startsAt) >= now) {
        entries.push({
          date: dayInZone(s.occurrence.startsAt, venueZone(s.series.cycleId)),
          kind: "shift_occurrence",
          label: `${s.series.title} shift`,
          href: "/shifts",
          scope: { cycleId: s.series.cycleId },
          // A standing series (no event) is the member's own routine.
          layer: s.series.cycleId ? { eventId: s.series.cycleId, branchId: s.series.branchId } : { community: "yours" },
          ...venueNote(s.occurrence.startsAt, venueZone(s.series.cycleId)),
        });
      }
    }
  }

  // Each budget's own proposal deadline, while it's still meaningful
  // (proposals_open) — one per running event, plus the community's own,
  // each linking to its own page. A budget with no deadline adds nothing:
  // its proposals stay open until the owner closes them. Visible to every
  // member the same way the Budget page itself already is, not a new
  // restriction.
  if (isModuleEnabled(communityRow, "budget")) {
    for (const budgetCycle of await listActiveBudgetCycles(actor)) {
      if (budgetCycle.status !== "proposals_open" || !budgetCycle.proposalDeadline) continue;
      entries.push({
        date: dayInZone(budgetCycle.proposalDeadline, timeZone),
        kind: "budget_deadline",
        label: `${budgetCycle.title} — proposal deadline`,
        href: budgetCycle.cycleId ? `/${budgetCycle.cycleId}/budget` : "/budget/fund",
        layer: budgetCycle.cycleId ? { eventId: budgetCycle.cycleId } : { community: "community_budget" },
      });
    }
  }

  const onceEverAnswers = await listOnceEverAnswers(actor);
  for (const { question, answer } of onceEverAnswers) {
    if (question.responseType === "date" && typeof answer.value === "string") {
      entries.push({
        date: nextYearlyOccurrence(answer.value, today),
        kind: "birthday",
        label: `${question.label} (yours)`,
        href: "/profile/traits",
        layer: { community: "birthdays" },
      });
    }
  }

  // Which layers exist: every event the community has, and under each the
  // branches that have something dated in it (read off the entries above, so a
  // branch with nothing to show gets no checkbox).
  const [allCycles, branchRows, inViewIds] = await Promise.all([
    listCycles(actor),
    listBranches(actor),
    options.inView ?? resolveInViewEventIds(actor),
  ]);
  const branchesSeen = new Map<string, Set<string>>();
  for (const e of entries) {
    if ("community" in e.layer || !e.layer.branchId) continue;
    const seen = branchesSeen.get(e.layer.eventId) ?? new Set<string>();
    seen.add(e.layer.branchId);
    branchesSeen.set(e.layer.eventId, seen);
  }
  const layerEvents: LayerEvent[] = allCycles.map((c) => ({
    id: c.id,
    name: c.name,
    closed: c.closedAt !== null,
    branches: branchRows.filter((b) => branchesSeen.get(c.id)?.has(b.id)).map((b) => ({ id: b.id, name: b.name })),
  }));
  const inView = allCycles.filter((c) => inViewIds.includes(c.id));
  const tree = buildLayerTree({ events: layerEvents, inView: inView.map((c) => c.id) });
  const overrides = normalizeOverrides(tree, options.overrides ?? NO_OVERRIDES);
  const visible = resolveVisibility(tree, overrides);

  const shown = entries.filter((e) => isEntryVisible(tree, visible, e.layer));

  // Phase boundaries belong to their event as a whole, so they are read only
  // for the events whose event-wide layer is showing — a hidden event costs
  // nothing.
  const phaseCycles = await Promise.all(
    allCycles.filter((c) => visible.get(eventWideLayerKey(c.id))).map((c) => getCycle(actor, c.id)),
  );
  for (const withPhases of phaseCycles) {
    for (const p of withPhases.phases) {
      const scope = { cycleId: withPhases.id, phaseId: p.id };
      const layer: EntryLayer = { eventId: withPhases.id };
      if (p.startDate) {
        shown.push({ date: p.startDate, kind: "phase_start", label: `${p.name} starts`, href: "/participation", scope, layer });
      }
      if (p.endDate) {
        shown.push({ date: p.endDate, kind: "phase_end", label: `${p.name} ends`, href: "/participation", scope, layer });
      }
    }
  }

  shown.sort((a, b) => a.date.localeCompare(b.date));
  return {
    entries: shown,
    // The events the view scope covers, which is what the layers start from.
    inView: inView.map((c) => ({ id: c.id, name: c.name })),
    // What the entries were filtered with, so a panel is drawn from the same
    // resolution rather than a second one that could disagree.
    layers: { tree, visible, overrides },
    // What the entries above were placed in, and which day that makes
    // "today" — the page needs both, and deriving them again there is how
    // the grid and the list would end up disagreeing.
    timeZone,
    today,
  };
}
