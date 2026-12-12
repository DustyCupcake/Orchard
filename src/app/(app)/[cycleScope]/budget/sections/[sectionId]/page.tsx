import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getViewingContext } from "@/lib/view-as";
import { loginUrl } from "@/lib/login-destination";
import { getCommunity, listBranches } from "@/lib/settings";
import { isModuleEnabled } from "@/lib/modules";
import { describeEstimate, getBudgetCycle, getBudgetSection, listLinkableTasks } from "@/lib/budget";
import type { LineView } from "@/lib/budget";
import { resolveSingleCycleScope } from "@/lib/cycles";
import { NotFoundError } from "@/lib/errors";
import { Banner, BUTTON_DESTRUCTIVE, BUTTON_GHOST, BUTTON_PRIMARY, BUTTON_SECONDARY, CARD, INPUT, LABEL, Tag } from "@/components/ui/kit";
import PageHeader from "@/components/ui/PageHeader";
import SelectField from "@/components/ui/SelectField";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { formatAmount } from "../../format";
import { budgetPath } from "../../paths";
import {
  createLineAction,
  deleteLineAction,
  deleteSectionAction,
  moveLineAction,
  setLineDoneAction,
  updateLineAction,
  updateSectionAction,
} from "../../section-actions";
import LineFields from "./LineFields";

export const dynamic = "force-dynamic";

// One section of an event's budget (docs/plans/budget-overhaul-plan.md B2-B5):
// its lines with their estimates, what was spent on each, and what each counts
// as. Everyone in the community can read it; its manager (the holder of its
// linked task) and the budget holder can change it.

