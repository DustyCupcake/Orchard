import Link from "next/link";
import { describeEstimate } from "@/lib/budget";
import type { LineView } from "@/lib/budget";
import ActionMenu from "@/components/ui/ActionMenu";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import EmptyState from "@/components/ui/EmptyState";
import FlashBanner from "@/components/ui/FlashBanner";
import { BUTTON_GHOST, BUTTON_PRIMARY, BUTTON_SECONDARY, CARD, Tag } from "@/components/ui/kit";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { formatAmount } from "../../format";
import { deleteLineAction, moveLineAction, setLineDoneAction } from "../../section-actions";
import { loadSection } from "./section-context";

export const dynamic = "force-dynamic";

// One section of an event's budget (docs/plans/budget-overhaul-plan.md B2-B5):
// its lines with their estimates, what was spent on each, and what each counts
// as. Everyone in the community can read it; its manager (the holder of its
// linked task) and the budget holder can change it, each change on its own
// screen (add a line, change a line, section settings) reached from here.

const META = "text-[length:var(--text-meta)] text-[var(--text-muted)]";

const NOTICES: [string, string][] = [
  ["sectionCreated", "Section added. Add its lines below."],
  ["sectionUpdated", "Section saved."],
  ["lineAdded", "Line added."],
  ["lineUpdated", "Line saved."],
  ["lineDeleted", "Line removed."],
  ["lineDone", "Marked done: the line now counts at what was spent on it."],
  ["lineReopened", "Back to an estimate."],
];

type SearchParams = Record<string, string | undefined>;

