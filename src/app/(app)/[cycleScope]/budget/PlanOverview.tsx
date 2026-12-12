import Link from "next/link";
import type { BudgetSections, BudgetTodo, ContributionSummary, PublishedAsk } from "@/lib/budget";
import { moneyInputValue } from "@/lib/money";
import { BUTTON_GHOST, BUTTON_PRIMARY, BUTTON_SECONDARY, CARD, INPUT, LABEL } from "@/components/ui/kit";
import SelectField from "@/components/ui/SelectField";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { publishBudgetAskAction, setBudgetPeopleAction } from "./actions";
import { formatAmount } from "./format";
import { addSectionsFromBranchesAction, createSectionAction, moveSectionAction } from "./section-actions";

// The overview of an event's budget (docs/plans/budget-overhaul-plan.md §5): it
// leads with what a member comes to find out (what to put in), then where the
// money goes, section by section. The holder sees the same page with the
// controls showing.

const META = "text-[length:var(--text-meta)] text-[var(--text-muted)]";
const BODY = "text-[length:var(--text-body)] text-[var(--text)]";

function people(n: number) {
  return `${n} ${n === 1 ? "person" : "people"}`;
}

function spreadOver(plan: BudgetSections) {
  const { people: p } = plan;
  if (p.source === "override") return `${people(p.counted)}, the holder's figure (${p.coming} marked coming)`;
  if (p.source === "coming") return `${people(p.counted)} coming`;
  return `${p.counted} members (nobody is marked coming yet)`;
}

function Tier({ amount, title, detail }: { amount: number; title: string; detail: string }) {
  return (
    <div className="flex items-baseline gap-3 border-t border-[var(--border)] py-2 first:border-t-0">
      <span className="w-24 shrink-0 text-right text-[length:var(--text-heading)] font-semibold tabular-nums text-[var(--text)]">
        {formatAmount(amount)}
      </span>
      <span className="flex flex-col">
        <span className={BODY}>{title}</span>
        <span className={META}>{detail}</span>
      </span>
    </div>
  );
}