const META = "text-[length:var(--text-meta)] text-[var(--text-muted)]";
const BODY = "text-[length:var(--text-body)] text-[var(--text)]";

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
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());

  const backHref = budgetPath(cycleScope);
  if (!isModuleEnabled(await getCommunity(viewing), "budget")) redirect(backHref);
  const resolution = await resolveSingleCycleScope(viewing, cycleScope);
  if (resolution.kind !== "resolved") redirect(backHref);

  let data;
  try {
    data = await getBudgetSection(viewing, sectionId);
  } catch (err) {
    if (err instanceof NotFoundError) notFound();
    throw err;
  }
  const { view, people, isHolder } = data;
  const budget = await getBudgetCycle(viewing, view.section.budgetCycleId);
  // A section belongs to one event; a link with another event's scope is wrong, not a different view.
  if (budget.cycleId !== resolution.cycle.id) notFound();

  const open = budget.status === "proposals_open";
  const canManage = view.canManage && open;
  const canHold = isHolder && open;
  const [branches, tasks] = canHold
    ? await Promise.all([listBranches(viewing), listLinkableTasks(viewing, budget.id)])
    : [[], []];
  const pageHref = `${backHref}/sections/${sectionId}`;
  const editing = canManage && query.edit ? view.lines.find((l) => l.line.id === query.edit) : undefined;
  const contingencyPercent = view.section.contingencyBp / 100;
  const managedBy =
    view.managers.length > 0
      ? `Managed by ${view.managers.join(", ")} through the ${view.taskTitle} task`
      : view.taskTitle
        ? `Managed through the ${view.taskTitle} task, which nobody holds yet — the budget holder looks after it meanwhile`
        : "Managed by the budget holder";
  const peopleLine =
    people.source === "override"
      ? `${people.counted}, the holder's figure`
      : people.source === "coming"
        ? `${people.counted}, follows sign-ups`
        : `${people.counted}, every member (nobody is coming yet)`;

  const hidden = (
    <>
      <input type="hidden" name="cycleScope" value={cycleScope} />
      <input type="hidden" name="sectionId" value={sectionId} />
    </>
  );

  return (
    <main className="mx-auto max-w-[860px] px-6 py-10 md:px-12 md:py-14">
      <PageHeader
        title={view.section.name}
        description={`${view.section.description ? `${view.section.description}. ` : ""}${managedBy}.`}
        actions={
          <Link href={backHref} className={BUTTON_GHOST}>
            Back to {budget.title}
          </Link>
        }
      />

      {query.error && (
        <div className="mt-4">
          <Banner tone="danger">{query.error}</Banner>
        </div>
      )}
      {NOTICES.map(
        ([key, text]) =>
          query[key] && (
            <div key={key} className="mt-4">
              <Banner tone="success">{text}</Banner>
            </div>
          ),
      )}

      <dl className={`mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4 ${CARD}`}>
        <Stat label={view.figures.contingency > 0 ? "Planned, with contingency" : "Planned"} value={formatAmount(view.figures.planned)} />
        <Stat label="Spent" value={formatAmount(view.figures.spent)} />
        <Stat label="Lines known" value={`${view.figures.doneCount} of ${view.figures.lineCount}`} />
        <Stat label="People counted" value={peopleLine} small />
      </dl>

      <div className={`mt-4 ${CARD}`}>
        {view.lines.length === 0 ? (
          <p className={BODY}>No lines yet.{canManage ? " Add the first one below." : ""}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-[length:var(--text-body)]">
              <thead>
                <tr className={META}>
                  <th scope="col" className="pb-1.5 font-medium">
                    Line
                  </th>
                  <th scope="col" className="pb-1.5 pl-3 text-right font-medium">
                    Estimate
                  </th>
                  <th scope="col" className="pb-1.5 pl-3 text-right font-medium">
                    Spent
                  </th>
                  <th scope="col" className="pb-1.5 pl-3 text-right font-medium">
                    Counts as
                  </th>
                  <th scope="col" className="pb-1.5 pl-3 font-medium">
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
                    editHref={`${pageHref}?edit=${l.line.id}#edit-line`}
                  />
                ))}
                {(view.figures.contingency > 0 || contingencyPercent > 0) && (
                  <tr>
                    <td className="border-t border-[var(--border)] py-2">
                      Contingency {contingencyPercent}%<span className={`block ${META}`}>on lines not done yet</span>
                    </td>
                    <td className="border-t border-[var(--border)]" />
                    <td className="border-t border-[var(--border)]" />
                    <td className="border-t border-[var(--border)] py-2 pl-3 text-right tabular-nums">{formatAmount(view.figures.contingency)}</td>
                    <td className="border-t border-[var(--border)]" />
                  </tr>
                )}
                <tr className="font-semibold">
                  <td className="border-t border-[var(--border)] py-2">Section</td>
                  <td className="border-t border-[var(--border)]" />
                  <td className="border-t border-[var(--border)] py-2 pl-3 text-right tabular-nums">{formatAmount(view.figures.spent)}</td>
                  <td className="border-t border-[var(--border)] py-2 pl-3 text-right tabular-nums">{formatAmount(view.figures.planned)}</td>
                  <td className="border-t border-[var(--border)]" />
                </tr>
              </tbody>
            </table>
          </div>
        )}
        <p className={`mt-3 ${META}`}>
          A line counts at its estimate, or at what has been spent if that&rsquo;s more. Once it&rsquo;s done, it counts at what was
          spent and its contingency drops out. Spending is entered from the budget&rsquo;s &ldquo;Add an expense&rdquo;, against a line.
        </p>
      </div>

      {editing && (
        <div id="edit-line" className={`mt-4 ${CARD}`}>
          <h2 className="text-[length:var(--text-heading)] font-medium text-[var(--text)]">Change &ldquo;{editing.line.label}&rdquo;</h2>
          <form action={updateLineAction} className="mt-3 flex flex-col gap-3">
            {hidden}
            <input type="hidden" name="lineId" value={editing.line.id} />
            <LineFields defaults={editing.line} people={people.counted} />
            <div className="flex flex-wrap gap-2">
              <SubmitButton className={BUTTON_PRIMARY} pendingLabel="Saving…">
                Save line
              </SubmitButton>
              <Link href={pageHref} className={BUTTON_SECONDARY}>
                Cancel
              </Link>
            </div>
          </form>
        </div>
      )}

      {canManage && !editing && (
        <div id="add-line" className={`mt-4 ${CARD}`}>
          <h2 className="text-[length:var(--text-heading)] font-medium text-[var(--text)]">Add a line</h2>
          <form action={createLineAction} className="mt-3 flex flex-col gap-3">
            {hidden}
            <LineFields people={people.counted} />
            <div>
              <SubmitButton className={BUTTON_PRIMARY} pendingLabel="Adding…">
                Add line
              </SubmitButton>
            </div>
          </form>
        </div>
      )}

      {canManage && (
        <div className={`mt-4 ${CARD}`}>
          <h2 className="text-[length:var(--text-heading)] font-medium text-[var(--text)]">
            {canHold ? "Section settings" : "Description and contingency"}
          </h2>
          <form action={updateSectionAction} className="mt-3 flex max-w-[520px] flex-col gap-3">
            {hidden}
            {canHold && (
              <>
                <input type="hidden" name="holderForm" value="1" />
                <label className="flex flex-col gap-1">
                  <span className={LABEL}>Name</span>
                  <input type="text" name="name" required defaultValue={view.section.name} className={INPUT} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className={LABEL}>Branch</span>
                  <SelectField name="branchId" defaultValue={view.section.branchId ?? ""} className={INPUT}>
                    <option value="">None</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </SelectField>
                </label>
                <label className="flex flex-col gap-1">
                  <span className={LABEL}>Managed through a task</span>
                  <SelectField name="taskId" defaultValue={view.section.taskId ?? ""} className={INPUT}>
                    <option value="">Nobody but the budget holder</option>
                    {tasks.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                      </option>
                    ))}
                  </SelectField>
                  <span className={META}>Whoever holds the task can change this section&rsquo;s lines.</span>
                </label>
              </>
            )}
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Description (optional)</span>
              <input type="text" name="description" defaultValue={view.section.description ?? ""} placeholder="Kitchen and food" className={INPUT} />
            </label>
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Contingency, %</span>
              <input type="text" inputMode="decimal" name="contingency" defaultValue={String(contingencyPercent)} className={`${INPUT} w-24`} />
              <span className={META}>Added on top of the lines that aren&rsquo;t known yet.</span>
            </label>
            <div>
              <SubmitButton className={BUTTON_SECONDARY} pendingLabel="Saving…">
                Save section
              </SubmitButton>
            </div>
          </form>
          {canHold && (
            <form action={deleteSectionAction} className="mt-4 border-t border-[var(--border)] pt-4">
              {hidden}
              <button type="submit" className={BUTTON_DESTRUCTIVE}>
                Remove this section
              </button>
              <p className={`mt-1 ${META}`}>Its lines go with it. Not possible once money has been entered against any of them.</p>
            </form>
          )}
        </div>
      )}
    </main>
  );
}

