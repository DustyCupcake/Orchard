import Link from "next/link";
import type { AllocationOutlook, BudgetEntryView, BudgetMoney, CommunityLoans, ContributionSummary, Owed, SettlementState } from "@/lib/budget";
import { BUTTON_GHOST, BUTTON_PRIMARY, BUTTON_SECONDARY, CARD, INPUT, LABEL, Tag } from "@/components/ui/kit";
import SelectField from "@/components/ui/SelectField";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { Field, FormActions } from "@/components/ui/Form";
import {
  recordLoanAction,
  confirmEntryAction,
  editEntryAction,
  flagEntryAction,
  payBackAction,
  recordEntryAction,
  rejectEntryAction,
  requestEventAllocationAction,
  reverseEntryAction,
  settleEventBudgetAction,
} from "./actions";
import { moneyInputValue } from "@/lib/money";
import { formatAmount } from "./format";

// What a negative amount looks like: a real minus sign, and money out in words.
function signed(n: number) {
  return n < 0 ? `−${formatAmount(-n)}` : formatAmount(n);
}

// The totals: open to every member, naming no one and no entry (D8). An event
// shows what came in, what went out, and the balance; the community's own budget
// shows its balance, what approved proposals still hold back, and what is free.
export function MoneyCard({ money, isCommunityBudget }: { money: BudgetMoney; isCommunityBudget: boolean }) {
  return (
    <div className={`mt-4 ${CARD}`}>
      <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">Totals</h2>
      {isCommunityBudget ? (
        <dl className="mt-2 grid grid-cols-3 gap-3 text-[length:var(--text-body)]">
          <div>
            <dt className="text-[length:var(--text-meta)] text-[var(--text-muted)]">Balance</dt>
            <dd className="font-semibold text-[var(--text)]">{signed(money.balance)}</dd>
          </div>
          <div>
            <dt className="text-[length:var(--text-meta)] text-[var(--text-muted)]">Set aside for approved spending</dt>
            <dd className="font-semibold text-[var(--text)]">{formatAmount(money.committed)}</dd>
          </div>
          <div>
            <dt className="text-[length:var(--text-meta)] text-[var(--text-muted)]">Available</dt>
            <dd className="font-semibold text-[var(--text)]">{signed(money.available)}</dd>
          </div>
        </dl>
      ) : (
        <dl className="mt-2 grid grid-cols-3 gap-3 text-[length:var(--text-body)]">
          <div>
            <dt className="text-[length:var(--text-meta)] text-[var(--text-muted)]">Came in</dt>
            <dd className="font-semibold text-[var(--text)]">{formatAmount(money.income + money.contributed)}</dd>
          </div>
          <div>
            <dt className="text-[length:var(--text-meta)] text-[var(--text-muted)]">Spent</dt>
            <dd className="font-semibold text-[var(--text)]">{formatAmount(money.spent)}</dd>
          </div>
          <div>
            <dt className="text-[length:var(--text-meta)] text-[var(--text-muted)]">Balance</dt>
            <dd className="font-semibold text-[var(--text)]">{signed(money.balance)}</dd>
          </div>
        </dl>
      )}
      {money.transfers !== 0 && (
        <p className="mt-2 text-[length:var(--text-meta)] text-[var(--text-muted)]">
          {isCommunityBudget
            ? money.transfers < 0
              ? `${formatAmount(-money.transfers)} has gone to events from this budget, net of any surplus they returned.`
              : `${formatAmount(money.transfers)} has come back from events, net of what was allocated to them.`
            : money.transfers > 0
              ? `${formatAmount(money.transfers)} of the balance came from the community's budget.`
              : `${formatAmount(-money.transfers)} was returned to the community's budget.`}
        </p>
      )}
      {money.owed > 0 && (
        <p className="mt-2 text-[length:var(--text-meta)] text-[var(--text-muted)]">
          {formatAmount(money.owed)} of what was spent is still owed to people who paid for it themselves.
        </p>
      )}
      {money.pendingCount !== null && money.pendingCount > 0 && (
        <p className="mt-2 text-[length:var(--text-meta)] text-[var(--text-muted)]">
          {money.pendingCount} {money.pendingCount === 1 ? "entry is" : "entries are"} waiting for you to confirm below, and not counted yet.
        </p>
      )}
    </div>
  );
}

export type EntryKind = "expense" | "contribution" | "income" | "opening_balance";

const HINT = "text-[length:var(--text-meta)] text-[var(--text-muted)]";
const RADIO = "flex items-start gap-2 text-[length:var(--text-body)] text-[var(--text)]";

