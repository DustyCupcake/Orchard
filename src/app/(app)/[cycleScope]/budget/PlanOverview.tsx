import Link from "next/link";
import type { BudgetSections, BudgetTodo, ContributionSummary, PublishedAsk } from "@/lib/budget";
import { moneyInputValue } from "@/lib/money";
import { BUTTON_GHOST, BUTTON_SECONDARY, CARD, INPUT, LABEL, Tag } from "@/components/ui/kit";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { publishBudgetAskAction, setBudgetPeopleAction } from "./actions";
import { formatAmount } from "./format";
import { budgetPath } from "./paths";
import { addSectionsFromBranchesAction, moveSectionAction } from "./section-actions";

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

const CARD_TITLE = "text-[length:var(--text-title)] font-semibold text-[var(--text)]";

// One of the three figures a member can aim for (Main.dc.html): the base in a
// green-tinted tile, the projects tier plain, "everything" dashed, so the
// order from certain to speculative reads without the labels.
function Tier({ amount, title, detail, tone }: { amount: number; title: string; detail: string; tone: "base" | "projects" | "everything" }) {
  const surface =
    tone === "base"
      ? "border-[var(--success-border)] bg-[var(--success-soft)]"
      : tone === "everything"
        ? "border-dashed border-[var(--border)]"
        : "border-[var(--border)]";
  return (
    <div className={`rounded-[var(--radius-md)] border p-3 ${surface}`}>
      <p className="text-[length:var(--text-title)] font-semibold tabular-nums leading-tight text-[var(--text)]">{formatAmount(amount)}</p>
      <p className={`mt-1 font-medium ${BODY}`}>{title}</p>
      <p className={META}>{detail}</p>
    </div>
  );
}

