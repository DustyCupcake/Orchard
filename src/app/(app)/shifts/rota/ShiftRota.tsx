"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Avatar } from "@/components/ui/Avatar";
import Modal from "@/components/ui/Modal";
import { BUTTON_SECONDARY } from "@/components/ui/kit";
import { useDaysPerPage } from "@/components/shifts/useDaysPerPage";
import { PALETTE, PALETTE_TEXT } from "@/lib/palette";
import { freePlaces, type RotaRow } from "@/lib/shifts/rota-days";
import { NO_FILTERS, shiftMatchesFilters, type ShiftViewFilters } from "@/lib/shifts/views";
import ShiftFilters from "../ShiftFilters";
import ShiftRowCard from "../ShiftRowCard";

/** Circles a card draws, taken and free together, before it leaves the rest to the numbers. */
const MAX_CIRCLES = 6;

// The second day shows from a tablet up and the third on a desktop: the same
// widths daysPerPageForWidth steps at, but in CSS, so the server's own HTML is
// already right and the page doesn't jump from one column to three.
const COLUMN_VISIBILITY = ["", "hidden sm:block", "hidden lg:block"];

export interface RotaDay {
  day: string;
  /** The day as the viewer reads it (the DayLabeler's heading). */
  label: string;
  isToday: boolean;
  rows: RotaRow[];
}

/**
 * The rota: day columns of cards, not to scale, each saying who is on
 * (docs/plans/shift-cards-and-avatars-plan.md §2). `dayKeys` is every day it
 * pages through and `start` where this page of it begins; `days` holds that
 * page's shifts.
 */
export default function ShiftRota({
  days,
  dayKeys,
  start,
  todayIndex,
  basePath,
  branches,
  tags,
}: {
  days: RotaDay[];
  dayKeys: string[];
  start: number;
  /** Where the rota opens by itself. */
  todayIndex: number;
  /** The rota's address up to and including its scope. */
  basePath: string;
  branches: { id: string; name: string }[];
  tags: string[];
}) {
  const [filters, setFilters] = useState<ShiftViewFilters>(NO_FILTERS);
  const daysPerPage = useDaysPerPage();
  const shown = useMemo(
    () => days.map((d) => ({ ...d, rows: d.rows.filter((r) => shiftMatchesFilters(r, filters)) })),
    [days, filters],
  );
  const hrefFor = (index: number) => `${basePath}&day=${dayKeys[index]}`;

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <PageLink href={start > 0 ? hrefFor(Math.max(0, start - daysPerPage)) : null}>Earlier</PageLink>
        <PageLink href={start + daysPerPage < dayKeys.length ? hrefFor(start + daysPerPage) : null}>Later</PageLink>
        {start !== todayIndex && (
          <Link href={basePath} className="px-2 text-[length:var(--text-body)] font-medium text-[var(--accent-1)] hover:underline">
            {days.length > 0 && dayKeys[todayIndex] ? "Back to now" : "Start"}
          </Link>
        )}
        <span className="flex-1" />
        <ShiftFilters
          tags={tags}
          branches={branches}
          filters={filters}
          setFilter={(patch) => setFilters((f) => ({ ...f, ...patch }))}
          dayFilters={false}
          availability={false}
        />
      </div>

      <div className="grid grid-cols-1 gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((d, i) => {
          const free = freePlaces(d.rows);
          return (
            <section key={d.day} aria-labelledby={`rota-${d.day}`} className={`min-w-0 ${COLUMN_VISIBILITY[i] ?? "hidden"}`}>
              <div className="border-b border-[var(--border-strong)] pb-2">
                <h2 id={`rota-${d.day}`} className="text-[length:var(--text-heading)] font-semibold text-[var(--text)]">
                  {d.label}
                </h2>
                {/* Its own line, kept even when empty, so the columns' cards start level. */}
                <p className="min-h-5 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                  {d.isToday && <span className="font-medium text-[var(--accent-1)]">Today</span>}
                  {d.isToday && free !== null && " · "}
                  {free !== null && (free === 0 ? "all covered" : `${free} ${free === 1 ? "place" : "places"} free`)}
                </p>
              </div>
              {d.rows.length === 0 ? (
                <p className="mt-3 text-[length:var(--text-body)] text-[var(--text-muted)]">
                  {days[i].rows.length > 0 ? "No shifts match your filters." : "No shifts."}
                </p>
              ) : (
                <ul className="mt-3 flex flex-col gap-3">
                  {d.rows.map((r) => (
                    <li key={r.id}>
                      <RotaCard row={r} />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

function PageLink({ href, children }: { href: string | null; children: string }) {
  if (!href) {
    return (
      <span aria-disabled="true" className={`${BUTTON_SECONDARY} pointer-events-none opacity-40`}>
        {children}
      </span>
    );
  }
  return (
    <Link href={href} className={BUTTON_SECONDARY}>
      {children}
    </Link>
  );
}

/** One shift. The whole card opens the shift, with its actions, as a calendar block does. */
function RotaCard({ row }: { row: RotaRow }) {
  const people = row.signedUp;
  const full = people.length >= row.capacity;
  const shown = people.length > MAX_CIRCLES ? people.slice(0, MAX_CIRCLES - 1) : people;
  const more = people.length - shown.length;
  const free = more > 0 ? 0 : Math.max(0, Math.min(row.capacity, MAX_CIRCLES) - people.length);

  return (
    <Modal
      title={row.title}
      description={row.when}
      triggerClassName={`block w-full cursor-pointer overflow-hidden rounded-[var(--radius-md)] border text-left hover:border-[var(--border-strong)] ${
        row.iAmSignedUp ? "border-[var(--accent-1)] ring-1 ring-[var(--accent-1)]" : "border-[var(--border)]"
      } bg-[var(--surface)] ${row.started ? "opacity-65" : ""}`}
      trigger={
        <>
          <span className="block px-3 py-2" style={{ background: PALETTE[row.color].background, color: PALETTE_TEXT }}>
            <span className="flex items-baseline justify-between gap-2 text-[length:var(--text-meta)]">
              <span>
                {row.startTime}&ndash;{row.endTime}
              </span>
              <span className="shrink-0">
                {people.length}/{row.capacity}
                {full && " full"}
              </span>
            </span>
            <span className="block break-words text-[length:var(--text-body)] font-semibold leading-snug">{row.title}</span>
          </span>
          <span className="block px-3 py-2.5">
            <span aria-hidden="true" className="flex flex-wrap items-center gap-0.5">
              {shown.map((p) => (
                <Avatar key={p.id} person={p} />
              ))}
              {more > 0 && (
                <span className="flex size-7 items-center justify-center rounded-full bg-[var(--neutral-200)] text-[length:var(--text-nano)] font-medium text-[var(--text)]">
                  +{more}
                </span>
              )}
              {Array.from({ length: free }, (_, i) => (
                <span key={i} className="size-7 rounded-full border border-dashed border-[var(--text-muted)]" />
              ))}
            </span>
            <span className="mt-1.5 block break-words text-[length:var(--text-meta)] text-[var(--text-muted)]">
              {people.length === 0 ? "Nobody yet" : people.map((p) => p.name).join(", ")}
            </span>
            {row.iAmSignedUp && (
              <span className="mt-1 block text-[length:var(--text-meta)] font-medium text-[var(--accent-1)]">You&rsquo;re on this one</span>
            )}
          </span>
        </>
      }
    >
      <ShiftRowCard row={row} variant="modal" />
    </Modal>
  );
}
