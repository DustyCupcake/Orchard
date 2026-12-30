import Page from "@/components/ui/Page";
import Link from "next/link";
import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { cycle as cycleTable } from "@/db/schema";
import { getViewerClock } from "@/lib/view-clock";
import { loginUrl } from "@/lib/login-destination";
import TimeZoneInput from "@/components/TimeZoneInput";
import { getViewingContext } from "@/lib/view-as";
import {
  canInitiateCycle,
  endBoundaryOf,
  getCycle,
  getEventTimeZone,
  resolveViewScopeFromSegment,
  startBoundaryOf,
} from "@/lib/cycles";
import { getCycleParticipationSummary } from "@/lib/participation";
import { getBudgetCycleForCycle } from "@/lib/budget";
import { getCommunity, isAdmin } from "@/lib/settings";
import { isModuleEnabled } from "@/lib/modules";
import { listForms } from "@/lib/forms";
import { laneRuleOf, listLanes, listOpenLanes } from "@/lib/recruitment/admission-lanes";
import { describeLaneConsequence } from "@/lib/recruitment/lane-rules";
import { listWaitlisted } from "@/lib/recruitment/admission";
import { Banner, BUTTON_PRIMARY, BUTTON_SECONDARY, CARD, CheckField, INPUT, Tag } from "@/components/ui/kit";
import CloseDialogWhenDone from "@/components/ui/CloseDialogWhenDone";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import EmptyState from "@/components/ui/EmptyState";
import FlashBanner from "@/components/ui/FlashBanner";
import { Field, Fieldset, FormActions } from "@/components/ui/Form";
import Modal from "@/components/ui/Modal";
import PageHeader from "@/components/ui/PageHeader";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { describeBoundaryWindow, formatDateRange, localInputFromInstant } from "@/lib/dates";
import { HIGHLIGHTABLE_MODULES } from "@/lib/nav";
import {
  admitWaitlistedAction,
  closeCycleAction,
  exportCycleAsTaskPackAction,
  updateCycleSettingsAction,
} from "../participation/actions";
import SelectField from "@/components/ui/SelectField";

export const dynamic = "force-dynamic";

function SectionHeading({ children }: { children: React.ReactNode }) {
  return <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">{children}</h2>;
}

// See the participation page's helper of the same name — the event's clock
// (the venue's), not the viewer's, and it feeds the event settings'
// datetime inputs.
function toDatetimeLocal(date: Date, timeZone: string) {
  return localInputFromInstant(date.toISOString(), timeZone);
}