function Stat({ label, value, small = false }: { label: string; value: string; small?: boolean }) {
  return (
    <div>
      <dt className={META}>{label}</dt>
      <dd className={`${small ? "text-[length:var(--text-body)]" : "text-[length:var(--text-heading)] font-semibold"} tabular-nums text-[var(--text)]`}>
        {value}
      </dd>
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
  editHref,
}: {
  view: LineView;
  people: number;
  canManage: boolean;
  first: boolean;
  last: boolean;
  hidden: React.ReactNode;
  editHref: string;
}) {
  const { line, estimate, actual, countsAs, entryCount, pendingCount } = view;
  const done = line.doneAt !== null;
  const income = line.direction === "income";
  const rule = describeEstimate(line, people, formatAmount);
  const td = "border-t border-[var(--border)] py-2 pl-3 align-top first:pl-0";
  const difference = actual - estimate;

  return (
    <tr>
      <td className={td}>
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
        {canManage && (
          <span className="mt-1 flex flex-wrap items-center gap-1">
            <Link href={editHref} className={`${BUTTON_GHOST} px-2`}>
              Change
            </Link>
            {(["up", "down"] as const).map((direction) => (
              <form key={direction} action={moveLineAction}>
                {hidden}
                <input type="hidden" name="lineId" value={line.id} />
                <input type="hidden" name="direction" value={direction} />
                <button
                  type="submit"
                  disabled={direction === "up" ? first : last}
                  aria-label={direction === "up" ? `Move ${line.label} up` : `Move ${line.label} down`}
                  className={`${BUTTON_GHOST} px-2 disabled:opacity-30`}
                >
                  {direction === "up" ? "↑" : "↓"}
                </button>
              </form>
            ))}
            {entryCount === 0 && pendingCount === 0 && (
              <form action={deleteLineAction}>
                {hidden}
                <input type="hidden" name="lineId" value={line.id} />
                <button type="submit" className={`${BUTTON_GHOST} px-2 text-[var(--danger)]`}>
                  Remove
                </button>
              </form>
            )}
          </span>
        )}
      </td>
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