// One kind of ledger entry per form screen (docs/plans/ui-consistency-plan.md
// slice D): /expenses/new is Expense.dc.html's six questions, and
// /entries/new?kind= records a contribution, income or the opening balance.
// Each screen decides which kinds the viewer may record; this only renders.
// A member's entry is always about themselves and waits for the holder unless
// it is in a section they manage; the holder's is confirmed at once.
export function EntryForm({
  kind,
  cycleScope,
  budgetCycleId,
  isHolder,
  isCommunityBudget,
  approvedProposals,
  lines = [],
  managedSectionIds = [],
  members,
  today,
  defaultLineId = "",
  cancelHref,
}: {
  kind: EntryKind;
  cycleScope: string;
  budgetCycleId: string | null;
  isHolder: boolean;
  isCommunityBudget: boolean;
  approvedProposals: { id: string; title: string }[];
  /** The lines an expense (cost lines) or income (income lines) can go against, already narrowed by the screen. */
  lines?: { id: string; label: string; direction: "cost" | "income"; sectionId: string; sectionName: string; done: boolean }[];
  /** Sections the person manages through their task: an expense there counts at once (B11). */
  managedSectionIds?: string[];
  members: { id: string; name: string }[];
  today: string;
  defaultLineId?: string;
  cancelHref: string;
}) {
  const expense = kind === "expense";
  const forLines = lines.filter((l) => (expense ? l.direction === "cost" : kind === "income" && l.direction === "income"));
  const account = isCommunityBudget ? "the community's account" : "the event's account";
  const submit = expense ? "Add expense" : kind === "contribution" ? (isHolder ? "Record contribution" : "Record payment") : kind === "income" ? "Record income" : "Record opening balance";

  return (
    <form action={recordEntryAction} className="flex flex-col gap-5">
      <input type="hidden" name="budgetCycleId" value={budgetCycleId ?? ""} />
      <input type="hidden" name="cycleScope" value={cycleScope} />
      <input type="hidden" name="kind" value={kind} />

      <Field id="entry-description" label={expense ? "What was it?" : kind === "contribution" ? "What was it for?" : "What is it?"} optional={kind === "contribution"}>
        {/* Not `required` for a contribution (it becomes "Contribution"); the server asks for it for everything else. */}
        <input type="text" name="description" required={kind !== "contribution"} className={INPUT} />
      </Field>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field id="entry-amount" label="Amount" hint="With cents if there are any: 74.95 or 74,95.">
          <input type="text" inputMode="decimal" name="amount" required placeholder="0.00" className={INPUT} />
        </Field>
        <Field id="entry-date" label="Date">
          <input type="date" name="occurredOn" required defaultValue={today} className={INPUT} />
        </Field>
      </div>

      {forLines.length > 0 && (
        <Field
          id="entry-line"
          label={expense ? "Which budget line is it for?" : "Which income line is it?"}
          optional
          hint={expense && managedSectionIds.length > 0 ? "An expense on a line in a section you manage counts at once; anything else waits for the budget's holder." : undefined}
        >
          <SelectField name="lineId" defaultValue={forLines.some((l) => l.id === defaultLineId) ? defaultLineId : ""} className={INPUT}>
            <option value="">{expense ? "Not in the plan" : "Not on any line"}</option>
            {[...new Set(forLines.map((l) => l.sectionId))].map((sectionId) => {
              const inSection = forLines.filter((l) => l.sectionId === sectionId);
              return (
                <optgroup key={sectionId} label={`${inSection[0].sectionName}${managedSectionIds.includes(sectionId) ? " (yours)" : ""}`}>
                  {inSection.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.label}
                      {l.done ? " (done)" : ""}
                    </option>
                  ))}
                </optgroup>
              );
            })}
          </SelectField>
        </Field>
      )}

      {expense && forLines.length > 0 && (
        <label className={RADIO}>
          <input type="checkbox" name="lineDone" className="mt-1" />
          <span>
            This was the last purchase for this line
            <span className={`block ${HINT}`}>
              The line then counts at exactly what was spent, and its contingency drops out. If the expense waits to be confirmed, the line is marked done when it is.
            </span>
          </span>
        </label>
      )}

      {expense && approvedProposals.length > 0 && (
        <Field id="entry-proposal" label="Is it part of an approved project?" optional hint="Pick a line or a project, not both.">
          <SelectField name="proposalId" defaultValue="" className={INPUT}>
            <option value="">Not tied to a project</option>
            {approvedProposals.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </SelectField>
        </Field>
      )}

      {isHolder && (expense || kind === "contribution") && (
        <>
          <Field id="entry-paid-by" label={expense ? "Who paid it?" : "Who paid it in?"}>
            <SelectField name="paidBy" defaultValue={expense ? "pot" : ""} className={INPUT}>
              {expense ? <option value="pot">{account[0].toUpperCase() + account.slice(1)}</option> : <option value="">Choose a member</option>}
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </SelectField>
          </Field>
          {expense && !isCommunityBudget && (
            <label className={RADIO}>
              <input type="checkbox" name="asContribution" className="mt-1" />
              <span>
                Count it towards their contribution instead of paying them back
                <span className={`block ${HINT}`}>For an expense someone paid out of their own pocket.</span>
              </span>
            </label>
          )}
        </>
      )}

      {!isHolder && expense && (
        <fieldset className="flex flex-col gap-2">
          <legend className={`mb-1 ${LABEL}`}>Who paid?</legend>
          <label className={RADIO}>
            <input type="radio" name="paidHow" value="me" defaultChecked className="mt-1" />
            <span>
              I did — pay me back
              <span className={`block ${HINT}`}>The holder confirms it and pays you back.</span>
            </span>
          </label>
          {managedSectionIds.length > 0 && (
            <label className={RADIO}>
              <input type="radio" name="paidHow" value="pot" className="mt-1" />
              <span>
                {account[0].toUpperCase() + account.slice(1)}
                <span className={`block ${HINT}`}>Only in a section you manage.</span>
              </span>
            </label>
          )}
          {!isCommunityBudget && (
            <label className={RADIO}>
              <input type="radio" name="paidHow" value="contribution" className="mt-1" />
              <span>
                I did — take it off my contribution
                <span className={`block ${HINT}`}>Nobody pays you back; it counts as money you put in.</span>
              </span>
            </label>
          )}
        </fieldset>
      )}

      {expense && (
        <fieldset className="flex flex-col gap-2">
          <legend className={`mb-1 ${LABEL}`}>The receipt</legend>
          <label className={RADIO}>
            <input type="radio" name="receipt" value="have" defaultChecked className="mt-1" /> I have it
          </label>
          <label className={RADIO}>
            <input type="radio" name="receipt" value="missing" className="mt-1" /> It&rsquo;s missing
          </label>
        </fieldset>
      )}

      <Field id="entry-reference" label="Reference" optional hint="A shop, an invoice number, where the receipt is. There's no upload yet.">
        <input type="text" name="receiptNote" className={INPUT} />
      </Field>

      <FormActions cancelHref={cancelHref}>
        <SubmitButton className={BUTTON_PRIMARY} pendingLabel="Saving…">
          {submit}
        </SubmitButton>
      </FormActions>
    </form>
  );
}