export default async function EventSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ cycleScope: string }>;
  searchParams: Promise<{
    error?: string;
    notice?: string;
  }>;
}) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());
  const { cycleScope } = await params;
  const { error, notice } = await searchParams;

  const scope = await resolveViewScopeFromSegment(viewing, cycleScope);
  if (!scope || scope.kind === "aggregate") redirect(`/${cycleScope}/participation`);
  // A closed event has nothing left to configure, so it has no settings page:
  // nothing links here for one, and a stale link lands on the event page.
  if (scope.cycle.closedAt) redirect(`/${cycleScope}/participation`);
  const cycleId = scope.cycle.id;
  const cycleName = scope.cycle.name;

  // The settings, forms and waitlist are only read by someone who can
  // configure the event — the same split the participation page used to
  // make before these sections moved here. Resolve that first so ordinary
  // members don't pay for queries whose results they can never see.
  const [canConfigure, isAdminNow] = await Promise.all([canInitiateCycle(viewing), isAdmin(viewing)]);
  const [clock, summary, withPhases, communityRow, forms, waitlisted, eventClock] = await Promise.all([
    getViewerClock(),
    getCycleParticipationSummary(viewing, cycleId),
    canConfigure ? getCycle(viewing, cycleId) : Promise.resolve(null),
    getCommunity(viewing),
    canConfigure ? listForms(viewing) : Promise.resolve([]),
    canConfigure ? listWaitlisted(cycleId) : Promise.resolve([]),
    getEventTimeZone(viewing.communityId, cycleId),
  ]);

  const [allLanes, openLaneIds, ownLaneSet] = await Promise.all([
    listLanes(communityRow.id).then((lanes) => lanes.map(laneRuleOf)),
    listOpenLanes(communityRow.id, cycleId).then((lanes) => new Set(lanes.map((l) => l.id))),
    db
      .select({ own: cycleTable.ownAdmissionLanes })
      .from(cycleTable)
      .where(eq(cycleTable.id, cycleId))
      .then((rows) => rows[0].own),
  ]);

  // Admin-only, and only meaningful for a still-open cycle — see
  // closeCycle's own budget-owner warning (src/lib/cycles/lifecycle.ts).
  const budgetCycleRow =
    isAdminNow && isModuleEnabled(communityRow, "budget")
      ? await getBudgetCycleForCycle(viewing, cycleId)
      : null;
  const needsBudgetDoneWarning = Boolean(budgetCycleRow && !budgetCycleRow.settledAt);

  // The brief overview, as the page header: capacity, the count of
  // "coming", the remaining seats and the returning window — each says how
  // the event stands right now without opening anything.
  const overviewParts = [
    summary.capacity === null ? "Unlimited capacity" : `Capacity ${summary.capacity}`,
    `${summary.comingCount} coming`,
  ];
  if (summary.remainingCapacity !== null && summary.remainingCapacity !== 0) {
    overviewParts.push(`${summary.remainingCapacity} remaining`);
  }
  if (summary.returningWindowClosesAt) {
    overviewParts.push(
      `Returning-priority window ${summary.returningWindowOpen ? "open" : "closed"} — closes ${clock.deadline(summary.returningWindowClosesAt)}`,
    );
  }

  return (
    <Page width="content">
      <PageHeader
        title={cycleName}
        description={overviewParts.join(" · ")}
        back={{ href: "/manage-events", label: "Manage events" }}
      />
      <FlashBanner error={error} notice={notice} />

      {canConfigure && waitlisted.length > 0 && (
        <section className="mt-6">
          <h3 className="text-[length:var(--text-heading)] font-medium text-[var(--text)]">Waiting for a place</h3>
          <p className="mt-1 max-w-[640px] text-[length:var(--text-body)] text-[var(--text-muted)]">
            These people have been approved, but the event is full, so they aren&rsquo;t members yet. They&rsquo;re admitted,
            oldest first, as soon as room appears — someone no longer coming, an invite revoked, the capacity raised.{" "}
            You can also admit one now, over the capacity.
          </p>
          <ul className="mt-3 flex max-w-[640px] flex-col gap-2">
            {waitlisted.map((w) => (
              <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--border)] p-3">
                <span className="text-[length:var(--text-body)] text-[var(--text)]">
                  {w.name}
                  <span className="ml-2 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                    waiting since {w.waitlistedAt ? clock.date(w.waitlistedAt) : "—"}
                  </span>
                </span>
                <form action={admitWaitlistedAction}>
                  <input type="hidden" name="arrivalId" value={w.id} />
                  <input type="hidden" name="cycleScope" value={cycleScope} />
                  <button type="submit" className={BUTTON_SECONDARY}>
                    Admit now
                  </button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}
      {canConfigure && (
        <section className="mt-6">
          <form action={updateCycleSettingsAction} className="max-w-[560px]">
            <input type="hidden" name="cycleId" value={cycleId} />
            <input type="hidden" name="cycleScope" value={cycleScope} />
            <Fieldset legend="Dates and time zone">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="startDate" label="Start date" optional>
                  <input type="date" name="startDate" defaultValue={withPhases?.startDate ?? ""} className={INPUT} />
                </Field>
                <Field id="endDate" label="End date" optional>
                  <input type="date" name="endDate" defaultValue={withPhases?.endDate ?? ""} className={INPUT} />
                </Field>
              </div>
              <Field
                id="timeZone"
                label="Time zone"
                optional
                hint={`The clock this event's times are read in. Leave blank to use the community's${
                  communityRow.timeZone ? ` (${communityRow.timeZone})` : " default, UTC"
                }.`}
              >
                <TimeZoneInput defaultValue={withPhases?.timeZone} placeholder={communityRow.timeZone ?? "UTC"} />
              </Field>
            </Fieldset>

            <Fieldset
              legend="Joining"
              description="People can join from when the returning-priority window closes until the joining window does, while there is room."
            >
              <Field id="returningWindowClosesAt" label={`Returning-priority window closes (${eventClock})`} optional>
                <input
                  type="datetime-local"
                  name="returningWindowClosesAt"
                  defaultValue={
                    summary.returningWindowClosesAt ? toDatetimeLocal(new Date(summary.returningWindowClosesAt), eventClock) : ""
                  }
                  className={INPUT}
                />
              </Field>
              <Field
                id="joiningWindowClosesAt"
                label={`Joining window closes (${eventClock})`}
                optional
                hint="Leave blank to keep it open until the event closes."
              >
                <input
                  type="datetime-local"
                  name="joiningWindowClosesAt"
                  defaultValue={
                    withPhases?.joiningWindowClosesAt
                      ? toDatetimeLocal(new Date(withPhases.joiningWindowClosesAt), eventClock)
                      : ""
                  }
                  className={INPUT}
                />
              </Field>
              <Field id="recruitmentApplicationFormId" label="Application form">
                <SelectField
                  name="recruitmentApplicationFormId"
                  className={INPUT}
                  defaultValue={withPhases?.recruitmentApplicationFormId ?? ""}
                >
                  <option value="">The community&apos;s form</option>
                  {forms
                    .filter((f) => !f.archivedAt && f.audience === "public")
                    .map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.title}
                      </option>
                    ))}
                </SelectField>
              </Field>
              <div className="flex flex-col gap-2">
                <CheckField
                  label="Applications open"
                  name="applicationsOpen"
                  defaultChecked={withPhases?.applicationsOpen ?? true}
                />
                <CheckField label="Invites open" name="invitesOpen" defaultChecked={withPhases?.invitesOpen ?? true} />
                {/* §2.3/J3's third door, on the event. Deliberately not a
                    lane setting: a lane's `interviewRequired` says "an
                    arrival on this lane is interviewed", and this says "no
                    interviews happen in this event right now". They are
                    independent on purpose — an event can interview its
                    invitees with the applications door shut, and can stop
                    interviewing without touching anybody's admission rule. */}
                <CheckField
                  label="Interviews open"
                  name="interviewsOpen"
                  defaultChecked={withPhases?.interviewsOpen ?? true}
                />
              </div>
            </Fieldset>

            <Fieldset legend="Capacity">
              <Field id="capacity" label="Places" optional hint="Leave blank for no limit.">
                <input type="number" name="capacity" min={1} defaultValue={summary.capacity ?? ""} className={`${INPUT} w-32`} />
              </Field>
            </Fieldset>

            <FormActions>
              <SubmitButton className={BUTTON_PRIMARY}>Save settings</SubmitButton>
            </FormActions>
          </form>
        </section>
      )}

      {/* Which lanes this event opens (docs/plans/admission-flow.md §2a). Not part of
          the Admin-gated "Event settings" above, because it is not an
          administrative fact about the event: a member arriving by one of
          these lanes is being measured against it, so the lanes are stated to
          everyone and only the controls that change them are restricted. */}
      <section className="mt-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <SectionHeading>How people can join this event</SectionHeading>
          {canConfigure && (
            <Link href={`/${cycleScope}/settings/lanes`} className={BUTTON_SECONDARY}>
              Change lanes
            </Link>
          )}
        </div>
        <p className="mt-1 max-w-[640px] text-[length:var(--text-body)] text-[var(--text-muted)]">
          {ownLaneSet
            ? "This event has chosen its own lanes. Everything else about a lane is the community's, and its application form is this event's."
            : "This event opens the same lanes as the community does, and follows the community if it changes them."}
        </p>
        <ul className="mt-3 flex max-w-[640px] flex-col gap-2">
          {allLanes
            .filter((l) => l.id && openLaneIds.has(l.id))
            .map((lane) => (
              <li key={lane.id} className="rounded-[var(--radius-md)] border border-[var(--border)] p-3">
                <span className="text-[length:var(--text-body)] font-medium text-[var(--text)]">{lane.name}</span>
                <p className="mt-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">{describeLaneConsequence(lane)}</p>
              </li>
            ))}
          {openLaneIds.size === 0 && (
            <li className="text-[length:var(--text-body)] text-[var(--text-muted)]">No lane is open for this event.</li>
          )}
        </ul>
      </section>

      {canConfigure && withPhases && (
        <PhasesSection phases={withPhases.phases} cycleScope={cycleScope} />
      )}

      {canConfigure && (
        <section className="mt-6">
          <SectionHeading>Export as a Task Pack</SectionHeading>
          <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
            Save this event&rsquo;s full task set (or a hand-picked subset, from the board&rsquo;s own
            bulk selection) as a named, downloadable pack — see{" "}
            <Link href="/task-packs" className="text-[var(--accent-1)] hover:underline">
              Task Packs
            </Link>{" "}
            to manage what&rsquo;s saved, share one as a file, or import one into a new event.
          </p>
          <div className="mt-3">
            <Modal
              trigger="Export whole event"
              triggerClassName={BUTTON_SECONDARY}
              title="Export as a Task Pack"
              description="Saves a copy of every task in this event. The event itself doesn't change."
            >
              <form action={exportCycleAsTaskPackAction} className="flex flex-col gap-4">
                <CloseDialogWhenDone />
                <input type="hidden" name="cycleId" value={cycleId} />
                <input type="hidden" name="cycleScope" value={cycleScope} />
                <Field id="pack-name" label="Pack name">
                  <input type="text" name="name" required defaultValue={cycleName} className={INPUT} />
                </Field>
                <Field id="pack-description" label="Description" optional>
                  <textarea name="description" rows={2} className={INPUT} />
                </Field>
                <SubmitButton className={`${BUTTON_PRIMARY} w-fit`}>Export</SubmitButton>
              </form>
            </Modal>
          </div>
        </section>
      )}
      {isAdminNow && (
        <section id="close-event" className="mt-6 scroll-mt-6 border-t border-[var(--border)] pt-6">
          <SectionHeading>Close this event</SectionHeading>
          <p className="mb-3 mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
            Everything about a closed event becomes read-only.
          </p>
          <ConfirmDialog
            trigger="Close event"
            triggerClassName={BUTTON_SECONDARY}
            title={`Close ${cycleName}?`}
            confirmLabel={needsBudgetDoneWarning ? "Close event anyway" : "Close event"}
            action={closeCycleAction}
            fields={{ cycleId, cycleScope, ...(needsBudgetDoneWarning ? { overrideBudgetWarning: "on" } : {}) }}
          >
            {needsBudgetDoneWarning && (
              <Banner tone="warning">
                &ldquo;{budgetCycleRow!.title}&rdquo; hasn&rsquo;t been settled yet. Settling it closes its books and returns
                any surplus to the community&rsquo;s budget.
              </Banner>
            )}
            Everyone can still read it, but nobody can change anything in it. This can&rsquo;t be undone.
          </ConfirmDialog>
        </section>
      )}
    </Page>
  );
}

