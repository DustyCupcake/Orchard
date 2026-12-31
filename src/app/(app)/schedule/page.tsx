import Page from "@/components/ui/Page";
import { and, eq, inArray } from "drizzle-orm";
import { redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { db } from "@/db";
import { member } from "@/db/schema";
import { getViewingContext } from "@/lib/view-as";
import { recordDutyLook } from "@/lib/attention";
import { getCommunity } from "@/lib/settings";
import { isModuleEnabled } from "@/lib/modules";
import {
  formatEventTime,
  getProposalInterest,
  listOpenEventProposalsForInterest,
  isEventSchedulingOwner,
  listEventProposalsForReview,
  listMyEventProposalPings,
  listMyEventProposals,
  listPublishedSchedule,
} from "@/lib/event-scheduling";
import type { EventSlot } from "@/lib/event-scheduling";
import { effectiveTimeZone } from "@/lib/dates";
import { getDayLabeler } from "@/lib/day-labeler";
import { resolveDefaultScopeSegment, resolveSingleCycleScope } from "@/lib/cycles";
import { switchToLinkedScopeAction } from "@/app/(app)/cycles/scope-actions";
import Link from "next/link";
import { BUTTON_PRIMARY, BUTTON_SECONDARY, CARD, Tag } from "@/components/ui/kit";
import FlashBanner from "@/components/ui/FlashBanner";
import PageHeader from "@/components/ui/PageHeader";
import EventReviewSection from "./EventReviewSection";
import { loadPaintGrid } from "./paint-grid";
import OwnerAvailabilityGrid from "./OwnerAvailabilityGrid";
import { InterestControls, InterestSummary } from "./InterestControls";
import { isProposalEditable, STATUS_LABEL, PROPOSAL_TONE } from "./status";

export const dynamic = "force-dynamic";

function SectionHeading({ children }: { children: React.ReactNode }) {
  return <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">{children}</h2>;
}

// See docs/spec.md's "Event scheduling" and docs/plans/development-plan.md's
// Phase 28.
export default async function SchedulePage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string;
    notice?: string;
    // One-based page of the owner overlay, a week at a time.
    week?: string;
    compose?: string;
  }>;
}) {
  const { real, viewing, viewAs } = await getViewingContext();
  if (!real || !viewing) {
    redirect(await loginUrl());
  }

  const { error, notice, week, compose } = await searchParams;
  // The proposal form was a ?compose=1 mode of this page.
  if (compose === "1") redirect("/schedule/new");

  const communityRow = await getCommunity(viewing);
  const moduleOn = isModuleEnabled(communityRow, "event_scheduling");

  // Which cycle's programme to show — the same off-URL resolution the
  // board/task detail page/Spatial planning already read (docs/
  // development-plan.md's Phase 68), replacing the old "no cycle
  // filter at all, every cycle's proposals mixed together" behavior.
  const scopeSegment = await resolveDefaultScopeSegment(viewing);
  const resolution = moduleOn ? await resolveSingleCycleScope(viewing, scopeSegment) : ({ kind: "none" } as const);

  if (moduleOn && resolution.kind === "ambiguous") {
    return (
      <Page width="content">
        <PageHeader title="Programme" description="Scoped to multiple active events — pick one to see its programme:" />
        <div className="mt-4 flex flex-wrap gap-2">
          {resolution.candidates.map((c) => (
            <form key={c.id} action={switchToLinkedScopeAction}>
              <input type="hidden" name="scope" value={c.id} />
              <input type="hidden" name="returnTo" value="/schedule" />
              <button type="submit" className={BUTTON_SECONDARY}>
                {c.name}
              </button>
            </form>
          ))}
        </div>
      </Page>
    );
  }
  const cycleId = resolution.kind === "resolved" ? resolution.cycle.id : null;

  const isOwner = moduleOn ? await isEventSchedulingOwner(viewing, cycleId) : false;
  if (isOwner) await recordDutyLook({ real, viewAs }, "programme_proposals", cycleId);

  // Every slot on this page reads in the scoped event's own wall-clock,
  // falling back to the Community's — see src/lib/dates/timezone.ts.
  // What a date *looks* like is still per-member: the viewer's own setting,
  // resolved through the Community default (getDayLabeler, below), so one
  // person reading "the event, on a Thursday" is a choice they made, not
  // one imposed on them.
  const scopedCycle = resolution.kind === "resolved" ? resolution.cycle : null;
  const timeZone = effectiveTimeZone(scopedCycle, communityRow);
  // A slot, and a grid column, is written in terms of the scoped event and
  // its phases (src/lib/dates/day-labeler.ts). The page is already this
  // event's, so the label leaves the event's name out: "Thu, 12:00–13:30",
  // or "Set-up · Tue, 10:00–12:00" for a slot in one of its phases.
  const labeler = await getDayLabeler();
  const dayItem = { cycleId };
  const timeLabel = (s: EventSlot) => formatEventTime(s, timeZone, labeler, dayItem, dayItem);

  const grid = moduleOn ? await loadPaintGrid(scopedCycle, communityRow) : null;

  const [myProposals, publishedSchedule, reviewProposals, othersProposals] = await Promise.all([
    moduleOn ? listMyEventProposals(viewing, cycleId) : Promise.resolve([]),
    moduleOn ? listPublishedSchedule(viewing, cycleId) : Promise.resolve([]),
    moduleOn && isOwner ? listEventProposalsForReview(viewing, cycleId) : Promise.resolve([]),
    moduleOn ? listOpenEventProposalsForInterest(viewing, cycleId) : Promise.resolve([]),
  ]);

  // Interest for everything shown on this page in one read. Whether a
  // proposal's names come back is decided inside the lib — the submitter
  // and the scheduling owner get them, everyone else only counts.
  const interestById = await getProposalInterest(viewing, [
    ...new Map([...myProposals, ...reviewProposals, ...othersProposals].map((p) => [p.id, p])).values(),
  ]);

  const myPingsByProposalId = new Map(
    await Promise.all(
      myProposals
        .filter((p) => p.status === "conflict")
        .map(async (p) => [p.id, await listMyEventProposalPings(viewing, p.id)] as const),
    ),
  );

  // Who made each proposal on show — the open ones from other members and
  // everything in the owner's review list.
  const memberIds = [...new Set([...othersProposals, ...reviewProposals].map((p) => p.submittedBy))];
  const memberNameById =
    memberIds.length > 0
      ? new Map(
          (
            await db
              .select()
              .from(member)
              .where(and(eq(member.communityId, viewing.communityId), inArray(member.id, memberIds)))
          ).map((m) => [m.id, m.name] as const),
        )
      : new Map<string, string>();

  // The scheduling owner's cross-proposal overlay: every proposal's painted
  // availability on one grid, plus whether any stretch of time can hold the
  // whole unplaced programme. This is the question painted availability makes
  // answerable, and it's what the pairwise conflict flag can't tell you.
  const showOwnerOverlay = isOwner && grid !== null;

  return (
    <Page width="content">
      <PageHeader
        title="Programme"
        actions={
          moduleOn ? (
            <Link href="/schedule/new" className={BUTTON_PRIMARY}>
              Propose a session
            </Link>
          ) : undefined
        }
      />

      {!moduleOn && (
        <p className="mt-4 text-[length:var(--text-body)] text-[var(--text-muted)]">
          Not turned on for this Community yet — a current Admins holder can enable it under
          Modules on the Settings screen.
        </p>
      )}

      {moduleOn && (
        <>
          <FlashBanner error={error} notice={notice} />

          <section className="mt-6">
            <SectionHeading>Published programme</SectionHeading>
            {publishedSchedule.filter((p) => p.status === "confirmed").length === 0 && (
              <p className="mt-2 text-[length:var(--text-body)] text-[var(--text-muted)]">Nothing published yet.</p>
            )}
            <div className="mt-3 flex flex-col gap-2">
              {publishedSchedule
                .filter((p) => p.status === "confirmed")
                .map((p) => {
                  const confirmedSlot = p.confirmedSlot as EventSlot | null;
                  return (
                    <div key={p.id} className={CARD}>
                      <p className="text-[length:var(--text-body)] font-medium text-[var(--text)]">
                        {p.title} <span className="font-normal text-[var(--text-muted)]">— hosted by {p.host}</span>
                      </p>
                      <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
                        {confirmedSlot && (
                          <span title={timeLabel(confirmedSlot).exact}>{timeLabel(confirmedSlot).visible}</span>
                        )}
                        {p.spaceNeeds && <> · {p.spaceNeeds}</>}
                      </p>
                      {p.description && <p className="mt-1 text-[length:var(--text-body)] text-[var(--text)]">{p.description}</p>}
                    </div>
                  );
                })}
            </div>
          </section>

          <section className="mt-8">
            <SectionHeading>Proposed by others</SectionHeading>
            <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
              Activities members have put forward that aren&rsquo;t scheduled yet. Say which ones
              you&rsquo;d come to — it tells whoever is planning the programme where the interest is, and
              doesn&rsquo;t decide anything.
            </p>
            {othersProposals.length === 0 && (
              <p className="mt-2 text-[length:var(--text-body)] text-[var(--text-muted)]">Nothing open right now.</p>
            )}
            <div className="mt-3 flex flex-col gap-2">
              {othersProposals.map((p) => {
                const interest = interestById.get(p.id);
                return (
                  <div key={p.id} className={CARD}>
                    <p className="text-[length:var(--text-body)] font-medium text-[var(--text)]">
                      {p.title} <span className="font-normal text-[var(--text-muted)]">— hosted by {p.host}</span>
                    </p>
                    <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
                      Proposed by {memberNameById.get(p.submittedBy) ?? "a member"}
                    </p>
                    {p.description && <p className="mt-1 text-[length:var(--text-body)] text-[var(--text)]">{p.description}</p>}
                    <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
                      {p.durationMinutes} min{p.spaceNeeds && <> · {p.spaceNeeds}</>}
                    </p>
                    {interest && <InterestSummary interest={interest} />}
                    {interest && <InterestControls proposalId={p.id} interest={interest} />}
                  </div>
                );
              })}
            </div>
          </section>

          <section className="mt-8">
            <SectionHeading>My proposals</SectionHeading>
            {myProposals.length === 0 && <p className="mt-2 text-[length:var(--text-body)] text-[var(--text-muted)]">None yet.</p>}
            <div className="mt-3 flex flex-col gap-3">
              {myProposals.map((p) => {
                const pings = myPingsByProposalId.get(p.id) ?? [];
                const confirmedSlot = p.confirmedSlot as EventSlot | null;
                return (
                  <div key={p.id} className={CARD}>
                    <Tag tone={PROPOSAL_TONE[p.status]}>{STATUS_LABEL[p.status] ?? p.status}</Tag>
                    <p className="mt-1.5 text-[length:var(--text-body)] font-medium text-[var(--text)]">
                      {p.title} <span className="font-normal text-[var(--text-muted)]">— hosted by {p.host}</span>
                    </p>
                    {p.description && <p className="mt-1 text-[length:var(--text-body)] text-[var(--text)]">{p.description}</p>}
                    <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
                      {p.durationMinutes} min{p.spaceNeeds && <> · {p.spaceNeeds}</>}
                    </p>
                    <p className="mt-1.5 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                      Could do it:
                    </p>
                    <ul className="flex flex-col gap-0.5 text-[length:var(--text-body)] text-[var(--text-muted)]">
                      {(p.preferredSlots as EventSlot[]).map((s, i) => (
                        <li key={i} title={timeLabel(s).exact}>{timeLabel(s).visible}</li>
                      ))}
                    </ul>
                    {confirmedSlot && (
                      <p className="mt-1.5 text-[length:var(--text-body)] text-[var(--text)]">
                        Confirmed: <span title={timeLabel(confirmedSlot).exact}>{timeLabel(confirmedSlot).visible}</span>
                      </p>
                    )}
                    {!p.publishedAt && p.status !== "declined" && interestById.get(p.id) && (
                      <InterestSummary interest={interestById.get(p.id)!} />
                    )}
                    {pings.length > 0 && (
                      <p className="mt-1.5 text-[length:var(--text-body)] text-[var(--warning)]">
                        The scheduling owner has flagged this conflict {pings.length} time(s) — propose a
                        different slot, or reach out to sort it out directly.
                      </p>
                    )}

                    {isProposalEditable(p) && (
                      <Link href={`/schedule/${p.id}/edit`} className={`${BUTTON_SECONDARY} mt-3 w-fit`}>
                        Edit
                      </Link>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {showOwnerOverlay && grid && (
            <section className="mt-8">
              <SectionHeading>Availability across the programme</SectionHeading>
              <div className="mt-3">
                <OwnerAvailabilityGrid
                  proposals={reviewProposals}
                  memberNameById={memberNameById}
                  rangeStart={grid.start}
                  rangeEnd={grid.end}
                  dayHeadings={grid.dayHeadings}
                  timeZone={timeZone}
                  timeLabel={timeLabel}
                  week={Math.max(0, (Number.parseInt(week ?? "1", 10) || 1) - 1)}
                />
              </div>
            </section>
          )}

          {isOwner && (
            <EventReviewSection
              proposals={reviewProposals}
              memberNameById={memberNameById}
              cycleId={cycleId}
              timeZone={timeZone}
              timeLabel={timeLabel}
              interestById={interestById}
            />
          )}
        </>
      )}
    </Page>
  );
}