const STATUS_TONE = { pending: "warning", confirmed: "success", rejected: "danger" } as const;

// The ledger. The budget's holder sees every entry and gets the controls; anyone
// else sees only their own, and what became of them (D8).
export function EntryList({
  entries,
  asHolder,
  cycleScope,
  proposalTitleById,
  lineLabelById = new Map(),
  viewerId,
}: {
  entries: BudgetEntryView[];
  asHolder: boolean;
  cycleScope: string;
  proposalTitleById: Map<string, string>;
  lineLabelById?: Map<string, string>;
  /** Whoever is looking: they can change a waiting entry they entered. */
  viewerId?: string;
}) {
  if (entries.length === 0) {
    return (
      <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
        {asHolder ? "Nothing has been recorded yet." : "You haven't added any expenses."}
      </p>
    );
  }
  return (
    <ul className="mt-2 flex flex-col gap-2">
      {entries.map(({ entry, memberName, lenderName, payment, submitterName, reversedBy }) => {
        const canEdit = viewerId !== undefined && entry.submittedBy === viewerId && entry.status === "pending";
        const canFlag = asHolder && entry.status === "confirmed" && !entry.reversesEntryId && !reversedBy;
        const canReverse = asHolder && entry.status === "confirmed" && !entry.reversesEntryId && entry.kind !== "opening_balance" && !reversedBy;
        return (
          <li key={entry.id} className={CARD}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[length:var(--text-body)] font-semibold text-[var(--text)]">{signed(entry.amount)}</span>
              <span className="text-[length:var(--text-body)] text-[var(--text)]">{entry.description}</span>
              <Tag tone={STATUS_TONE[entry.status]}>{entry.status === "pending" ? "Waiting" : entry.status === "confirmed" ? "Counted" : "Rejected"}</Tag>
              {reversedBy && <Tag tone="neutral">Reversed</Tag>}
              {entry.reversesEntryId && <Tag tone="neutral">Reversal</Tag>}
              {entry.kind === "reimbursement" && !entry.reversesEntryId && (
                <Tag tone="success">{entry.offsetId ? `Counted as ${memberName}'s contribution` : `Paid back to ${memberName}`}</Tag>
              )}
              {entry.kind === "expense" && entry.reimbursedAt && <Tag tone="success">Paid back</Tag>}
              {entry.kind === "expense" && entry.receipt === "missing" && <Tag tone="warning">Receipt missing</Tag>}
              {entry.flaggedAt && <Tag tone="danger">Flagged</Tag>}
            </div>
            <p className="mt-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
              {entry.occurredOn}
              {entry.kind === "opening_balance" && <> · opening balance</>}
              {entry.memberId !== null && memberName && entry.kind !== "payment" && <> · {entry.kind === "contribution" ? "paid in by" : "paid by"} {memberName}</>}
              {lenderName && <> · {entry.kind === "loan_repayment" ? "paid back to" : "lent by"} {lenderName}</>}
              {payment && <> · {payment.from} paid {payment.to}</>}
              {entry.submittedBy !== entry.memberId && <> · entered by {submitterName}</>}
              {entry.proposalId && proposalTitleById.get(entry.proposalId) && <> · for “{proposalTitleById.get(entry.proposalId)}”</>}
              {entry.lineId && lineLabelById.get(entry.lineId) && <> · {lineLabelById.get(entry.lineId)}</>}
              {entry.receiptNote && <> · {entry.receiptNote}</>}
            </p>
            {entry.flaggedAt && entry.flagNote && (
              <p className="mt-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">Flagged: “{entry.flagNote}”</p>
            )}
            {entry.decisionNote && (
              <p className="mt-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                {entry.status === "rejected" ? "Reason given" : "Note"}: “{entry.decisionNote}”
              </p>
            )}

            {asHolder && entry.status === "pending" && (
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <form action={confirmEntryAction}>
                  <input type="hidden" name="entryId" value={entry.id} />
                  <input type="hidden" name="cycleScope" value={cycleScope} />
                  <SubmitButton className={BUTTON_SECONDARY} pendingLabel="Confirming…">
                    Confirm
                  </SubmitButton>
                </form>
                <form action={rejectEntryAction} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="entryId" value={entry.id} />
                  <input type="hidden" name="cycleScope" value={cycleScope} />
                  <label className="flex flex-col gap-1">
                    <span className={LABEL}>Or reject — why? (optional)</span>
                    <input type="text" name="note" className={`${INPUT} w-64`} />
                  </label>
                  <SubmitButton className={BUTTON_SECONDARY} pendingLabel="Rejecting…">
                    Reject
                  </SubmitButton>
                </form>
              </div>
            )}

            {canEdit && (
              <details className="mt-2">
                <summary className="cursor-pointer text-[length:var(--text-body)] text-[var(--accent-1)]">Change it</summary>
                <form action={editEntryAction} className="mt-2 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="entryId" value={entry.id} />
                  <input type="hidden" name="cycleScope" value={cycleScope} />
                  <label className="flex flex-col gap-1">
                    <span className={LABEL}>Amount</span>
                    <input type="text" inputMode="decimal" name="amount" required defaultValue={moneyInputValue(Math.abs(entry.amount))} className={`${INPUT} w-28`} />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className={LABEL}>What was it for?</span>
                    <input type="text" name="description" required defaultValue={entry.description} className={`${INPUT} w-64`} />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className={LABEL}>Date</span>
                    <input type="date" name="occurredOn" required defaultValue={entry.occurredOn} className={`${INPUT} w-fit`} />
                  </label>
                  {entry.kind === "expense" && (
                    <label className="flex flex-col gap-1">
                      <span className={LABEL}>Receipt</span>
                      <SelectField name="receipt" defaultValue={entry.receipt ?? "have"} className={INPUT}>
                        <option value="have">I have it</option>
                        <option value="missing">It&rsquo;s missing</option>
                      </SelectField>
                    </label>
                  )}
                  <label className="flex flex-col gap-1">
                    <span className={LABEL}>Reference</span>
                    <input type="text" name="receiptNote" defaultValue={entry.receiptNote ?? ""} className={`${INPUT} w-56`} />
                  </label>
                  <SubmitButton className={BUTTON_SECONDARY} pendingLabel="Saving…">
                    Save
                  </SubmitButton>
                  <span className="basis-full text-[length:var(--text-meta)] text-[var(--text-muted)]">
                    You can change it until the budget&rsquo;s owner decides; what it said before is kept.
                  </span>
                </form>
              </details>
            )}

            {canFlag && !entry.flaggedAt && (
              <details className="mt-2">
                <summary className="cursor-pointer text-[length:var(--text-body)] text-[var(--accent-1)]">Flag it to look at again</summary>
                <form action={flagEntryAction} className="mt-2 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="entryId" value={entry.id} />
                  <input type="hidden" name="cycleScope" value={cycleScope} />
                  <label className="flex flex-col gap-1">
                    <span className={LABEL}>What needs looking at?</span>
                    <input type="text" name="note" required className={`${INPUT} w-72`} />
                  </label>
                  <SubmitButton className={BUTTON_GHOST} pendingLabel="Flagging…">
                    Flag it
                  </SubmitButton>
                  <span className="basis-full text-[length:var(--text-meta)] text-[var(--text-muted)]">It still counts. Correct it with a reversal if it&rsquo;s wrong.</span>
                </form>
              </details>
            )}
            {canFlag && entry.flaggedAt && (
              <form action={flagEntryAction} className="mt-2">
                <input type="hidden" name="entryId" value={entry.id} />
                <input type="hidden" name="cycleScope" value={cycleScope} />
                <input type="hidden" name="clear" value="1" />
                <button type="submit" className={BUTTON_GHOST}>
                  Clear the flag
                </button>
              </form>
            )}

            {canReverse && (
              <details className="mt-2">
                <summary className="cursor-pointer text-[length:var(--text-body)] text-[var(--accent-1)]">Correct this entry</summary>
                <form action={reverseEntryAction} className="mt-2 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="entryId" value={entry.id} />
                  <input type="hidden" name="cycleScope" value={cycleScope} />
                  <label className="flex flex-col gap-1">
                    <span className={LABEL}>What is being corrected?</span>
                    <input type="text" name="note" required className={`${INPUT} w-72`} />
                  </label>
                  <SubmitButton className={BUTTON_GHOST} pendingLabel="Reversing…">
                    Reverse it
                  </SubmitButton>
                  <span className="basis-full text-[length:var(--text-meta)] text-[var(--text-muted)]">
                    Entries are never edited or deleted: this adds an opposite entry that cancels it, and the original stays visible.
                  </span>
                </form>
              </details>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// Who this budget owes for things they paid for themselves (B12). The holder
// sees everyone and pays them back, in part or in full, or counts it as their
// contribution; anyone else sees only their own line.
export function OwedCard({
  owed,
  asHolder,
  cycleScope,
  budgetCycleId,
  canPayBack,
  isCommunityBudget,
}: {
  owed: Owed[];
  asHolder: boolean;
  cycleScope: string;
  budgetCycleId: string | null;
  canPayBack: boolean;
  isCommunityBudget: boolean;
}) {
  const stillOwed = owed.filter((o) => o.owed > 0);
  if (owed.length === 0) return null;
  return (
    <div className={`mt-4 ${CARD}`} id="owed">
      <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">{asHolder ? "Who is owed" : "What you're owed"}</h2>
      {asHolder && stillOwed.length === 0 && (
        <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">Everyone who paid for something has been paid back.</p>
      )}
      <ul className="mt-2 flex flex-col gap-3">
        {owed.map((o) => (
          <li key={o.memberId} className="border-t border-[var(--border)] pt-2 first:border-t-0 first:pt-0">
            <p className="text-[length:var(--text-body)] text-[var(--text)]">
              {asHolder && <span className="font-medium">{o.name}: </span>}
              {o.owed > 0 ? (
                <>
                  {asHolder ? "owed" : "You're owed"} <span className="font-semibold">{formatAmount(o.owed)}</span>
                </>
              ) : o.owed < 0 ? (
                <>paid back {formatAmount(-o.owed)} more than counts now</>
              ) : (
                <>{asHolder ? "paid back in full" : "You've been paid back in full"}</>
              )}
              <span className="text-[var(--text-muted)]">
                {" "}
                · paid for {formatAmount(o.fronted)}
                {o.paidBack > 0 && <>, {formatAmount(o.paidBack)} paid back</>}
                {o.waiting > 0 && <>, {formatAmount(o.waiting)} waiting to be confirmed</>}
              </span>
            </p>
            {asHolder && canPayBack && o.owed > 0 && (
              <form action={payBackAction} className="mt-2 flex flex-wrap items-end gap-2">
                <input type="hidden" name="budgetCycleId" value={budgetCycleId ?? ""} />
                <input type="hidden" name="cycleScope" value={cycleScope} />
                <input type="hidden" name="memberId" value={o.memberId} />
                <label className="flex flex-col gap-1">
                  <span className={LABEL}>Amount</span>
                  <input type="text" inputMode="decimal" name="amount" required defaultValue={moneyInputValue(o.owed)} className={`${INPUT} w-28`} />
                </label>
                {!isCommunityBudget && (
                  <label className="flex flex-col gap-1">
                    <span className={LABEL}>How</span>
                    <SelectField name="how" defaultValue="paid" className={INPUT}>
                      <option value="paid">Paid back</option>
                      <option value="contribution">Count it as their contribution</option>
                    </SelectField>
                  </label>
                )}
                <SubmitButton className={BUTTON_SECONDARY} pendingLabel="Saving…">
                  Record it
                </SubmitButton>
              </form>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// What an event asked of people and has had paid in, or what has been given to
// the community's own budget (docs/plans/archive/budget-funds-plan.md 3b). The totals are
// open to every member; who paid what is the owner's, and each person's own.
export function ContributionsCard({
  summary,
  isCommunityBudget,
  ledgerHolder,
  canEditAsk,
  editHref,
  canRecord,
  recordHref,
}: {
  summary: ContributionSummary;
  isCommunityBudget: boolean;
  ledgerHolder: boolean;
  /** The owner, while the budget is open. */
  canEditAsk: boolean;
  /** The edit screen owns the ask form; this card only points to it. */
  editHref?: string;
  canRecord: boolean;
  recordHref: string;
}) {
  const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
  return (
    <div className={`mt-4 ${CARD}`}>
      <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">Contributions</h2>

      {!isCommunityBudget && (
        <div className="mt-1">
          {summary.ask !== null ? (
            <p className="text-[length:var(--text-body)] text-[var(--text)]">
              Everyone is asked for about <span className="font-semibold">{formatAmount(summary.ask)}</span> — an average, not a bill: give what you can.
            </p>
          ) : (
            <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">No ask has been set for this event yet.</p>
          )}
          {canEditAsk && editHref && (
            <>
              {summary.suggestedAsk !== null && summary.expectedContributors !== null && (
                <p className="mt-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                  {summary.suggestedAsk === 0
                    ? "Income already recorded covers the plan, so nothing more is needed from members — you can still ask for something."
                    : `What is left to cover comes to about ${formatAmount(summary.suggestedAsk)} each over ${people(summary.expectedContributors)}.`}
                  {" "}You can ask for more or less, or take the ask back.
                </p>
              )}
              <p className="mt-2 text-[length:var(--text-meta)]">
                <Link href={editHref} className="text-[var(--accent-1)] underline">
                  Publish the ask from the overview
                </Link>
              </p>
            </>
          )}
        </div>
      )}

      <p className="mt-3 text-[length:var(--text-body)] text-[var(--text)]">
        {summary.paidIn === 0
          ? isCommunityBudget
            ? "Nothing has been given to the community's budget yet."
            : "Nothing has been paid in yet."
          : `${formatAmount(summary.paidIn)} ${isCommunityBudget ? "has been given by" : "paid in so far by"} ${people(summary.contributorCount)}.`}
        {!isCommunityBudget && summary.askedInTotal !== null && summary.askedInTotal > 0 && (
          <span className="text-[var(--text-muted)]"> If everyone paid the ask it would come to {formatAmount(summary.askedInTotal)}.</span>
        )}
      </p>

      <p className="mt-1 text-[length:var(--text-body)] text-[var(--text)]">
        {summary.mine.paid === 0 && summary.mine.waiting === 0
          ? "You haven't paid anything in."
          : `You've paid ${formatAmount(summary.mine.paid)}${summary.mine.waiting > 0 ? `, and ${formatAmount(summary.mine.waiting)} is waiting for the owner to confirm` : ""}.`}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {canRecord && (
          <Link href={recordHref} className={BUTTON_SECONDARY}>
            {ledgerHolder ? "Record a contribution" : "I've paid something in"}
          </Link>
        )}
        <Link href="/budget/contributions" className={BUTTON_GHOST}>
          My money
        </Link>
      </div>

      {ledgerHolder && summary.members && summary.members.length > 0 && (
        <div className="mt-3 border-t border-[var(--border)] pt-3">
          <p className={LABEL}>Who has paid</p>
          <ul className="mt-1 flex flex-col gap-0.5 text-[length:var(--text-meta)] text-[var(--text-muted)]">
            {summary.members.map((m) => (
              <li key={m.memberId}>
                {m.name}: {formatAmount(m.paid)}
                {m.waiting > 0 && <> ({formatAmount(m.waiting)} waiting)</>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// Asking the community's budget for money (docs/plans/budget-overhaul-plan.md
// B17): the event's holder asks for an amount, the shortfall suggested, and the
// community budget's holder approves or declines it. No backing.
export function FundingCard({
  outlook,
  isHolder,
  cycleScope,
  budgetCycleId,
}: {
  outlook: AllocationOutlook;
  isHolder: boolean;
  cycleScope: string;
  budgetCycleId: string;
}) {
  if (!isHolder && !outlook.open && !outlook.latest) return null;
  return (
    <div className={`mt-4 ${CARD}`}>
      <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">Funding from the community&rsquo;s budget</h2>

      {isHolder && (
        <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
          Ask the community&rsquo;s budget for what the ask and the income don&rsquo;t cover, or for any amount, saying why. Its holder approves or
          declines it.
        </p>
      )}

      {outlook.open && (
        <p className="mt-2 text-[length:var(--text-body)] text-[var(--text)]">
          A request for <span className="font-semibold">{formatAmount(outlook.open.proposal.totalAmount)}</span> is waiting for the community
          budget&rsquo;s holder.{" "}
          <Link href="/budget/fund" className="text-[var(--accent-1)] underline">
            See it in the community&rsquo;s budget
          </Link>
          .
        </p>
      )}

      {outlook.latest && !outlook.open && (
        <p className="mt-2 text-[length:var(--text-body)] text-[var(--text)]">
          {outlook.latest.status === "approved" ? (
            <>
              The last request was approved for <span className="font-semibold">{formatAmount(outlook.latest.approved ?? 0)}</span>
              {(outlook.latest.approved ?? 0) < outlook.latest.requested && <> of {formatAmount(outlook.latest.requested)} asked, so the rest has to come from the ask or elsewhere</>}.
            </>
          ) : (
            <>The last request for {formatAmount(outlook.latest.requested)} was declined{outlook.latest.note && <>: “{outlook.latest.note}”</>}.</>
          )}
        </p>
      )}

      {isHolder && (
        <>
          {outlook.askedInTotal === null ? (
            <p className="mt-2 text-[length:var(--text-meta)] text-[var(--text-muted)]">
              The plan comes to {formatAmount(outlook.planTotal)}. Publish an ask to see what it leaves uncovered.
            </p>
          ) : (
            <p className="mt-2 text-[length:var(--text-meta)] text-[var(--text-muted)]">
              Plan {formatAmount(outlook.planTotal)} − asked of members {formatAmount(outlook.askedInTotal)} − income {formatAmount(outlook.income)}
              {outlook.allocated > 0 && <> − already allocated {formatAmount(outlook.allocated)}</>} ={" "}
              <span className="font-semibold text-[var(--text)]">{formatAmount(outlook.shortfall)}</span> still uncovered.
            </p>
          )}
          {outlook.canRequest ? (
            <form action={requestEventAllocationAction} className="mt-3 flex flex-wrap items-end gap-3">
              <input type="hidden" name="budgetCycleId" value={budgetCycleId} />
              <input type="hidden" name="cycleScope" value={cycleScope} />
              <label className="space-y-1">
                <span className={LABEL}>Amount</span>
                <input
                  type="text"
                  inputMode="decimal"
                  name="amount"
                  required
                  defaultValue={outlook.shortfall > 0 ? moneyInputValue(outlook.shortfall) : ""}
                  className={`${INPUT} block w-32`}
                />
              </label>
              <label className="min-w-[220px] flex-1 space-y-1">
                <span className={LABEL}>Why (optional)</span>
                <input type="text" name="note" maxLength={500} className={`${INPUT} block w-full`} />
              </label>
              <SubmitButton className={BUTTON_SECONDARY} pendingLabel="Asking…">
                Ask the community&rsquo;s budget
              </SubmitButton>
            </form>
          ) : (
            !outlook.open && outlook.reason && <p className="mt-2 text-[length:var(--text-body)] text-[var(--text-muted)]">{outlook.reason}</p>
          )}
        </>
      )}
    </div>
  );
}

// Closing an event's books (D7, D14). A surplus returns to the community's budget;
// an overspend is never absorbed, and becomes a proposal the community decides.
export function SettlementCard({
  state,
  cycleScope,
  budgetCycleId,
}: {
  state: SettlementState;
  cycleScope: string;
  budgetCycleId: string;
}) {
  return (
    <div className={`mt-6 ${CARD}`}>
      <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">Settling this budget</h2>

      {state.settled && (
        <p className="mt-1 text-[length:var(--text-body)] text-[var(--success)]">
          Settled — this budget&rsquo;s books are closed
          {state.unrecovered > 0 ? (
            <span className="text-[var(--text)]">
              , with an overspend of {formatAmount(state.unrecovered)} that the community&rsquo;s budget did not cover. It stays on the books as unrecovered.
            </span>
          ) : (
            "."
          )}{" "}
          <span className="text-[var(--text-muted)]">Closing the event won&rsquo;t warn about it.</span>
        </p>
      )}

      {!state.settled && state.awaiting && (
        <p className="mt-1 text-[length:var(--text-body)] text-[var(--text)]">
          This event overspent by <span className="font-semibold">{formatAmount(state.awaiting.amount)}</span>. The community&rsquo;s budget has been asked to cover
          it, and the books stay open until it decides.{" "}
          <Link href="/budget/fund" className="text-[var(--accent-1)] underline">
            See the request
          </Link>
          .
        </p>
      )}

      {!state.settled && !state.awaiting && state.canSettle && (
        <form action={settleEventBudgetAction} className="mt-1">
          <input type="hidden" name="budgetCycleId" value={budgetCycleId} />
          <input type="hidden" name="cycleScope" value={cycleScope} />
          <p className="mb-2 text-[length:var(--text-body)] text-[var(--text-muted)]">
            Settling closes this budget&rsquo;s books: it stops taking proposals and entries, and closing the event won&rsquo;t warn about it.{" "}
            {state.balance > 0
              ? `It holds ${formatAmount(state.balance)}, which returns to the community's budget.`
              : state.balance < 0
                ? `It is overspent by ${formatAmount(-state.balance)}, so the community will be asked whether to cover it — the books stay open until it decides.`
                : "Nothing is left over."}
          </p>
          <SubmitButton className={BUTTON_SECONDARY} pendingLabel="Settling…">
            Settle this budget
          </SubmitButton>
        </form>
      )}

      {!state.settled && !state.awaiting && !state.canSettle && (
        <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
          Not settled yet. The budget&rsquo;s owner settles it, or, once the event has closed, the community budget&rsquo;s owner can.
        </p>
      )}
    </div>
  );
}

// Loans (docs/plans/budget-overhaul-plan.md B7): what this event borrowed for
// its projects, what the community still owes its lenders, and for the holder
// the forms to record a loan coming in or a repayment going out. Who lent what
// is shown only to a holder and, for their own loans, the lender.
export function LoansCard({
  loans,
  borrowedHere,
  isHolder,
  cycleScope,
  budgetCycleId,
  members,
  projects,
  payoffLines,
  today,
}: {
  loans: CommunityLoans;
  borrowedHere: number;
  isHolder: boolean;
  cycleScope: string;
  budgetCycleId: string;
  members: { id: string; name: string }[];
  /** Approved projects with a loan share, to tie a loan to. */
  projects: { id: string; title: string; toBorrow: number }[];
  /** The event's loan payoff lines, to tie a repayment to. */
  payoffLines: { id: string; label: string }[];
  today: string;
}) {
  const owing = loans.lenders.filter((l) => l.outstanding > 0);
  if (borrowedHere === 0 && loans.outstanding === 0 && !(isHolder && projects.length > 0)) return null;
  const lenderValue = (l: { lenderMemberId: string | null; lenderName: string | null }) =>
    l.lenderMemberId ? `m:${l.lenderMemberId}` : `n:${l.lenderName ?? ""}`;
  return (
    <div className={`mt-4 ${CARD}`}>
      <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">Loans</h2>
      <p className="mt-1 text-[length:var(--text-body)] text-[var(--text)]">
        {borrowedHere > 0 ? <>This event has borrowed {formatAmount(borrowedHere)} for its projects. </> : null}
        {loans.outstanding > 0 ? (
          <>
            The community still owes its lenders {formatAmount(loans.outstanding)}
            {loans.carried > 0 && loans.carried < loans.outstanding && <>, {formatAmount(loans.carried)} of it from events already settled</>}.
          </>
        ) : (
          <>The community owes no one.</>
        )}
      </p>
      {owing.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-[length:var(--text-body)] text-[var(--text)]">
          {owing.map((l) => (
            <li key={lenderValue(l)}>
              {l.name}: {formatAmount(l.outstanding)} still owed <span className="text-[var(--text-muted)]">(lent {formatAmount(l.lent)})</span>
            </li>
          ))}
        </ul>
      )}

      {isHolder && (
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <form action={recordLoanAction} className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[var(--border)] p-3">
            <input type="hidden" name="budgetCycleId" value={budgetCycleId} />
            <input type="hidden" name="cycleScope" value={cycleScope} />
            <p className="text-[length:var(--text-body)] font-medium text-[var(--text)]">Money lent to the event</p>
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Amount</span>
              <input type="text" inputMode="decimal" name="amount" required className={`${INPUT} w-32`} />
            </label>
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Lent by a member</span>
              <SelectField name="lenderMemberId" defaultValue="" className={INPUT}>
                <option value="">Someone outside the community</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </SelectField>
            </label>
            <label className="flex flex-col gap-1">
              <span className={LABEL}>…or their name</span>
              <input type="text" name="lenderName" maxLength={120} className={INPUT} />
            </label>
            {projects.length > 0 && (
              <label className="flex flex-col gap-1">
                <span className={LABEL}>For the project</span>
                <SelectField name="proposalId" defaultValue={projects[0].id} className={INPUT}>
                  <option value="">No project</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title} ({formatAmount(p.toBorrow)} to borrow)
                    </option>
                  ))}
                </SelectField>
              </label>
            )}
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Date</span>
              <input type="date" name="occurredOn" required defaultValue={today} className={`${INPUT} w-40`} />
            </label>
            <SubmitButton className={`${BUTTON_SECONDARY} w-fit`} pendingLabel="Saving…">
              Record the loan
            </SubmitButton>
          </form>

          {owing.length > 0 && (
            <form action={recordLoanAction} className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[var(--border)] p-3">
              <input type="hidden" name="budgetCycleId" value={budgetCycleId} />
              <input type="hidden" name="cycleScope" value={cycleScope} />
              <input type="hidden" name="repayment" value="1" />
              <p className="text-[length:var(--text-body)] font-medium text-[var(--text)]">Paying a lender back</p>
              <RepaymentLenderFields owing={owing} lenderValue={lenderValue} />
              <label className="flex flex-col gap-1">
                <span className={LABEL}>Amount</span>
                <input type="text" inputMode="decimal" name="amount" required className={`${INPUT} w-32`} />
              </label>
              {payoffLines.length > 0 && (
                <label className="flex flex-col gap-1">
                  <span className={LABEL}>Against the line</span>
                  <SelectField name="lineId" defaultValue={payoffLines[0].id} className={INPUT}>
                    <option value="">No line</option>
                    {payoffLines.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.label}
                      </option>
                    ))}
                  </SelectField>
                </label>
              )}
              <label className="flex flex-col gap-1">
                <span className={LABEL}>Date</span>
                <input type="date" name="occurredOn" required defaultValue={today} className={`${INPUT} w-40`} />
              </label>
              <SubmitButton className={`${BUTTON_SECONDARY} w-fit`} pendingLabel="Saving…">
                Record the repayment
              </SubmitButton>
            </form>
          )}
        </div>
      )}
    </div>
  );
}

// A repayment names its lender the way the ledger stores one: a member's id, or
// the name of someone outside. One select, split into the two hidden fields.
function RepaymentLenderFields({
  owing,
  lenderValue,
}: {
  owing: CommunityLoans["lenders"];
  lenderValue: (l: { lenderMemberId: string | null; lenderName: string | null }) => string;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className={LABEL}>Lender</span>
      <SelectField name="lender" defaultValue={lenderValue(owing[0])} className={INPUT}>
        {owing.map((l) => (
          <option key={lenderValue(l)} value={lenderValue(l)}>
            {l.name} ({formatAmount(l.outstanding)} owed)
          </option>
        ))}
      </SelectField>
    </label>
  );
}
