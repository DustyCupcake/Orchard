import Link from "next/link";
import ShiftSlotVisual from "@/components/shifts/ShiftSlotVisual";
import { BUTTON_SECONDARY, Tag } from "@/components/ui/kit";
import type { TaskShifts as TaskShiftsRow } from "@/lib/shifts";

type Occurrence = TaskShiftsRow["occurrences"][number];

/** How many coming shifts a series lists before pointing at the Shifts page. */
const COMING_SHOWN = 10;

/** The shifts a task organises, and who is signed up for each. Signing up is on the Shifts page. */
export default function TaskShifts({
  shifts,
  addHref,
  canRun,
  when,
  now,
}: {
  shifts: TaskShiftsRow[];
  /** Null when the viewer can't add shifts here. */
  addHref: string | null;
  /** The viewer runs these shifts: a link to where they edit them. */
  canRun: boolean;
  when: (startsAt: Date, endsAt: Date) => string;
  now: Date;
}) {
  return (
    <section className="mt-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">Shifts</h2>
        {addHref && (
          <Link href={addHref} className={BUTTON_SECONDARY}>
            Add shifts
          </Link>
        )}
      </div>
      <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
        Whoever holds this task looks after these shifts.
      </p>
      <div className="mt-3 flex flex-col gap-4">
        {shifts.map(({ series, signupsOpen, occurrences }) => {
          const coming = occurrences.filter((o) => o.endsAt > now);
          const past = occurrences.filter((o) => o.endsAt <= now).reverse();
          const short = coming.filter((o) => o.startsAt > now && o.names.length < o.capacity).length;
          return (
            <div key={series.id} className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-3">
              <div className="flex flex-wrap items-center gap-2 text-[length:var(--text-body)]">
                <span className="font-medium text-[var(--text)]">{series.title}</span>
                {!series.confirmedAt ? (
                  <Tag tone="warning">Waiting for the shift manager</Tag>
                ) : (
                  !signupsOpen && <Tag tone="neutral">Sign-ups not open yet</Tag>
                )}
                {short > 0 && (
                  <span className="text-[var(--text-muted)]">
                    {short} of {coming.length} {short === 1 ? "needs" : "need"} people
                  </span>
                )}
              </div>
              {coming.length === 0 && (
                <p className="mt-1.5 text-[length:var(--text-body)] text-[var(--text-muted)]">
                  {past.length > 0 ? "No more shifts coming up." : "No dates yet, so nobody can sign up."}
                </p>
              )}
              <ul className="mt-1.5 flex flex-col gap-1.5">
                {coming.slice(0, COMING_SHOWN).map((o) => (
                  <ShiftLine key={o.id} shift={o} when={when(o.startsAt, o.endsAt)} />
                ))}
              </ul>
              {coming.length > COMING_SHOWN && (
                <p className="mt-1.5 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                  and {coming.length - COMING_SHOWN} more on the Shifts page
                </p>
              )}
              {past.length > 0 && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-[length:var(--text-meta)] font-medium text-[var(--text-muted)]">
                    {past.length === 1 ? "1 earlier shift" : `${past.length} earlier shifts`}
                  </summary>
                  <ul className="mt-1.5 flex flex-col gap-1.5">
                    {past.map((o) => (
                      <ShiftLine key={o.id} shift={o} when={when(o.startsAt, o.endsAt)} />
                    ))}
                  </ul>
                </details>
              )}
              <p className="mt-2 flex flex-wrap gap-4 text-[length:var(--text-body)]">
                {series.confirmedAt && coming.length > 0 && (
                  <Link href={`/shifts?scope=${series.cycleId ?? "standing"}`} className="text-[var(--accent-1)] hover:underline">
                    {signupsOpen ? "Sign up" : "See on Shifts"}
                  </Link>
                )}
                {canRun && (
                  <Link href={`/shifts?scope=${series.cycleId ?? "standing"}#series-${series.id}`} className="text-[var(--accent-1)] hover:underline">
                    Edit dates and details
                  </Link>
                )}
              </p>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ShiftLine({ shift, when }: { shift: Occurrence; when: string }) {
  return (
    <li className="text-[length:var(--text-body)] text-[var(--text)]">
      <span className="flex flex-wrap items-center gap-2">
        {when}
        <ShiftSlotVisual capacity={shift.capacity} signups={shift.names.length} />
        <span className="text-[var(--text-muted)]">
          {shift.names.length}/{shift.capacity}
        </span>
      </span>
      <span className="text-[var(--text-muted)]">{shift.names.length > 0 ? shift.names.join(", ") : "Nobody yet"}</span>
    </li>
  );
}
