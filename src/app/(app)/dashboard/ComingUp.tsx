import Link from "next/link";
import type { member as memberTable } from "@/db/schema";
import { listComingUpTasks } from "@/lib/attention";
import { getDayLabeler } from "@/lib/day-labeler";

// Dates that are near on tasks this member holds (docs/plans/task-flagging-plan.md
// F10). Something to know, with nothing to answer and no part in the sidebar's
// count. Says nothing when nothing is near.
export default async function ComingUp({ viewing }: { viewing: typeof memberTable.$inferSelect }) {
  const tasks = await listComingUpTasks(viewing);
  if (tasks.length === 0) return null;
  const labeler = await getDayLabeler();
  return (
    <section className="mt-8">
      <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">Coming up</h2>
      <ul className="mt-2">
        {tasks.map(({ id, title, cycleId, phaseId, due }) => {
          const day = labeler.label(due.date, { cycleId, phaseId }).visible;
          return (
            <li
              key={id}
              className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] py-2.5 last:border-b-0"
            >
              <Link
                href={`/tasks/${id}`}
                className="text-[length:var(--text-body)] font-medium text-[var(--text)] hover:text-[var(--accent-1)]"
              >
                {title}
              </Link>
              <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
                {due.source === "deadline" ? `${due.label}: ${day}` : `${due.label} ends ${day}`}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