type CycleWithPhases = Awaited<ReturnType<typeof getCycle>>;
type PhaseRow = CycleWithPhases["phases"][number];

// See docs/plans/development-plan.md's Phase 39 — a phase spine an existing
// Cycle's own dates resolve against. Each phase reads as a sentence ("4 days
// before the event starts"); its dates and pinned module are changed on its
// own screen. A phase keeps the name and order it was given.
function PhasesSection({ phases, cycleScope }: { phases: PhaseRow[]; cycleScope: string }) {
  return (
    <section className="mt-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <SectionHeading>Phases</SectionHeading>
        <Link href={`/${cycleScope}/settings/phases/new`} className={BUTTON_SECONDARY}>
          Add a phase
        </Link>
      </div>
      <p className="mt-1 max-w-[640px] text-[length:var(--text-body)] text-[var(--text-muted)]">
        A phase&rsquo;s dates are either set outright or placed against the event&rsquo;s own start and end, so moving the
        event moves them along with it.
      </p>
      <div className="mt-3 flex max-w-[640px] flex-col gap-2">
        {phases.length === 0 && <EmptyState>No phases yet.</EmptyState>}
        {phases.map((p) => {
          const pinned = HIGHLIGHTABLE_MODULES.find((m) => m.key === p.highlightModuleKey);
          return (
            <div key={p.id} className={`flex items-start justify-between gap-3 ${CARD}`}>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-[length:var(--text-heading)] font-medium text-[var(--text)]">{p.name}</h3>
                  {pinned && <Tag tone="accent">{pinned.label} pinned</Tag>}
                </div>
                <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
                  {p.startDate || p.endDate
                    ? `${formatDateRange(p.startDate, p.endDate)} — ${describeBoundaryWindow(startBoundaryOf(p), endBoundaryOf(p))}`
                    : "No dates set"}
                </p>
                {p.flags.orderInvalid && (
                  <p className="mt-1 text-[length:var(--text-body)] text-[var(--danger)]">
                    This phase&rsquo;s end resolves before its own start.
                  </p>
                )}
              </div>
              <Link href={`/${cycleScope}/settings/phases/${p.id}`} className={BUTTON_SECONDARY}>
                Edit<span className="sr-only"> {p.name}</span>
              </Link>
            </div>
          );
        })}
      </div>
    </section>
  );
}