// How far what has come in goes towards each tier, as one bar with a tick at
// each tier's total. The bar runs to the largest of the tiers (or to what has
// been paid in, if that's more), so a tick is never off the end.
function CollectedBar({ plan, paidIn }: { plan: BudgetSections; paidIn: number }) {
  const ticks = [
    { label: "base", total: plan.baseTotal },
    ...(plan.approvedCount > 0 ? [{ label: "with projects", total: plan.baseTotal + plan.approvedTotal }] : []),
    ...(plan.waitingCount > 0 ? [{ label: "everything", total: plan.baseTotal + plan.approvedTotal + plan.waitingTotal }] : []),
  ].filter((t) => t.total > 0);
  const scale = Math.max(paidIn, ...ticks.map((t) => t.total));
  if (scale <= 0 || ticks.length === 0) return null;
  const pct = (n: number) => `${Math.min(100, (n / scale) * 100)}%`;
  return (
    <div className="mt-2">
      <div
        role="img"
        aria-label={`${formatAmount(paidIn)} collected. ${ticks.map((t) => `${t.label}: ${formatAmount(t.total)}`).join("; ")}.`}
        className="relative h-3 overflow-hidden rounded-full bg-[var(--surface-sunken)]"
      >
        <div className="h-full rounded-full bg-[var(--success)]" style={{ width: pct(paidIn) }} />
        {ticks.map((t) => (
          <span key={t.label} aria-hidden className="absolute inset-y-0 w-0.5 bg-[var(--text)] opacity-50" style={{ left: pct(t.total) }} />
        ))}
      </div>
      <p className={`mt-1 ${META}`}>
        Ticks mark what each tier needs in all: {ticks.map((t) => `${t.label} ${formatAmount(t.total)}`).join(" · ")}.
      </p>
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
      <h2 className={CARD_TITLE}>What we&rsquo;re asking</h2>
      <p className={`mt-1 ${META}`}>Contributions are open: give what you can. This is the average needed from everyone coming.</p>

      {published ? (
        <p className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          {/* 48px is the prototype's ask figure; --text-display is the 32px page title, which this must outrank. */}
          <span className="font-[family-name:var(--font-display)] text-[48px] font-semibold leading-none tabular-nums text-[var(--text)]">
            {formatAmount(published.amount)}
          </span>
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
          <div className="mt-2 grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]">
            <Tier
              tone="base"
              amount={tiers.base}
              title="Base costs covered"
              detail={`What makes the event happen: ${formatAmount(plan.baseTotal)} in all`}
            />
            {plan.approvedCount > 0 && (
              <Tier
                tone="projects"
                amount={tiers.withApproved}
                title="+ approved projects"
                detail={`${plan.approvedCount} approved, ${formatAmount(plan.approvedTotal)}${plan.approvedBorrowed > 0 ? ` after ${formatAmount(plan.approvedBorrowed)} borrowed` : ""}`}
              />
            )}
            {plan.waitingCount > 0 && (
              <Tier
                tone="everything"
                amount={tiers.everything}
                title="+ everything proposed"
                detail={`${plan.waitingCount} still waiting, ${formatAmount(plan.waitingTotal)}${plan.waitingBorrowed > 0 ? ` after ${formatAmount(plan.waitingBorrowed)} borrowed` : ""}`}
              />
            )}
          </div>
          <p className={`mt-2 ${META}`}>Spread over {spreadOver(plan)}.</p>
        </div>
      )}

      <p className={`mt-4 ${BODY}`}>
        {contributions.paidIn === 0
          ? "Nothing has come in yet."
          : `${formatAmount(contributions.paidIn)} in so far from ${people(contributions.contributorCount)}` +
            (average !== null ? ` (average ${formatAmount(average)})` : "") +
            (collectedShare !== null ? `, ${collectedShare}% of the base.` : ".")}
      </p>
      <CollectedBar plan={plan} paidIn={contributions.paidIn} />

      {canEdit && (
        <div className="mt-5 rounded-[var(--radius-md)] bg-[var(--surface-sunken)] p-4">
          <h3 className="text-[length:var(--text-heading)] font-semibold text-[var(--text)]">For the holder</h3>
          {published && published.tiers && tiers && Math.abs(moved) >= 100 && (
            <p className={`mt-2 ${BODY}`}>
              Base has gone {moved > 0 ? "up" : "down"} {formatAmount(Math.abs(moved))} per person since you asked
              {published.people !== null && published.people !== plan.people.counted
                ? ` (spread over ${people(published.people)} then, ${people(plan.people.counted)} now)`
                : ""}
              .
            </p>
          )}
          <form action={publishBudgetAskAction} className="mt-3 flex flex-wrap items-end gap-2">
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
            {/* Secondary: the screen's one primary is the header's "Add an expense". */}
            <SubmitButton className={BUTTON_SECONDARY} pendingLabel="Publishing…">
              {published ? "Publish the new ask" : "Publish the ask"}
            </SubmitButton>
          </form>
          <p className={`mt-1 ${META}`}>
            It records today&rsquo;s figures, so you can see later how far they&rsquo;ve moved. Nothing is locked. Empty it to take the ask back.
          </p>

          <form action={setBudgetPeopleAction} className="mt-4 flex flex-wrap items-end gap-2">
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
}: {
  plan: BudgetSections;
  cycleScope: string;
  budgetCycleId: string;
  canEdit: boolean;
  branches: { id: string; name: string }[];
  /** No longer used here: the task picker moved to the Add a section screen, which loads its own. Kept so callers needn't change. */
  tasks?: { id: string; title: string }[];
}) {
  const base = `${budgetPath(cycleScope)}/sections`;
  const totals = plan.sections.reduce(
    (t, s) => ({ spent: t.spent + s.figures.spent, done: t.done + s.figures.doneCount, lines: t.lines + s.figures.lineCount }),
    { spent: plan.unplannedSpent, done: 0, lines: 0 },
  );
  const hasContingency = plan.sections.some((s) => s.figures.contingency > 0);
  const th = "pb-1.5 pl-3 font-medium first:pl-0";
  const td = "border-t border-[var(--border)] py-2 pl-3 align-top first:pl-0";

  return (
    <div id="sections" className={`mt-4 ${CARD}`}>
      <h2 className={CARD_TITLE}>Where the money goes</h2>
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
                <th scope="col" className={`${th} whitespace-nowrap`}>
                  Lines known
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
                  <td className={`${td} ${META}`}>
                    <KnownBar done={s.figures.doneCount} lines={s.figures.lineCount} />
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
                <td className={`${td} font-normal ${META}`}>
                  <KnownBar done={totals.done} lines={totals.lines} />
                </td>
                {canEdit && <td className={td} />}
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {canEdit && (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-4">
          <Link href={`${budgetPath(cycleScope)}/sections/new`} className={BUTTON_SECONDARY}>
            Add a section
          </Link>
          {plan.sections.length === 0 && branches.length > 0 && (
            <form action={addSectionsFromBranchesAction}>
              <input type="hidden" name="budgetCycleId" value={budgetCycleId} />
              <input type="hidden" name="cycleScope" value={cycleScope} />
              <button type="submit" className={BUTTON_GHOST}>
                Start with a section for each branch
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}

// "3 of 7" under a thin green bar: how many of a section's lines have settled
// into what was actually spent, as opposed to still being estimates.
function KnownBar({ done, lines }: { done: number; lines: number }) {
  if (lines === 0) return <span>no lines</span>;
  return (
    <span className="block min-w-24">
      <span className="block h-1.5 overflow-hidden rounded-full bg-[var(--surface-sunken)]">
        <span className="block h-full rounded-full bg-[var(--success)]" style={{ width: `${Math.round((done / lines) * 100)}%` }} />
      </span>
      <span className="mt-0.5 block whitespace-nowrap">
        {done} of {lines}
      </span>
    </span>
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

// The "Needs you" card (plan §5): for the holder, what is waiting on them; for
// a section's manager, what in their own sections wants an estimate or has gone
// over. Nothing for anyone else, and nothing at all when there's nothing to do.
// Each row leads with its count in a small warning Tag and links to where it
// gets done; the card itself stays neutral so it doesn't shout over the ask.
export function TodoStrip({ todo, budgetHref }: { todo: BudgetTodo; budgetHref: string }) {
  const items: { key: string; count: string; text: string; href: string }[] = [];
  const h = todo.holder;
  const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
  if (h) {
    if (h.expensesToConfirm > 0)
      items.push({ key: "exp", count: String(h.expensesToConfirm), text: plural(h.expensesToConfirm, "expense", "expenses") + " to confirm", href: `${budgetHref}/money` });
    if (h.contributionsToConfirm > 0)
      items.push({
        key: "con",
        count: String(h.contributionsToConfirm),
        text: plural(h.contributionsToConfirm, "contribution", "contributions") + " to confirm",
        href: `${budgetHref}/money`,
      });
    if (h.owed.count > 0)
      items.push({
        key: "owed",
        count: String(h.owed.count),
        text: `${plural(h.owed.count, "person is", "people are")} owed ${formatAmount(h.owed.total)}`,
        href: `${budgetHref}/money#owed`,
      });
    if (h.flagged > 0)
      items.push({ key: "flag", count: String(h.flagged), text: plural(h.flagged, "flagged entry", "flagged entries") + " to look at", href: `${budgetHref}/money` });
    if (h.missingReceipts > 0)
      items.push({
        key: "rec",
        count: String(h.missingReceipts),
        text: `${plural(h.missingReceipts, "expense has", "expenses have")} no receipt`,
        href: `${budgetHref}/money`,
      });
    if (h.sectionsWithoutManager.length > 0)
      items.push({
        key: "man",
        count: String(h.sectionsWithoutManager.length),
        text:
          h.sectionsWithoutManager.length === 1
            ? `section has no manager: ${h.sectionsWithoutManager[0]}`
            : "sections have no manager",
        href: `${budgetHref}#sections`,
      });
  }
  for (const m of todo.managed) {
    if (m.noEstimate.length > 0)
      items.push({
        key: `est-${m.sectionId}`,
        count: String(m.noEstimate.length),
        text: `${m.name}: ${m.noEstimate.length === 1 ? `${m.noEstimate[0]} has no estimate` : "lines have no estimate"}`,
        href: `${budgetHref}/sections/${m.sectionId}`,
      });
    for (const o of m.over)
      items.push({
        key: `over-${m.sectionId}-${o.label}`,
        count: formatAmount(o.by),
        text: `${m.name}: ${o.label} is over`,
        href: `${budgetHref}/sections/${m.sectionId}`,
      });
  }
  if (items.length === 0) return null;
  return (
    <div className={`mt-5 ${CARD}`}>
      <h2 className={CARD_TITLE}>{h ? "Needs you" : "Needs you in your sections"}</h2>
      <ul className="mt-2 divide-y divide-[var(--border)]">
        {items.map((i) => (
          <li key={i.key} className="flex items-center gap-3 py-2">
            <Tag tone="warning">{i.count}</Tag>
            <Link href={i.href} className={`${BODY} text-[var(--accent-1)] underline`}>
              {i.text}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
