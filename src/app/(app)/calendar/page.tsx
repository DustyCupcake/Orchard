import { membersOf } from "@/lib/members/current";
import Page from "@/components/ui/Page";
import { getViewerClock } from "@/lib/view-clock";
import Link from "next/link";
import { redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { CaretLeftIcon, CaretRightIcon } from "@phosphor-icons/react/dist/ssr";
import { db } from "@/db";
import { member } from "@/db/schema";
import { getViewingContext } from "@/lib/view-as";
import { BUTTON_GHOST, BUTTON_PRIMARY, BUTTON_SECONDARY, CARD, INPUT, Tag, TONE_CLASSES, type Tone, STATUS_TONE } from "@/components/ui/kit";
import CloseDialogWhenDone from "@/components/ui/CloseDialogWhenDone";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import FlashBanner from "@/components/ui/FlashBanner";
import { Field } from "@/components/ui/Form";
import Modal from "@/components/ui/Modal";
import PageHeader from "@/components/ui/PageHeader";
import TimeZoneNudge from "./TimeZoneNudge";
import CalendarLayers from "./CalendarLayers";
import { SubmitButton } from "@/components/ui/SubmitButton";
import Tabs from "@/components/ui/Tabs";
import SelectField from "@/components/ui/SelectField";
import {
  listCalendarEventInvites,
  listMyCalendarEventInvites,
  listMyCalendarEvents,
} from "@/lib/calendar-events";
import { listBranches } from "@/lib/settings";
import { getDayLabeler } from "@/lib/day-labeler";
import {
  buildMonthGrid,
  eventLayerKey,
  getCalendarView,
  monthParam,
  parseMonthParam,
  parseOverrides,
  serializeOverrides,
  shiftMonth,
  summarizeVisible,
  MONTH_LABEL,
  type CalendarEntry,
} from "@/lib/calendar";
import {
  acceptInviteAction,
  declineInviteAction,
  deleteCalendarEventAction,
  inviteBranchAction,
  inviteCommunityAction,
  inviteMemberAction,
} from "./actions";

export const dynamic = "force-dynamic";

const SHARE_LABEL: Record<string, string> = {
  personal: "Personal (just you)",
  branch: "Shared with a Branch",
  community: "Shared with the whole Community",
};

const KIND_LABEL: Record<CalendarEntry["kind"], string> = {
  phase_start: "Phase start",
  phase_end: "Phase end",
  milestone: "Milestone",
  calendar_event: "Calendar entry",
  input_round_cutoff: "Input round",
  assembly_agenda_ends: "Assembly agenda",
  assembly_notice_ends: "Assembly notice",
  assembly_voting_ends: "Assembly voting",
  poll_confirmed: "Scheduling poll",
  event_confirmed: "Programme",
  birthday: "Birthday",
  shift_occurrence: "Shift",
  budget_deadline: "Budget",
};

// Collapsed onto the shared 6-tone Tag palette (see kit.tsx) rather
// than a bespoke color per kind — enough kinds share a tone that this
// still reads as "settled/confirmed" vs. "deadline" vs. "personal" at
// a glance, and KIND_LABEL/the entry's own link carry the specifics.
const KIND_TONE: Record<CalendarEntry["kind"], Tone> = {
  phase_start: STATUS_TONE.settled,
  phase_end: STATUS_TONE.settled,
  poll_confirmed: STATUS_TONE.settled,
  milestone: STATUS_TONE.active,
  event_confirmed: STATUS_TONE.active,
  calendar_event: STATUS_TONE.personal,
  birthday: STATUS_TONE.personal,
  input_round_cutoff: STATUS_TONE.waiting,
  budget_deadline: STATUS_TONE.waiting,
  assembly_agenda_ends: STATUS_TONE.closed,
  assembly_notice_ends: STATUS_TONE.closed,
  assembly_voting_ends: STATUS_TONE.closed,
  shift_occurrence: STATUS_TONE.closed,
};

const WEEKDAY_LABEL = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function SectionHeading({ children }: { children: React.ReactNode }) {
  return <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">{children}</h2>;
}

// The page used to stack Month grid / Upcoming / Invites / Your calendar entries /
// On your calendar all at once — split into tabs (same zero-JS `?tab=`
// pattern as settings/page.tsx and tasks/[id]/page.tsx) so it reads as
// one view at a time. Creating and editing an entry are /calendar/new and
// /calendar/[id]/edit.
const CAL_TABS = [
  { key: "month", label: "Month" },
  { key: "upcoming", label: "Upcoming" },
  { key: "your-events", label: "Your calendar entries" },
] as const;
type CalTabKey = (typeof CAL_TABS)[number]["key"];
const CAL_TAB_KEYS = CAL_TABS.map((t) => t.key) as readonly string[];

// The Calendar view's payoff — one Community-wide read layer over every
// dated thing that already exists across the app, plus (folded in from
// Phase 42, per that phase's own "expected to move into /calendar" note)
// Freestanding events' own create/manage/invite/accept/decline UI. See
// docs/plans/development-plan.md's Phase 44 — a read layer only; every source
// below is queried as-is via src/lib/calendar/view.ts, no mutation logic
// added here beyond CalendarEvent's own pre-existing actions.
export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string;
    notice?: string;
    month?: string;
    tab?: string;
    compose?: string;
    // Layer choices on top of the view scope's defaults (src/lib/calendar/layers.ts).
    on?: string | string[];
    off?: string | string[];
  }>;
}) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) {
    redirect(await loginUrl());
  }

  const clock = await getViewerClock();

  const { error, notice, month, tab: tabRaw, compose, on, off } = await searchParams;
  const activeTab: CalTabKey = CAL_TAB_KEYS.includes(tabRaw ?? "") ? (tabRaw as CalTabKey) : "month";
  // The create form was a ?compose=1 mode of this page.
  if (compose === "1") redirect("/calendar/new");

  const [view, myEvents, myInvites, branches, communityMembers] = await Promise.all([
    getCalendarView(viewing, { overrides: parseOverrides({ on, off }) }),
    listMyCalendarEvents(viewing),
    listMyCalendarEventInvites(viewing),
    listBranches(viewing),
    db.select().from(member).where(membersOf(viewing.communityId)),
  ]);

  // Every link on this page keeps the layer choices (and the month), so moving
  // between tabs or months doesn't quietly reset what the member chose to see.
  const layerQuery = serializeOverrides(view.layers.overrides);
  const calendarHref = (params: { tab?: string; month?: string }) => {
    const parts = [
      params.tab && `tab=${params.tab}`,
      (params.month ?? month) && `month=${params.month ?? month}`,
      layerQuery.on && `on=${layerQuery.on}`,
      layerQuery.off && `off=${layerQuery.off}`,
    ].filter(Boolean);
    return parts.length > 0 ? `/calendar?${parts.join("&")}` : "/calendar";
  };
  const tabHref = (key: CalTabKey) => calendarHref({ tab: key });
  // The create and edit screens come back to this view.
  const viewQuery = (key: CalTabKey) => tabHref(key).split("?")[1];
  const fromSuffix = `?from=${encodeURIComponent(viewQuery("your-events"))}`;
  const newEntryHref = `/calendar/new?from=${encodeURIComponent(viewQuery(activeTab))}`;

  // With more than one event showing, an entry says which event it is from.
  const eventNameOf = (e: CalendarEntry) =>
    "eventId" in e.layer ? view.layers.tree.nodes[eventLayerKey(e.layer.eventId)]?.label ?? null : null;
  const showEventNames = summarizeVisible(view.layers.tree, view.layers.visible).events.length > 1;
  const entryTitle = (e: CalendarEntry) =>
    [e.label, e.note, showEventNames ? eventNameOf(e) : null].filter(Boolean).join(" — ");

  // The grid and month default take a Date and read its UTC fields, so
  // "today" in the viewer's zone is passed in as that day's UTC midnight
  // rather than the real instant, which would read as a different day
  // for anyone whose zone is not UTC.
  const todayInZone = new Date(`${view.today}T00:00:00Z`);
  const { year, month: monthNum } = parseMonthParam(month, todayInZone);
  const weeks = buildMonthGrid(year, monthNum, todayInZone);
  const prev = shiftMonth(year, monthNum, -1);
  const next = shiftMonth(year, monthNum, 1);

  const entriesByDate = new Map<string, CalendarEntry[]>();
  for (const e of view.entries) {
    const list = entriesByDate.get(e.date) ?? [];
    list.push(e);
    entriesByDate.set(e.date, list);
  }

  const upcoming = view.entries.filter((e) => e.date >= view.today).slice(0, 20);

  // Each entry's day is written in terms of the event and phase it belongs to
  // (src/lib/dates/day-labeler.ts). The page header already names the current
  // event, so entries of that event leave its name out; other events' entries
  // name theirs.
  const labeler = await getDayLabeler();
  // A day is written in terms of its event; entries of the one event in view leave
  // its name out, and with several (or none) in view each names its own.
  const inView = { cycleId: view.inView.length === 1 ? view.inView[0].id : undefined };
  const calendarEntryDateLabel = (entry: CalendarEntry) => labeler.label(entry.date, entry.scope, inView);
  const eventDateLabel = (event: { date: string | null; cycleId: string | null }) =>
    labeler.label(event.date, { cycleId: event.cycleId }, inView);

  const myOwnEvents = myEvents.filter((e) => e.memberId === viewing.id);
  const acceptedEvents = myEvents.filter((e) => e.memberId !== viewing.id);
  const inviteListsByEventId = new Map(
    await Promise.all(
      myOwnEvents.map(async (e) => [e.id, await listCalendarEventInvites(viewing, e.id)] as const),
    ),
  );

  return (
    <Page width="wide">
      {real.id === viewing.id ? <TimeZoneNudge currentZone={view.timeZone} /> : null}
      <PageHeader
        title="Calendar"
        description={
          <>
            {view.inView.length > 0 ? `In view: ${view.inView.map((c) => c.name).join(", ")}. ` : ""}
            Phase boundaries, your task milestones, your calendar entries, and every other module
            deadline in one place — a read layer only, nothing here changes what any of those pages do.
          </>
        }
        actions={
          <>
            <Link href="/scheduling-polls" className={BUTTON_SECONDARY}>
              Scheduling polls
            </Link>
            <Link href={newEntryHref} className={BUTTON_PRIMARY}>
              New calendar entry
            </Link>
          </>
        }
        tabs={<Tabs tabs={CAL_TABS} active={activeTab} hrefFor={tabHref} />}
      />

      <FlashBanner error={error} notice={notice} />

      {activeTab !== "your-events" && (
        <CalendarLayers
          nodes={view.layers.tree.nodes}
          order={view.layers.tree.order}
          overrides={{ on: [...view.layers.overrides.on], off: [...view.layers.overrides.off] }}
        />
      )}

      {activeTab === "month" && (
      <section className="mt-4">
        <div className="flex items-center justify-between">
          <Link
            href={calendarHref({ month: monthParam(prev.year, prev.month) })}
            className="flex items-center gap-1 text-[length:var(--text-body)] text-[var(--text-muted)] hover:text-[var(--text)]"
          >
            <CaretLeftIcon size={14} /> {MONTH_LABEL[(prev.month - 1 + 12) % 12]}
          </Link>
          <h2 className="text-[length:var(--text-heading)] font-semibold text-[var(--text)]">
            {MONTH_LABEL[monthNum - 1]} {year}
          </h2>
          <Link
            href={calendarHref({ month: monthParam(next.year, next.month) })}
            className="flex items-center gap-1 text-[length:var(--text-body)] text-[var(--text-muted)] hover:text-[var(--text)]"
          >
            {MONTH_LABEL[(next.month - 1 + 12) % 12]} <CaretRightIcon size={14} />
          </Link>
        </div>

        <div className="overflow-x-auto">
        <table className="mt-3 w-full table-fixed border-collapse text-[length:var(--text-meta)]">
          <thead>
            <tr>
              {WEEKDAY_LABEL.map((w) => (
                <th
                  key={w}
                  className="border border-[var(--border)] bg-[var(--surface-sunken)] p-1 text-[length:var(--text-micro)] font-semibold uppercase tracking-wide text-[var(--text-muted)]"
                >
                  {w}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week[0].date}>
                {week.map((day) => {
                  const dayEntries = entriesByDate.get(day.date) ?? [];
                  return (
                    <td
                      key={day.date}
                      className={`h-24 border border-[var(--border)] p-1 align-top ${day.inMonth ? "bg-[var(--surface)]" : "bg-[var(--surface-sunken)] text-[var(--text-muted)]"} ${day.isToday ? "ring-2 ring-inset ring-[var(--accent-1)]" : ""}`}
                    >
                      <div className="text-[length:var(--text-micro)] text-[var(--text-muted)]">{Number(day.date.slice(8, 10))}</div>
                      <div className="mt-0.5 flex flex-col gap-0.5">
                        {dayEntries.slice(0, 3).map((e, i) => (
                          <a
                            key={i}
                            href={e.href}
                            className={`truncate rounded-[var(--radius-sm)] px-1 py-0.5 text-[length:var(--text-nano)] leading-tight ${TONE_CLASSES[KIND_TONE[e.kind]]}`}
                            title={entryTitle(e)}
                          >
                            {e.label}
                          </a>
                        ))}
                        {dayEntries.length > 3 && (
                          <span className="text-[length:var(--text-nano)] text-[var(--text-muted)]">+{dayEntries.length - 3} more</span>
                        )}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </section>
      )}

      {activeTab === "upcoming" && (
      <section className="mt-4">
        <SectionHeading>Upcoming</SectionHeading>
        {upcoming.length === 0 && <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">Nothing dated ahead right now.</p>}
        <ul className="mt-2">
          {upcoming.map((e, i) => (
            <li
              key={i}
              className="flex items-center gap-3 border-b border-[var(--border)] py-2 text-[length:var(--text-body)] last:border-b-0"
            >
              <span className="w-24 shrink-0 text-[var(--text-muted)]" title={calendarEntryDateLabel(e).exact}>
                <time dateTime={e.date} aria-label={calendarEntryDateLabel(e).exact}>{calendarEntryDateLabel(e).visible}</time>
              </span>
              <span className="shrink-0"><Tag tone={KIND_TONE[e.kind]}>{KIND_LABEL[e.kind]}</Tag></span>
              <a href={e.href} className="min-w-0 truncate text-[var(--text)] hover:text-[var(--accent-1)]">
                {e.label}
              </a>
              {e.note && <span className="shrink-0 text-[length:var(--text-meta)] text-[var(--text-muted)]">{e.note}</span>}
              {showEventNames && eventNameOf(e) && (
                <span className="ml-auto shrink-0"><Tag tone="neutral">{eventNameOf(e)}</Tag></span>
              )}
            </li>
          ))}
        </ul>
      </section>
      )}

      {activeTab === "your-events" && (
      <>
      {myInvites.length > 0 && (
        <section className="mt-4">
          <SectionHeading>Invites waiting on you</SectionHeading>
          {myInvites.map((i) => (
            <div key={i.eventId} className={`mt-3 ${CARD}`}>
              <p className="text-[length:var(--text-body)] font-medium text-[var(--text)]">{i.eventTitle}</p>
              <p className="mt-0.5 text-[length:var(--text-body)] text-[var(--text-muted)]">
                Invited by {i.invitedByName}, {clock.date(i.invitedAt)}
              </p>
              <div className="mt-3 flex gap-2">
                <form action={acceptInviteAction}>
                  <input type="hidden" name="eventId" value={i.eventId} />
                  <button type="submit" className={BUTTON_PRIMARY}>
                    Accept
                  </button>
                </form>
                <form action={declineInviteAction}>
                  <input type="hidden" name="eventId" value={i.eventId} />
                  <button type="submit" className={BUTTON_SECONDARY}>
                    Decline
                  </button>
                </form>
              </div>
            </div>
          ))}
        </section>
      )}

      <section className="mt-8">
        <SectionHeading>Your calendar entries</SectionHeading>
        {myOwnEvents.length === 0 && <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">None yet.</p>}
        {myOwnEvents.map((e) => {
          const eventInvites = inviteListsByEventId.get(e.id) ?? [];
          return (
            <div key={e.id} className={`mt-3 ${CARD}`}>
              <div className="flex items-baseline gap-2">
                <p className="text-[length:var(--text-body)] font-medium text-[var(--text)]">{e.title}</p>
                <Tag>{SHARE_LABEL[e.shareTarget]}</Tag>
              </div>
              <p className="mt-0.5 text-[length:var(--text-body)] text-[var(--text-muted)]" title={eventDateLabel(e).exact}>
                <time dateTime={e.date ?? undefined} aria-label={eventDateLabel(e).exact}>{eventDateLabel(e).visible}</time>
              </p>
              {e.description && <p className="mt-2 text-[length:var(--text-body)] text-[var(--text)]">{e.description}</p>}

              {eventInvites.length > 0 && (
                <p className="mt-2 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                  Invited: {eventInvites.map((i) => `${i.memberName} (${i.invite.status})`).join(", ")}
                </p>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Link href={`/calendar/${e.id}/edit${fromSuffix}`} className={BUTTON_SECONDARY}>
                  Edit
                </Link>
                <Modal
                  trigger="Invite people"
                  triggerClassName={BUTTON_SECONDARY}
                  title={`Invite people to ${e.title}`}
                  description="They can accept or decline, and it goes on their calendar once they accept."
                >
                  <form action={inviteMemberAction} className="flex flex-col gap-2">
                    <CloseDialogWhenDone />
                    <input type="hidden" name="eventId" value={e.id} />
                    <Field id={`invite-member-${e.id}`} label="One person">
                      <SelectField name="memberId" required className={INPUT}>
                        <option value="">Pick a member</option>
                        {communityMembers
                          .filter((m) => m.id !== viewing.id)
                          .map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name}
                            </option>
                          ))}
                      </SelectField>
                    </Field>
                    <SubmitButton className={`${BUTTON_SECONDARY} w-fit`}>Invite them</SubmitButton>
                  </form>
                  <form action={inviteBranchAction} className="flex flex-col gap-2 border-t border-[var(--border)] pt-4">
                    <CloseDialogWhenDone />
                    <input type="hidden" name="eventId" value={e.id} />
                    <Field id={`invite-branch-${e.id}`} label="Everyone in a branch" hint="Whoever holds a task in it now.">
                      <SelectField name="branchId" required className={INPUT}>
                        <option value="">Pick a branch</option>
                        {branches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      </SelectField>
                    </Field>
                    <SubmitButton className={`${BUTTON_SECONDARY} w-fit`}>Invite the branch</SubmitButton>
                  </form>
                  <form action={inviteCommunityAction} className="border-t border-[var(--border)] pt-4">
                    <CloseDialogWhenDone />
                    <input type="hidden" name="eventId" value={e.id} />
                    <SubmitButton className={`${BUTTON_SECONDARY} w-fit`}>Invite the whole community</SubmitButton>
                  </form>
                </Modal>
                <ConfirmDialog
                  trigger="Delete"
                  triggerClassName={BUTTON_GHOST}
                  title={`Delete ${e.title}?`}
                  confirmLabel="Delete entry"
                  action={deleteCalendarEventAction}
                  fields={{ eventId: e.id }}
                >
                  It comes off the calendar of everyone invited to it. This can&rsquo;t be undone.
                </ConfirmDialog>
              </div>
            </div>
          );
        })}
      </section>

      {acceptedEvents.length > 0 && (
        <section className="mt-8">
          <SectionHeading>On your calendar</SectionHeading>
          <ul className="mt-2">
            {acceptedEvents.map((e) => (
              <li key={e.id} className="border-b border-[var(--border)] py-2 text-[length:var(--text-body)] last:border-b-0">
                <span className="font-medium text-[var(--text)]">{e.title}</span>{" "}
                <span className="text-[var(--text-muted)]" title={eventDateLabel(e).exact}>
                  — <time dateTime={e.date ?? undefined} aria-label={eventDateLabel(e).exact}>{eventDateLabel(e).visible}</time>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      </>
      )}
    </Page>
  );
}