export function AskCard({
  plan,
  published,
  contributions,
  publishedOn,
  cycleScope,
  budgetCycleId,
  canEdit,
}: {
  plan: BudgetSections;
  published: PublishedAsk | null;
  contributions: ContributionSummary;
  /** The published date, already formatted in the viewer's clock. */
  publishedOn: string | null;
  cycleScope: string;
  budgetCycleId: string;
  /** The holder, on a budget still open. */
  canEdit: boolean;
}) {
  const { tiers } = plan;
  const moved = published?.tiers && tiers ? tiers.base - published.tiers.base : 0;
  const collectedShare = plan.baseTotal > 0 ? Math.round((contributions.paidIn / plan.baseTotal) * 100) : null;
  const average = contributions.contributorCount > 0 ? Math.round(contributions.paidIn / contributions.contributorCount) : null;

  return (
    <div className={`mt-5 ${CARD}`}>
      <h3 className="text-[length:var(--text-heading)] font-medium text-[var(--text)]">What we&rsquo;re asking</h3>
      <p className={`mt-1 ${META}`}>Contributions are open: give what you can. This is the average needed from everyone coming.</p>

      {published ? (
        <p className="mt-3 flex items-baseline gap-2">
          <span className="text-[2rem] font-semibold leading-none tabular-nums text-[var(--text)]">{formatAmount(published.amount)}</span>
          <span className={META}>average per person{publishedOn ? ` · asked on ${publishedOn}` : ""}</span>
        </p>
      ) : (
        <p className={`mt-3 ${BODY}`}>
          No ask has been published yet{tiers ? " — the figures below are what the plan works out at today." : "."}
        </p>
      )}

      {tiers && (
        <div className="mt-4">
          <p className={LABEL}>If everyone gave on average…</p>
          <div className="mt-1">
            <Tier amount={tiers.base} title="Base costs covered" detail={`What makes the event happen: ${formatAmount(plan.baseTotal)} in all`} />
            {plan.approvedCount > 0 && (
              <Tier
                amount={tiers.withApproved}
                title="+ approved projects"
                detail={`${plan.approvedCount} approved, ${formatAmount(plan.approvedTotal)}${plan.approvedBorrowed > 0 ? ` after ${formatAmount(plan.approvedBorrowed)} borrowed` : ""}`}
              />
            )}
            {plan.waitingCount > 0 && (
              <Tier
                amount={tiers.everything}
                title="+ everything proposed"
                detail={`${plan.waitingCount} still waiting, ${formatAmount(plan.waitingTotal)}${plan.waitingBorrowed > 0 ? ` after ${formatAmount(plan.waitingBorrowed)} borrowed` : ""}`}
              />
            )}
          </div>
          <p className={`mt-1 ${META}`}>Spread over {spreadOver(plan)}.</p>
        </div>
      )}

      <p className={`mt-3 ${BODY}`}>
        {contributions.paidIn === 0
          ? "Nothing has come in yet."
          : `${formatAmount(contributions.paidIn)} in so far from ${people(contributions.contributorCount)}` +
            (average !== null ? ` (average ${formatAmount(average)})` : "") +
            (collectedShare !== null ? `, ${collectedShare}% of the base.` : ".")}
      </p>

      {canEdit && (
        <div className="mt-4 border-t border-[var(--border)] pt-4">
          {published && published.tiers && tiers && Math.abs(moved) >= 100 && (
            <p className={`mb-3 ${BODY}`}>
              Base has gone {moved > 0 ? "up" : "down"} {formatAmount(Math.abs(moved))} per person since you asked
              {published.people !== null && published.people !== plan.people.counted
                ? ` (spread over ${people(published.people)} then, ${people(plan.people.counted)} now)`
                : ""}
              .
            </p>
          )}
          <form action={publishBudgetAskAction} className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="budgetCycleId" value={budgetCycleId} />
            <input type="hidden" name="cycleScope" value={cycleScope} />
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Average to ask for</span>
              <input
                type="text"
                inputMode="decimal"
                name="amount"
                defaultValue={moneyInputValue(published?.amount ?? tiers?.withApproved ?? null)}
                className={`${INPUT} w-32`}
              />
            </label>
            <SubmitButton className={BUTTON_PRIMARY} pendingLabel="Publishing…">
              {published ? "Publish the new ask" : "Publish the ask"}
            </SubmitButton>
          </form>
          <p className={`mt-1 ${META}`}>
            It records today&rsquo;s figures, so you can see later how far they&rsquo;ve moved. Nothing is locked. Empty it to take the ask back.
          </p>

          <form action={setBudgetPeopleAction} className="mt-3 flex flex-wrap items-end gap-2">
            <input type="hidden" name="budgetCycleId" value={budgetCycleId} />
            <input type="hidden" name="cycleScope" value={cycleScope} />
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Spread over how many people?</span>
              <input
                type="number"
                min={1}
                step={1}
                name="people"
                defaultValue={plan.people.override ?? ""}
                placeholder={String(plan.people.source === "override" ? plan.people.coming || plan.people.members : plan.people.counted)}
                className={`${INPUT} w-32`}
              />
            </label>
            <button type="submit" className={BUTTON_SECONDARY}>
              Save
            </button>
          </form>
          <p className={`mt-1 ${META}`}>
            Empty counts who is marked coming ({plan.people.coming}). Per-person lines use the same number.
          </p>
        </div>
      )}
    </div>
  );
}

