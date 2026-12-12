import Link from "next/link";
import { notFound } from "next/navigation";
import { listOpenCycles } from "@/lib/cycles";
import { findStep, nextHrefAfter } from "@/lib/getting-started";
import { listOpenTasksForEvent, listTaskFitSuggestions, type TaskFitSuggestion } from "@/lib/onboarding";
import { BUTTON_PRIMARY, BUTTON_SECONDARY, CARD } from "@/components/ui/kit";
import WalkthroughFrame from "../../WalkthroughFrame";
import { loadWalkthrough, SAVED_MESSAGES } from "../../context";
import { claimWalkthroughTaskAction, saveWorkStyleAction } from "../../actions";
import { listOutstandingOnboardingAxes } from "@/lib/trait-axes";
import AxisScaleField from "@/components/AxisScaleField";

export const dynamic = "force-dynamic";

// S4: pick something to do (docs/plans/getting-started-plan.md §3, mock-up 2).
// The fitted suggestions first, then a few other open tasks of the event when
// there aren't enough of those, claimable in place through the board's own
// claim path. Shifts and the whole board are a link away.
export default async function TaskStepPage({
  params,
  searchParams,
}: {
  params: Promise<{ cycleId: string }>;
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const { cycleId } = await params;
  const { error, saved } = await searchParams;
  const { current, community, gs } = await loadWalkthrough();
  const event = (await listOpenCycles(current)).find((c) => c.id === cycleId);
  if (!event) notFound();
  const step = findStep(gs, "task", cycleId);

  const [fitted, axes] = await Promise.all([
    listTaskFitSuggestions(current, { cycleId, limit: 3 }),
    listOutstandingOnboardingAxes(current),
  ]);
  const others = await listOpenTasksForEvent(current, cycleId, {
    excludeTaskIds: fitted.map((t) => t.id),
    limit: Math.max(0, 5 - fitted.length),
  });
  const next = nextHrefAfter(gs, "task", cycleId);

  return (
    <WalkthroughFrame
      gs={gs}
      current={{ key: "task", cycleId }}
      communityName={community.name}
      title={`Pick something to do at ${event.name}`}
      intro={
        <p>
          Everything at {event.name} gets done by people choosing a task. One is plenty to start with — you can always take on
          more, or hand one back.
        </p>
      }
      saved={saved ? SAVED_MESSAGES[saved] ?? null : null}
      error={error ?? null}
    >
      {step?.done && (
        <p className="text-[length:var(--text-body)] text-[var(--text)]">
          You already have something for {event.name}. You can take on another below, or carry on.
        </p>
      )}

      {fitted.length > 0 && <TaskList title="Suggested for you" items={fitted} cycleId={cycleId} />}
      {others.length > 0 && <TaskList title={fitted.length > 0 ? "Also open" : "Open tasks"} items={others} cycleId={cycleId} />}
      {fitted.length === 0 && others.length === 0 && (
        <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
          Nothing is open for {event.name} right now. Shifts or the board may have something.
        </p>
      )}

      {axes.length > 0 && (
        <details className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)]">
          <summary className="flex min-h-11 cursor-pointer items-center px-4 text-[length:var(--text-body)] font-medium text-[var(--text)]">
            Better suggestions: how do you like to work? (optional)
          </summary>
          <div className="flex flex-col gap-3 px-4 pb-4">
            <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
              Only used to order what&rsquo;s suggested to you. Never shown to anyone else, never used to assign you anything.
            </p>
            {axes.map((axis) => (
              <form key={axis.id} action={saveWorkStyleAction} className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[var(--border)] p-3">
                <input type="hidden" name="cycleId" value={cycleId} />
                <input type="hidden" name="axisId" value={axis.id} />
                <AxisScaleField axis={axis} name="value" />
                <button type="submit" className={`${BUTTON_SECONDARY} w-fit`}>
                  Save
                </button>
              </form>
            ))}
          </div>
        </details>
      )}

      <p className="text-[length:var(--text-body)] text-[var(--text)]">
        Prefer a regular slot?{" "}
        <Link href="/shifts" className="text-[var(--accent-1)] hover:underline">
          Sign up for a shift
        </Link>{" "}
        — that counts too. Or{" "}
        <Link href="/board" className="text-[var(--accent-1)] hover:underline">
          browse everything on the board
        </Link>
        .
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <Link href={next} className={BUTTON_SECONDARY}>
          {step?.done ? "Continue" : "Do this later"}
        </Link>
      </div>
    </WalkthroughFrame>
  );
}

function TaskList({ title, items, cycleId }: { title: string; items: TaskFitSuggestion[]; cycleId: string }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">{title}</h2>
      <ul className="flex flex-col gap-2">
        {items.map((t, i) => (
          <li key={t.id} className={`${CARD} flex flex-wrap items-center justify-between gap-3`}>
            <span className="flex min-w-0 flex-col">
              <Link href={`/tasks/${t.id}`} className="text-[length:var(--text-body)] font-medium text-[var(--text)] hover:underline">
                {t.title}
              </Link>
              <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">{t.branchName}</span>
            </span>
            <form action={claimWalkthroughTaskAction}>
              <input type="hidden" name="cycleId" value={cycleId} />
              <input type="hidden" name="taskId" value={t.id} />
              <button type="submit" className={i === 0 && title !== "Also open" ? BUTTON_PRIMARY : BUTTON_SECONDARY} aria-label={`Claim ${t.title}`}>
                Claim
              </button>
            </form>
          </li>
        ))}
      </ul>
    </section>
  );
}
