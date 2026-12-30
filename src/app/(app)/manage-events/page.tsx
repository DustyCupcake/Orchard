import Link from "next/link";
import { redirect } from "next/navigation";
import { getViewingContext } from "@/lib/view-as";
import { canInitiateCycle, listCycles } from "@/lib/cycles";
import { listOpenEventParticipationCards } from "@/lib/participation";
import { loginUrl } from "@/lib/login-destination";
import EmptyState from "@/components/ui/EmptyState";
import FlashBanner from "@/components/ui/FlashBanner";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { BUTTON_GHOST, BUTTON_PRIMARY, BUTTON_SECONDARY, CARD, Tag } from "@/components/ui/kit";
import type { cycle as cycleTable, member as memberTable } from "@/db/schema";

export const dynamic = "force-dynamic";

type Member = typeof memberTable.$inferSelect;
type Cycle = typeof cycleTable.$inferSelect;

export default async function ManageEventsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());
  const { error, notice } = await searchParams;
  const [allCycles, canCreate] = await Promise.all([listCycles(viewing), canInitiateCycle(viewing)]);

  return (
    <Page
      width="content"
      header={
        <PageHeader
          title="Manage events"
          actions={
            <>
              <Link href="/manage-events/types" className={BUTTON_SECONDARY}>
                Event types
              </Link>
              {canCreate && (
                <Link href="/manage-events/new" className={BUTTON_PRIMARY}>
                  New event
                </Link>
              )}
            </>
          }
        />
      }
    >
      <FlashBanner error={error} notice={notice} />
      <EventIndex viewing={viewing} allCycles={allCycles} canCreate={canCreate} />
    </Page>
  );
}

async function EventIndex({
  viewing,
  allCycles,
  canCreate,
}: {
  viewing: Member;
  allCycles: Cycle[];
  canCreate: boolean;
}) {
  // The same call /community's event cards use, so the numbers here and
  // there cannot disagree. It only covers open events; closed ones need
  // nothing but a name and dates, which allCycles already has.
  const openCards = await listOpenEventParticipationCards(viewing);
  const closedCycles = allCycles
    .filter((c) => c.closedAt)
    .sort((a, b) => (b.closedAt!.getTime() - a.closedAt!.getTime()));

  if (allCycles.length === 0) {
    return (
      <EmptyState
        action={
          canCreate && (
            <Link href="/manage-events/new" className={BUTTON_GHOST}>
              Create the first event
            </Link>
          )
        }
      >
        The community&rsquo;s events will be listed here.
      </EmptyState>
    );
  }

  return (
    <section className="flex flex-col gap-2">
      {openCards.map((c) => (
        <div key={c.id} className={`${CARD} flex flex-wrap items-baseline justify-between gap-2`}>
          <Link
            href={`/${c.id}/participation`}
            className="block flex-1 transition-colors hover:text-[var(--accent-1)]"
          >
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-[length:var(--text-heading)] font-medium text-[var(--text)]">{c.name}</span>
              {c.myStatus !== "unknown" && (
                <Tag tone={c.myStatus === "coming" ? "success" : c.myStatus === "maybe" ? "warning" : undefined}>
                  {PARTICIPATION_LABEL[c.myStatus]}
                </Tag>
              )}
            </div>
            <p className="mt-0.5 text-[length:var(--text-meta)] text-[var(--text-muted)]">
              {dateRange(c.startDate, c.endDate)}
              {c.capacity !== null && (
                <>
                  {" · "}
                  {c.comingCount} coming
                  {c.remainingCapacity !== null && c.remainingCapacity > 0 && ` · ${c.remainingCapacity} place${c.remainingCapacity === 1 ? "" : "s"} left`}
                  {c.remainingCapacity !== null && c.remainingCapacity === 0 && " · full"}
                </>
              )}
              {c.capacity === null && c.comingCount > 0 && ` · ${c.comingCount} coming`}
            </p>
          </Link>
          <Link
            href={`/${c.id}/settings`}
            title="Open the event's settings"
            className="text-[length:var(--text-meta)] text-[var(--text-muted)] hover:underline"
          >
            Edit
          </Link>
        </div>
      ))}

      {/* Closed events collapse. A community with a long history would
          otherwise open this page onto a wall of dead cards, and the thing
          a reader wants first is what is happening *now* — the count is in
          the summary so the history's size is known before opening it. */}
      {closedCycles.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-[length:var(--text-body)] text-[var(--accent-1)] hover:underline">
            {closedCycles.length} past event{closedCycles.length === 1 ? "" : "s"}
          </summary>
          <div className="mt-2 flex flex-col gap-1.5">
            {closedCycles.map((c) => (
              // A closed event has nothing left to configure, so its row is
              // a plain record — no link to a settings page.
              <div
                key={c.id}
                className="flex flex-wrap items-baseline gap-x-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[length:var(--text-body)] opacity-75"
              >
                <span className="font-medium text-[var(--text)]">{c.name}</span>
                <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
                  {dateRange(c.startDate, c.endDate)}
                </span>
              </div>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}

function dateRange(start: string | null, end: string | null): string {
  if (start && end) return `${start} – ${end}`;
  if (start) return `from ${start}`;
  if (end) return `until ${end}`;
  return "No dates set yet";
}

const PARTICIPATION_LABEL = {
  coming: "You're coming",
  maybe: "Maybe",
  not_coming: "Not coming",
} as const;