export function SectionsCard({
  plan,
  cycleScope,
  budgetCycleId,
  canEdit,
  branches,
  tasks,
}: {
  plan: BudgetSections;
  cycleScope: string;
  budgetCycleId: string;
  canEdit: boolean;
  branches: { id: string; name: string }[];
  tasks: { id: string; title: string }[];
}) {
  const base = `/${cycleScope}/budget/sections`;
  const totals = plan.sections.reduce(
    (t, s) => ({ spent: t.spent + s.figures.spent, done: t.done + s.figures.doneCount, lines: t.lines + s.figures.lineCount }),
    { spent: plan.unplannedSpent, done: 0, lines: 0 },
  );
  const hasContingency = plan.sections.some((s) => s.figures.contingency > 0);
  const th = "pb-1.5 pl-3 font-medium first:pl-0";
  const td = "border-t border-[var(--border)] py-2 pl-3 align-top first:pl-0";

  return (
    <div id="sections" className={`mt-4 ${CARD}`}>
      <h3 className="text-[length:var(--text-heading)] font-medium text-[var(--text)]">Where the money goes</h3>
      {hasContingency && <p className={`mt-1 ${META}`}>Planned includes contingency on lines not done yet.</p>}

      {plan.sections.length === 0 ? (
        <p className={`mt-2 ${BODY}`}>No sections yet{canEdit ? "." : " — the budget holder hasn't set out the costs."}</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-left text-[length:var(--text-body)]">
            <thead>
              <tr className={META}>
                <th scope="col" className={th}>
                  Section
                </th>
                <th scope="col" className={`${th} hidden sm:table-cell`}>
                  Managed by
                </th>
                <th scope="col" className={`${th} text-right`}>
                  Planned
                </th>
                <th scope="col" className={`${th} text-right`}>
                  Spent
                </th>
                <th scope="col" className={`${th} text-right`}>
                  Known
                </th>
                {canEdit && (
                  <th scope="col" className={th}>
                    <span className="sr-only">Order</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {plan.sections.map((s, i) => (
                <tr key={s.section.id}>
                  <td className={td}>
                    <Link href={`${base}/${s.section.id}`} className="font-medium text-[var(--accent-1)] underline">
                      {s.section.name}
                    </Link>
                    {(s.section.description || s.branchName) && (
                      <span className={`block ${META}`}>
                        {[s.section.description, s.branchName && s.branchName !== s.section.name ? s.branchName : null]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    )}
                  </td>
                  <td className={`${td} hidden sm:table-cell ${META}`}>
                    {s.managers.length > 0 ? `${s.managers.join(", ")} · ${s.taskTitle}` : s.taskTitle ? `${s.taskTitle} (nobody yet)` : "Budget holder"}
                  </td>
                  <td className={`${td} text-right tabular-nums`}>{formatAmount(s.figures.planned)}</td>
                  <td className={`${td} text-right tabular-nums`}>{s.figures.spent > 0 ? formatAmount(s.figures.spent) : "–"}</td>
                  <td className={`${td} text-right ${META}`}>
                    {s.figures.lineCount === 0 ? "no lines" : `${s.figures.doneCount} of ${s.figures.lineCount}`}
                    {s.figures.overCount > 0 && <span className="block text-[var(--warning)]">{s.figures.overCount} over</span>}
                  </td>
                  {canEdit && (
                    <td className={`${td} whitespace-nowrap text-right`}>
                      <MoveButtons cycleScope={cycleScope} sectionId={s.section.id} first={i === 0} last={i === plan.sections.length - 1} />
                    </td>
                  )}
                </tr>
              ))}
              {(plan.unplannedSpent > 0 || plan.unplannedIncome > 0) && (
                <tr>
                  <td className={td}>
                    Not on any line
                    <span className={`block ${META}`}>
                      {[
                        plan.unplannedSpent > 0 ? `${formatAmount(plan.unplannedSpent)} spent` : null,
                        plan.unplannedIncome > 0 ? `${formatAmount(plan.unplannedIncome)} income` : null,
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </span>
                  </td>
                  <td className={`${td} hidden sm:table-cell`} />
                  <td className={`${td} text-right tabular-nums`}>{formatAmount(plan.unplannedSpent - plan.unplannedIncome)}</td>
                  <td className={`${td} text-right tabular-nums`}>{plan.unplannedSpent > 0 ? formatAmount(plan.unplannedSpent) : "–"}</td>
                  <td className={td} />
                  {canEdit && <td className={td} />}
                </tr>
              )}
              <tr className="font-semibold">
                <td className={td}>Base costs</td>
                <td className={`${td} hidden sm:table-cell`} />
                <td className={`${td} text-right tabular-nums`}>{formatAmount(plan.baseTotal)}</td>
                <td className={`${td} text-right tabular-nums`}>{formatAmount(totals.spent)}</td>
                <td className={`${td} text-right font-normal ${META}`}>
                  {totals.done} of {totals.lines}
                </td>
                {canEdit && <td className={td} />}
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {canEdit && (
        <div className="mt-4 border-t border-[var(--border)] pt-4">
          {plan.sections.length === 0 && branches.length > 0 && (
            <form action={addSectionsFromBranchesAction} className="mb-3">
              <input type="hidden" name="budgetCycleId" value={budgetCycleId} />
              <input type="hidden" name="cycleScope" value={cycleScope} />
              <button type="submit" className={BUTTON_SECONDARY}>
                Start with a section for each branch
              </button>
            </form>
          )}
          <details>
            <summary className="cursor-pointer text-[length:var(--text-body)] text-[var(--accent-1)]">Add a section</summary>
            <form action={createSectionAction} className="mt-3 flex max-w-[480px] flex-col gap-3">
              <input type="hidden" name="budgetCycleId" value={budgetCycleId} />
              <input type="hidden" name="cycleScope" value={cycleScope} />
              <label className="flex flex-col gap-1">
                <span className={LABEL}>Name</span>
                <input type="text" name="name" required placeholder="Barrio support, Marketing, Last year's loans…" className={INPUT} />
              </label>
              <label className="flex flex-col gap-1">
                <span className={LABEL}>Branch (optional)</span>
                <SelectField name="branchId" defaultValue="" className={INPUT}>
                  <option value="">None</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </SelectField>
              </label>
              <label className="flex flex-col gap-1">
                <span className={LABEL}>Managed through a task (optional)</span>
                <SelectField name="taskId" defaultValue="" className={INPUT}>
                  <option value="">Nobody but you</option>
                  {tasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </SelectField>
                <span className={META}>Whoever holds the task can change this section&rsquo;s lines.</span>
              </label>
              <label className="flex flex-col gap-1">
                <span className={LABEL}>Contingency, % (optional)</span>
                <input type="text" inputMode="decimal" name="contingency" placeholder="0" className={`${INPUT} w-24`} />
                <span className={META}>Added on top of the lines that aren&rsquo;t known yet.</span>
              </label>
              <div>
                <SubmitButton className={BUTTON_PRIMARY} pendingLabel="Adding…">
                  Add section
                </SubmitButton>
              </div>
            </form>
          </details>
        </div>
      )}
    </div>
  );
}

function MoveButtons({ cycleScope, sectionId, first, last }: { cycleScope: string; sectionId: string; first: boolean; last: boolean }) {
  return (
    <span className="inline-flex gap-1">
      {(["up", "down"] as const).map((direction) => (
        <form key={direction} action={moveSectionAction}>
          <input type="hidden" name="cycleScope" value={cycleScope} />
          <input type="hidden" name="sectionId" value={sectionId} />
          <input type="hidden" name="direction" value={direction} />
          <button
            type="submit"
            disabled={direction === "up" ? first : last}
            aria-label={direction === "up" ? "Move up" : "Move down"}
            className={`${BUTTON_GHOST} px-2 disabled:opacity-30`}
          >
            {direction === "up" ? "↑" : "↓"}
          </button>
        </form>
      ))}
    </span>
  );
}

// The to-do strip (plan §5): for the holder, what is waiting on them; for a
// section's manager, what in their own sections wants an estimate or has gone
// over. Nothing for anyone else, and nothing at all when there's nothing to do.
export function TodoStrip({ todo, budgetHref }: { todo: BudgetTodo; budgetHref: string }) {
  const items: { key: string; text: string; href: string }[] = [];
  const h = todo.holder;
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  if (h) {
    if (h.expensesToConfirm > 0) items.push({ key: "exp", text: `${count(h.expensesToConfirm, "expense", "expenses")} to confirm`, href: `${budgetHref}?tab=money` });
    if (h.contributionsToConfirm > 0)
      items.push({ key: "con", text: `${count(h.contributionsToConfirm, "contribution", "contributions")} to confirm`, href: `${budgetHref}?tab=money` });
    if (h.owed.count > 0)
      items.push({ key: "owed", text: `${count(h.owed.count, "person is", "people are")} owed ${formatAmount(h.owed.total)}`, href: `${budgetHref}?tab=money#owed` });
    if (h.flagged > 0) items.push({ key: "flag", text: `${count(h.flagged, "flagged entry", "flagged entries")} to look at`, href: `${budgetHref}?tab=money` });
    if (h.missingReceipts > 0)
      items.push({ key: "rec", text: `${count(h.missingReceipts, "expense has", "expenses have")} no receipt`, href: `${budgetHref}?tab=money` });
    if (h.sectionsWithoutManager.length > 0)
      items.push({
        key: "man",
        text: `No one manages ${h.sectionsWithoutManager.length === 1 ? h.sectionsWithoutManager[0] : `${h.sectionsWithoutManager.length} sections`}`,
        href: `${budgetHref}#sections`,
      });
  }
  for (const m of todo.managed) {
    if (m.noEstimate.length > 0)
      items.push({
        key: `est-${m.sectionId}`,
        text: `${m.name}: ${m.noEstimate.length === 1 ? `${m.noEstimate[0]} has` : `${m.noEstimate.length} lines have`} no estimate`,
        href: `${budgetHref}/sections/${m.sectionId}`,
      });
    for (const o of m.over)
      items.push({ key: `over-${m.sectionId}-${o.label}`, text: `${m.name}: ${o.label} is ${formatAmount(o.by)} over`, href: `${budgetHref}/sections/${m.sectionId}` });
  }
  if (items.length === 0) return null;
  return (
    <div className={`mt-5 ${CARD} border-[var(--warning)]`}>
      <h3 className="text-[length:var(--text-heading)] font-medium text-[var(--text)]">{h ? "Waiting on you" : "In your sections"}</h3>
      <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
        {items.map((i) => (
          <li key={i.key} className={BODY}>
            <Link href={i.href} className="text-[var(--accent-1)] underline">
              {i.text}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
