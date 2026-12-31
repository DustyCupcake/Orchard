import Link from "next/link";
import { redirect } from "next/navigation";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import Tabs from "@/components/ui/Tabs";
import FlashBanner from "@/components/ui/FlashBanner";
import { BUTTON_SECONDARY } from "@/components/ui/kit";
import { listCycles } from "@/lib/cycles";
import { addDaysToDay } from "@/lib/shifts/views";
import { effectiveTimeZone, formatInstant, instantFromZoned } from "@/lib/dates";
import { getDayLabeler } from "@/lib/day-labeler";
import { loginUrl } from "@/lib/login-destination";
import { isModuleEnabled } from "@/lib/modules";
import { getCommunity, listBranches } from "@/lib/settings";
import {
  effectiveCapacity,
  listRosterSeries,
  listShiftOrganisers,
  listShiftSeries,
  listShiftStarts,
  listShiftsStartingBetween,
  listSignupPeopleForOccurrences,
  listUpcomingShiftOccurrences,
  orderScopes,
  resolveScope,
  shiftDay,
  shiftOffsets,
  STANDING_SCOPE_KEY,
  type ShiftScope,
} from "@/lib/shifts";
import { ROTA_MAX_DAYS, assignSeriesColors, rotaDays, rotaStartIndex, type RotaRow } from "@/lib/shifts/rota-days";
import { getViewingContext } from "@/lib/view-as";
import ShiftActions from "../ShiftActions";
import ShiftRota from "./ShiftRota";

export const dynamic = "force-dynamic";