export default async function BudgetSectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ cycleScope: string; sectionId: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { cycleScope, sectionId } = await params;
  const query = await searchParams;
  const { budget, view, people, cycle, canManage, budgetHref, pageHref } = await loadSection(cycleScope, sectionId);

  // Anyone may record an expense against a section while the event is still
  // taking part, the same test the budget overview uses for its own "Add an
  // expense" (the budget isn't settled and the event isn't closed). It is
  // not limited to managers, so it doesn't depend on canManage.
  const canRecord = budget.status !== "confirmed" && !cycle.closedAt;
  const contingencyPercent = view.section.contingencyBp / 100;
  const peopleSource =
    people.source === "override"
      ? "the holder\u2019s figure"
      : people.source === "coming"
        ? "follows sign-ups"
        : "every member, nobody is coming yet";
  const managedBy =
    view.managers.length > 0 ? (
      <>
        Managed by {view.managers.join(", ")} through the {taskLink(view.section.taskId, view.taskTitle)} task
      </>
    ) : view.taskTitle ? (
      <>
        Managed through the {taskLink(view.section.taskId, view.taskTitle)} task, which nobody holds yet &mdash; the budget holder looks
        after it meanwhile
      </>
    ) : (
      "Managed by the budget holder"
    );
  const notice = NOTICES.find(([key]) => query[key]);

  const hidden = (
    <>
      <input type="hidden" name="cycleScope" value={cycleScope} />
      <input type="hidden" name="sectionId" value={sectionId} />
    </>
  );

  const actions = (
    <>
      {canRecord && (
        <Link href={`${budgetHref}/expenses/new?section=${sectionId}`} className={BUTTON_PRIMARY}>
          Add an expense here
        </Link>
      )}
      {canManage && (
        <Link href={`${pageHref}/lines/new`} className={BUTTON_SECONDARY}>
          Add a line
        </Link>
      )}
      {canManage && (
        <ActionMenu label="Section actions">
          <Link href={`${pageHref}/edit`}>Section settings</Link>
        </ActionMenu>
      )}
    </>
  );

  return (
    <Page
      width="wide"
      header={
        <PageHeader
          title={view.section.name}
          description={
            <>
              {view.section.description ? `${view.section.description}. ` : ""}
              {managedBy}.
            </>
          }
          back={{ href: budgetHref, label: budget.title }}
          actions={actions}
        />
      }
    >
      <FlashBanner error={query.error} notice={notice?.[0]}>
        {notice?.[1]}
      </FlashBanner>

      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label={view.figures.contingency > 0 ? "Planned, with contingency" : "Planned"} value={formatAmount(view.figures.planned)} />
        <Tile label="Spent" value={formatAmount(view.figures.spent)} />
        <Tile label="Lines known" value={`${view.figures.doneCount} of ${view.figures.lineCount}`}>
          <span
            role="progressbar"
            aria-label="Lines known"
            aria-valuemin={0}
            aria-valuemax={view.figures.lineCount}
            aria-valuenow={view.figures.doneCount}
            className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-[var(--surface-sunken)]"
          >
            <span
              className="block h-full rounded-full bg-[var(--success)]"
              style={{ width: `${view.figures.lineCount > 0 ? (view.figures.doneCount / view.figures.lineCount) * 100 : 0}%` }}
            />
          </span>
        </Tile>
        <Tile label="People counted" value={String(people.counted)}>
          <span className={`block ${META}`}>{peopleSource}</span>
        </Tile>
      </dl>

      <div className="mt-6">
        {view.lines.length === 0 ? (
          <EmptyState
            action={
              canManage && (
                <Link href={`${pageHref}/lines/new`} className={BUTTON_GHOST}>
                  Add the first line
                </Link>
              )
            }
          >
            No lines yet.
          </EmptyState>
        ) : (
          <div className="overflow-x-auto rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)]">
            <table className="w-full min-w-[640px] border-collapse text-left text-[length:var(--text-body)]">
              <thead>
                <tr className="bg-[var(--surface-sunken)] text-[length:var(--text-micro)] uppercase tracking-wide text-[var(--text-muted)]">
                  <th scope="col" className="px-3 py-2 font-semibold">
                    Line
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold">
                    Estimate
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold">
                    Spent
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold">
                    Counts as
                  </th>
                  <th scope="col" className="px-3 py-2 font-semibold">
                    Status
                  </th>
                </tr>
              </thead>
              <tbody>
                {view.lines.map((l, i) => (
                  <LineRow
                    key={l.line.id}
                    view={l}
                    people={people.counted}
                    canManage={canManage}
                    first={i === 0}
                    last={i === view.lines.length - 1}
                    hidden={hidden}
                    cycleScope={cycleScope}
                    sectionId={sectionId}
                    editHref={`${pageHref}/lines/${l.line.id}/edit`}
                  />
                ))}
                {(view.figures.contingency > 0 || contingencyPercent > 0) && (
                  <tr>
                    <td className="border-t border-[var(--border)] px-3 py-2">
                      Contingency {contingencyPercent}%<span className={`block ${META}`}>on lines not done yet</span>
                    </td>
                    <td className="border-t border-[var(--border)]" />
                    <td className="border-t border-[var(--border)]" />
                    <td className="border-t border-[var(--border)] px-3 py-2 text-right tabular-nums">{formatAmount(view.figures.contingency)}</td>
                    <td className="border-t border-[var(--border)] px-3 py-2">
                      {canManage && (
                        <Link href={`${pageHref}/edit`} className={`${BUTTON_GHOST} px-2`}>
                          Change %
                        </Link>
                      )}
                    </td>
                  </tr>
                )}
                <tr className="bg-[var(--surface-sunken)] font-semibold">
                  <td className="border-t border-[var(--border)] px-3 py-2">Section</td>
                  <td className="border-t border-[var(--border)]" />
                  <td className="border-t border-[var(--border)] px-3 py-2 text-right tabular-nums">{formatAmount(view.figures.spent)}</td>
                  <td className="border-t border-[var(--border)] px-3 py-2 text-right tabular-nums">{formatAmount(view.figures.planned)}</td>
                  <td className="border-t border-[var(--border)]" />
                </tr>
              </tbody>
            </table>
          </div>
        )}
        <p className={`mt-3 ${META}`}>
          A line counts at its estimate, or at what has been spent if that&rsquo;s more. Once it&rsquo;s done, it counts at what was
          spent and its contingency drops out.
        </p>
      </div>
    </Page>
  );
}

function taskLink(taskId: string | null, title: string | null) {
  if (!title) return null;
  return taskId ? (
    <Link href={`/tasks/${taskId}`} className="font-medium text-[var(--accent-1)] hover:underline">
      {title}
    </Link>
  ) : (
    title
  );
}

function Tile({ label, value, children }: { label: string; value: string; children?: React.ReactNode }) {
  return (
    <div className={CARD}>
      <dt className={META}>{label}</dt>
      <dd className="mt-0.5 text-[length:var(--text-title)] font-semibold tabular-nums text-[var(--text)]">{value}</dd>
      {children}
    </div>
  );
}

