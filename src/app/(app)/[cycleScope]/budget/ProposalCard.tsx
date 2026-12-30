import Link from "next/link";
import type { BudgetLineItem, BudgetProposalView } from "@/lib/budget";
import { BUTTON_GHOST, BUTTON_PRIMARY, BUTTON_SECONDARY, CARD, INPUT, LABEL, Tag } from "@/components/ui/kit";
import CloseDialogWhenDone from "@/components/ui/CloseDialogWhenDone";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { Field } from "@/components/ui/Form";
import Modal from "@/components/ui/Modal";
import { SubmitButton } from "@/components/ui/SubmitButton";
import {
  approveBudgetProposalAction,
  closeBudgetProposalAction,
  declineBudgetProposalAction,
  setLoanShareAction,
  supportBudgetProposalAction,
  withdrawBudgetProposalAction,
} from "./actions";
import { formatAmount, formatLineItemDetail } from "./format";
import { moneyInputValue } from "@/lib/money";
import { budgetPath } from "./paths";

// One proposal (an event's are projects, B6), whatever its state: who made it
// and what it asks for, how many would like it, its loan share (B7), and the
// controls each person gets. Counts are everyone's; the names behind them arrive only for the
// proposer and the budget's owner (listBudgetProposalViews decides that), so
// this component never has to.
export default function ProposalCard({
  view,
  cycleScope,
  proposerName,
  branches,
  attendeeCount,
  viewerId,
  isHolder,
  takingPart,
  inEvent,
  fromEarlierRound,
  spent,
  fundAvailable,
}: {
  view: BudgetProposalView;
  cycleScope: string;
  proposerName: string;
  branches: { id: string; name: string }[];
  attendeeCount: number | null;
  viewerId: string;
  /** Owns this budget, so may approve and decline. */
  isHolder: boolean;
  /** The budget is open: an event's still running, or the community's own. */
  takingPart: boolean;
  /** An event's budget, so per-attendee items make sense. */
  inEvent: boolean;
  /** A community proposal carried over from before there were no rounds. */
  fromEarlierRound: boolean;
  /** What has been spent against it, once it is approved. */
  spent?: number;
  /** What the community's budget has free, for the holder deciding a request that moves money out of it. */
  fundAvailable?: number;
}) {
  const { proposal, backing, supporterCount, iSupport, supporters, eventName } = view;
  const isEventKind = proposal.kind !== "spending";
  const items = proposal.lineItems as BudgetLineItem[];
  const mine = proposal.submittedBy === viewerId;
  const isOpen = proposal.status === "open";
  const branchName = branches.find((b) => b.id === proposal.branchId)?.name;
  const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
  // An event's project can be part funded by a loan (B7).
  const isProject = inEvent && !isEventKind;
  const loanBase = proposal.status === "open" ? proposal.totalAmount : (proposal.approvedAmount ?? proposal.totalAmount);
  const borrowed = Math.round((loanBase * proposal.loanBp) / 10000);
  const canSetLoan = isProject && isHolder && takingPart && (proposal.status === "open" || proposal.status === "approved");

  return (
    <div className={CARD}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
          {proposerName}
          {branchName && <> · {branchName}</>} · {formatAmount(proposal.totalAmount)} asked
          {fromEarlierRound && <> · from an earlier round</>}
        </p>
        {proposal.kind === "event_allocation" && <Tag tone="accent">Funding request</Tag>}
        {proposal.kind === "event_deficit" && <Tag tone="warning">Overspend</Tag>}
        {proposal.status === "approved" && <Tag tone="success">Approved</Tag>}
        {proposal.status === "declined" && <Tag tone="danger">Declined</Tag>}
        {proposal.status === "closed" && <Tag tone="neutral">Closed</Tag>}
        {proposal.status === "withdrawn" && <Tag tone="neutral">Withdrawn</Tag>}
      </div>
      {/* h3: the projects screen's sections are h2s, so a proposal in a list is one level down. */}
      <h3 className="mt-1 text-[length:var(--text-heading)] font-medium text-[var(--text)]">
        {proposal.title}
        {isEventKind && proposal.eventCycleId && (
          <>
            {" "}
            <Link href={`/${proposal.eventCycleId}/budget`} className="text-[length:var(--text-meta)] font-normal text-[var(--accent-1)] hover:underline">
              {eventName ?? "the event"}&rsquo;s budget
            </Link>
          </>
        )}
      </h3>
      {proposal.description && <p className="mt-1 text-[length:var(--text-body)] text-[var(--text)]">{proposal.description}</p>}
      <ul className="mt-1.5 flex flex-col gap-0.5 text-[length:var(--text-body)] text-[var(--text-muted)]">
        {items.map((it, i) => (
          <li key={i}>
            {it.label}: {formatLineItemDetail(it, attendeeCount)}
            {it.branchId && it.branchId !== proposal.branchId && <> · {branches.find((b) => b.id === it.branchId)?.name ?? "—"}</>}
          </li>
        ))}
      </ul>

      {proposal.status === "approved" && (
        <p className="mt-2 text-[length:var(--text-body)] text-[var(--text)]">
          {isEventKind ? "Approved and moved into the event's budget: " : "Approved for "}
          {formatAmount(proposal.approvedAmount ?? 0)}
          {proposal.approvedAmount !== null && proposal.approvedAmount < proposal.totalAmount && <> of {formatAmount(proposal.totalAmount)} asked</>}.
          {proposal.decisionNote && <span className="text-[var(--text-muted)]"> “{proposal.decisionNote}”</span>}
        </p>
      )}
      {(proposal.status === "approved" || proposal.status === "closed") && spent !== undefined && !isEventKind && (
        <p className="mt-1 text-[length:var(--text-body)] text-[var(--text)]">
          Spent {formatAmount(spent)} of {formatAmount(proposal.approvedAmount ?? 0)} approved
          {proposal.status === "closed" && <span className="text-[var(--text-muted)]"> — closed, so what was left is free again</span>}
          {proposal.status === "approved" && spent > (proposal.approvedAmount ?? 0) && (
            <span className="text-[var(--danger)]"> — over what was approved</span>
          )}
        </p>
      )}
      {isProject && proposal.loanBp > 0 && (proposal.status === "open" || proposal.status === "approved" || proposal.status === "closed") && (
        <p className="mt-1 text-[length:var(--text-body)] text-[var(--text)]">
          {proposal.loanBp / 100}% funded by a loan: {formatAmount(borrowed)} borrowed, {formatAmount(loanBase - borrowed)} counts towards the
          ask. A later event pays the loan back.
        </p>
      )}
      {canSetLoan && (
        <div className="mt-2">
          <Modal
            trigger={proposal.loanBp > 0 ? "Change the loan share" : "Fund part of it with a loan"}
            triggerClassName={BUTTON_GHOST}
            title={proposal.loanBp > 0 ? "Change the loan share" : "Fund part of it with a loan"}
            description="For a big project, so its cost is spread over two years: only the rest counts towards the ask, and the next event pays the loan back."
          >
            <form action={setLoanShareAction} className="flex flex-wrap items-end gap-2">
              <CloseDialogWhenDone />
              <input type="hidden" name="proposalId" value={proposal.id} />
              <input type="hidden" name="cycleScope" value={cycleScope} />
              <label className="flex flex-col gap-1">
                <span className={LABEL}>Share borrowed, in %</span>
                <input
                  type="number"
                  name="loanPercent"
                  min={0}
                  max={100}
                  step="0.01"
                  defaultValue={proposal.loanBp / 100}
                  className={`${INPUT} w-28`}
                />
              </label>
              <SubmitButton className={BUTTON_SECONDARY} pendingLabel="Saving…">
                Save
              </SubmitButton>
            </form>
          </Modal>
        </div>
      )}
      {proposal.status === "approved" && isHolder && !isEventKind && (
        <div className="mt-2">
          <ConfirmDialog
            trigger="Close this proposal"
            triggerClassName={BUTTON_SECONDARY}
            title={`Close “${proposal.title}”?`}
            confirmLabel="Close proposal"
            action={closeBudgetProposalAction}
            fields={{ proposalId: proposal.id, cycleScope }}
          >
            For when it has been spent, or won&rsquo;t be. Whatever is left of what was approved is free again.
          </ConfirmDialog>
        </div>
      )}
      {proposal.status === "declined" && proposal.decisionNote && (
        <p className="mt-2 text-[length:var(--text-body)] text-[var(--text-muted)]">Reason given: “{proposal.decisionNote}”</p>
      )}

      {isOpen && (
        <div className="mt-2 border-t border-[var(--border)] pt-2">
          {!isEventKind && (
            <p className="text-[length:var(--text-body)] text-[var(--text)]">
              {people(backing.backers)} would like this
              {supporterCount > 0 && <span className="text-[var(--text-muted)]"> (the proposer and {people(supporterCount)} more)</span>}.
            </p>
          )}
          {!isEventKind && supporters && supporters.length > 0 && (
            <p className="mt-0.5 text-[length:var(--text-meta)] text-[var(--text-muted)]">Supported by {supporters.join(", ")}.</p>
          )}

          <div className="mt-2 flex flex-wrap items-center gap-2">
            {takingPart && !mine && !isEventKind && (
              <form action={supportBudgetProposalAction}>
                <input type="hidden" name="proposalId" value={proposal.id} />
                <input type="hidden" name="cycleScope" value={cycleScope} />
                <input type="hidden" name="supporting" value={iSupport ? "false" : "true"} />
                <button type="submit" className={iSupport ? BUTTON_SECONDARY : BUTTON_PRIMARY}>
                  {iSupport ? "I no longer want this" : "I'd like this"}
                </button>
              </form>
            )}
            {mine && !isEventKind && (
              <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">You proposed it, so you count as wanting it.</span>
            )}
            {takingPart && mine && (
              <>
                {!isEventKind && (
                  <Link href={`${budgetPath(cycleScope)}/projects/${proposal.id}/edit`} className={BUTTON_SECONDARY}>
                    Edit
                  </Link>
                )}
                <ConfirmDialog
                  trigger="Withdraw"
                  triggerClassName={BUTTON_GHOST}
                  title={`Withdraw “${proposal.title}”?`}
                  confirmLabel="Withdraw proposal"
                  action={withdrawBudgetProposalAction}
                  fields={{ proposalId: proposal.id, cycleScope }}
                >
                  Nobody can support or approve it any more. You can propose it again.
                </ConfirmDialog>
              </>
            )}
          </div>

          {takingPart && isHolder && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Modal
                trigger="Approve"
                triggerClassName={BUTTON_SECONDARY}
                title={`Approve “${proposal.title}”`}
                description={
                  isEventKind && fundAvailable !== undefined
                    ? `This moves the money out of the community's budget now. It has ${formatAmount(fundAvailable)} free${
                        proposal.totalAmount > fundAvailable ? ". Approving more than that is allowed, but leaves it overdrawn" : ""
                      }.`
                    : undefined
                }
              >
                <form action={approveBudgetProposalAction} className="flex flex-col gap-4">
                  <CloseDialogWhenDone />
                  <input type="hidden" name="proposalId" value={proposal.id} />
                  <input type="hidden" name="cycleScope" value={cycleScope} />
                  <Field
                    id={`approve-amount-${proposal.id}`}
                    label={isEventKind ? "Amount to move" : "Amount"}
                    hint={`${formatAmount(proposal.totalAmount)} was asked for.`}
                  >
                    <input
                      type="text"
                      inputMode="decimal"
                      name="amount"
                      defaultValue={moneyInputValue(proposal.totalAmount)}
                      className={`${INPUT} w-32`}
                    />
                  </Field>
                  <Field id={`approve-note-${proposal.id}`} label="Note" optional>
                    <input type="text" name="note" className={INPUT} />
                  </Field>
                  <SubmitButton className={`${BUTTON_PRIMARY} w-fit`} pendingLabel="Approving…">
                    {isEventKind ? "Approve and move the money" : "Approve"}
                  </SubmitButton>
                </form>
              </Modal>
              <Modal trigger="Decline" triggerClassName={BUTTON_SECONDARY} title={`Decline “${proposal.title}”`}>
                <form action={declineBudgetProposalAction} className="flex flex-col gap-4">
                  <CloseDialogWhenDone />
                  <input type="hidden" name="proposalId" value={proposal.id} />
                  <input type="hidden" name="cycleScope" value={cycleScope} />
                  <Field id={`decline-note-${proposal.id}`} label="Why?" hint="Shown on the proposal, so whoever proposed it understands.">
                    <input type="text" name="note" required className={INPUT} />
                  </Field>
                  <SubmitButton className={`${BUTTON_PRIMARY} w-fit`} pendingLabel="Declining…">
                    Decline
                  </SubmitButton>
                </form>
              </Modal>
            </div>
          )}
        </div>
      )}
      {!isOpen && !isEventKind && supporterCount > 0 && (
        <p className="mt-2 text-[length:var(--text-meta)] text-[var(--text-muted)]">
          {people(supporterCount + 1)} wanted it.
        </p>
      )}
    </div>
  );
}