// Who is on, and where the gaps are, over one or a few days
// (docs/plans/shift-cards-and-avatars-plan.md §2). A page of its own rather than
// a third view on /shifts, because it answers a different question: /shifts is
// for finding a shift to join and drops those that are over, and this lays the
// days out side by side, past ones included.
export default async function RotaPage({
  searchParams,
}: {
  searchParams: Promise<{ scope?: string; day?: string; notice?: string; error?: string }>;
}) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());
  const { scope: requestedScope, day: requestedDay, notice, error } = await searchParams;

  const communityRow = await getCommunity(viewing);
  if (!isModuleEnabled(communityRow, "shifts")) redirect("/shifts");

  const [allSeries, cycles, branches, upcoming, labeler] = await Promise.all([
    listShiftSeries(viewing),
    listCycles(viewing),
    listBranches(viewing),
    listUpcomingShiftOccurrences(viewing),
    getDayLabeler(),
  ]);

  // A tab per open event with a roster, and Standing. A closed event has no
  // tab, but a link to its rota still opens it.
  const cycleById = new Map(cycles.map((c) => [c.id, c] as const));
  const nextStartByScope = new Map<string, string>();
  for (const { occurrence, series } of upcoming) {
    const key = series.cycleId ?? STANDING_SCOPE_KEY;
    if (!nextStartByScope.has(key)) nextStartByScope.set(key, occurrence.startsAt.toISOString());
  }
  const scopes: ShiftScope[] = [];
  for (const key of new Set(allSeries.filter((s) => s.confirmedAt).map((s) => s.cycleId ?? STANDING_SCOPE_KEY))) {
    const nextStartsAt = nextStartByScope.get(key) ?? null;
    if (key === STANDING_SCOPE_KEY) {
      scopes.push({ key, label: "Standing", kind: "standing", nextStartsAt });
      continue;
    }
    const c = cycleById.get(key);
    if (c && (!c.closedAt || key === requestedScope)) scopes.push({ key, label: c.name, kind: "event", nextStartsAt });
  }
  const scope = resolveScope(requestedScope, scopes);
  const cycleId = scope?.kind === "event" ? scope.key : null;
  const cycleRow = cycleId ? cycleById.get(cycleId) : undefined;
  const signupsOpen = !cycleRow || cycleRow.shiftSignupsOpenedAt !== null;
  const zone = effectiveTimeZone(cycleRow ?? null, communityRow);

  const roster = scope ? await listRosterSeries(viewing, cycleId) : [];
  const seriesIds = roster.map((s) => s.id);
  const now = new Date();
  const today = shiftDay(zone, now);
  const dayKeys = rotaDays((await listShiftStarts(seriesIds)).map((at) => shiftDay(zone, at)));
  const todayIndex = rotaStartIndex(dayKeys, today);
  const start = requestedDay && /^\d{4}-\d{2}-\d{2}$/.test(requestedDay) ? rotaStartIndex(dayKeys, requestedDay) : todayIndex;
  const pageDays = dayKeys.slice(start, start + ROTA_MAX_DAYS);

  const occurrences =
    pageDays.length > 0
      ? await listShiftsStartingBetween(
          seriesIds,
          instantFromZoned(`${pageDays[0]}T06:00`, zone),
          instantFromZoned(`${addDaysToDay(pageDays[pageDays.length - 1], 1)}T06:00`, zone),
        )
      : [];
  const [peopleByOccurrence, organisers] = await Promise.all([
    listSignupPeopleForOccurrences(viewing, occurrences.map((o) => o.id)),
    listShiftOrganisers(roster.map((s) => s.sourceTaskId)),
  ]);

  const seriesById = new Map(roster.map((s) => [s.id, s] as const));
  const branchNameById = new Map(branches.map((b) => [b.id, b.name] as const));
  const colors = assignSeriesColors(roster);
  const rowsByDay = new Map<string, RotaRow[]>();
  for (const o of occurrences) {
    const series = seriesById.get(o.seriesId)!;
    const people = peopleByOccurrence.get(o.id) ?? [];
    const capacity = effectiveCapacity(o, series);
    const iAmSignedUp = people.some((p) => p.id === viewing.id);
    const started = o.startsAt <= now;
    const organiser = series.sourceTaskId ? organisers.get(series.sourceTaskId) : undefined;
    const row: RotaRow = {
      id: o.id,
      seriesId: series.id,
      cycleId: series.cycleId,
      title: series.title,
      description: series.description,
      branchId: series.branchId,
      branchName: series.branchId ? (branchNameById.get(series.branchId) ?? null) : null,
      tags: series.tags,
      capacity,
      signups: people.length,
      signedUp: people,
      startsAt: o.startsAt.toISOString(),
      endsAt: o.endsAt.toISOString(),
      when: labeler.shiftRange(o.startsAt, o.endsAt, zone, { cycleId }, { cycleId }),
      ...shiftOffsets(zone, o.startsAt, o.endsAt),
      startTime: formatInstant(o.startsAt, zone, "time"),
      endTime: formatInstant(o.endsAt, zone, "time"),
      iAmSignedUp,
      signupsOpen,
      started,
      ended: o.endsAt <= now,
      organiser: organiser
        ? { taskId: organiser.taskId, title: organiser.title, holders: organiser.holders.map((h) => h.name).join(", ") }
        : null,
      color: colors.get(series.id)!,
      actions: started ? null : (
        <ShiftActions
          occurrenceId={o.id}
          iAmSignedUp={iAmSignedUp}
          full={people.length >= capacity}
          signupsOpen={signupsOpen}
          scope={scope?.key ?? ""}
          rotaDay={pageDays[0]}
        />
      ),
    };
    rowsByDay.set(row.day, [...(rowsByDay.get(row.day) ?? []), row]);
  }

  const shiftsHref = `/shifts${scope ? `?scope=${encodeURIComponent(scope.key)}` : ""}`;
  const orderedScopes = orderScopes(scopes);

  return (
    <Page
      width="wide"
      header={
        <PageHeader
          title="Rota"
          description={scope?.kind === "event" && orderedScopes.length === 1 ? scope.label : undefined}
          back={{ href: shiftsHref, label: "Shifts" }}
          tabs={
            scope && orderedScopes.length > 1 ? (
              <Tabs tabs={orderedScopes} active={scope.key} hrefFor={(key) => `/shifts/rota?scope=${encodeURIComponent(key)}`} />
            ) : undefined
          }
        />
      }
    >
      <FlashBanner error={error} notice={notice} />
      {!signupsOpen && dayKeys.length > 0 && (
        <p className="mb-4 text-[length:var(--text-body)] text-[var(--text-muted)]">Sign-ups for this event aren&rsquo;t open yet.</p>
      )}
      {!scope || dayKeys.length === 0 ? (
        <div>
          <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">No shifts have dates yet.</p>
          <Link href={shiftsHref} className={`${BUTTON_SECONDARY} mt-3 inline-block`}>
            Go to Shifts
          </Link>
        </div>
      ) : (
        <ShiftRota
          key={scope.key}
          days={pageDays.map((day) => ({
            day,
            label: labeler.heading(day, { cycleId }),
            isToday: day === today,
            rows: rowsByDay.get(day) ?? [],
          }))}
          dayKeys={dayKeys}
          start={start}
          todayIndex={todayIndex}
          basePath={`/shifts/rota?scope=${encodeURIComponent(scope.key)}`}
          branches={branches}
          tags={[...new Set(roster.flatMap((s) => s.tags))].sort()}
        />
      )}
    </Page>
  );
}