function LineRow({
  view,
  people,
  canManage,
  first,
  last,
  hidden,
  cycleScope,
  sectionId,
  editHref,
}: {
  view: LineView;
  people: number;
  canManage: boolean;
  first: boolean;
  last: boolean;
  hidden: React.ReactNode;
  cycleScope: string;
  sectionId: string;
  editHref: string;
}) {
  const { line, estimate, actual, countsAs, entryCount, pendingCount } = view;
  const done = line.doneAt !== null;
  const income = line.direction === "income";
  const rule = describeEstimate(line, people, formatAmount);
  const td = "border-t border-[var(--border)] px-3 py-2 align-top";
  const difference = actual - estimate;
  const removable = entryCount === 0 && pendingCount === 0;

  return (
    <tr>
      <th scope="row" className={`${td} font-normal`}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <span className="font-medium">{line.label}</span> {income && <Tag tone="accent">Income</Tag>}
            {line.gifted && <Tag tone="success">Gifted{line.giftedBy ? ` by ${line.giftedBy}` : ""}</Tag>}
            <span className={`block ${META}`}>
              {[
                line.note,
                entryCount > 0 ? `${entryCount} ${income ? "payment" : "expense"}${entryCount === 1 ? "" : "s"}` : null,
                pendingCount > 0 ? `${pendingCount} waiting to be confirmed` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </div>
          {canManage && (
            <div className="flex shrink-0 items-center gap-1">
              <ActionMenu label={`Actions for ${line.label}`}>
                <Link href={editHref}>Change</Link>
                {(["up", "down"] as const).map((direction) =>
                  (direction === "up" ? first : last) ? null : (
                    <form key={direction} action={moveLineAction}>
                      {hidden}
                      <input type="hidden" name="lineId" value={line.id} />
                      <input type="hidden" name="direction" value={direction} />
                      <button type="submit">{direction === "up" ? "Move up" : "Move down"}</button>
                    </form>
                  ),
                )}
              </ActionMenu>
              {/* Beside the menu, not in it: the menu unmounts its rows when it closes,
                  and a dialog inside it would go with them. */}
              {removable && (
                <ConfirmDialog
                  trigger={
                    <>
                      <span aria-hidden="true">Remove</span>
                      <span className="sr-only">Remove {line.label}</span>
                    </>
                  }
                  triggerClassName={`${BUTTON_GHOST} px-2 text-[var(--danger)]`}
                  title={`Remove \u201C${line.label}\u201D?`}
                  confirmLabel="Remove line"
                  action={deleteLineAction}
                  fields={{ cycleScope, sectionId, lineId: line.id }}
                >
                  It comes out of this section&rsquo;s plan. This can&rsquo;t be undone.
                </ConfirmDialog>
              )}
            </div>
          )}
        </div>
      </th>
      <td className={`${td} text-right tabular-nums`}>
        {line.gifted ? "–" : formatAmount(estimate)}
        {rule && !line.gifted && <span className={`block ${META}`}>{rule}</span>}
      </td>
      <td className={`${td} text-right tabular-nums`}>{actual !== 0 ? formatAmount(actual) : "–"}</td>
      <td className={`${td} text-right tabular-nums`}>{formatAmount(countsAs)}</td>
      <td className={`${td} whitespace-nowrap`}>
        {done ? <Tag tone="success">Done</Tag> : <Tag>{line.gifted ? "Gifted" : "Estimate"}</Tag>}
        {!income && !line.gifted && actual > 0 && difference !== 0 && (
          <span className={`block ${META} ${difference > 0 ? "text-[var(--warning)]" : ""}`}>
            {difference > 0 ? `${formatAmount(difference)} over` : `${formatAmount(-difference)} left`}
          </span>
        )}
        {canManage && (
          <form action={setLineDoneAction} className="mt-1">
            {hidden}
            <input type="hidden" name="lineId" value={line.id} />
            <input type="hidden" name="done" value={done ? "false" : "true"} />
            <button type="submit" className={`${BUTTON_GHOST} px-2`}>
              {done ? "Undo" : "Mark done"}
            </button>
          </form>
        )}
      </td>
    </tr>
  );
}
