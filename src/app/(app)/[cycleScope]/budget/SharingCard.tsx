import type { SharedBalances } from "@/lib/budget";
import { BUTTON_GHOST, BUTTON_PRIMARY, BUTTON_SECONDARY, CARD, INPUT, LABEL, Tag } from "@/components/ui/kit";
import CloseDialogWhenDone from "@/components/ui/CloseDialogWhenDone";
import Modal from "@/components/ui/Modal";
import SelectField from "@/components/ui/SelectField";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { moneyInputValue } from "@/lib/money";
import { decidePaymentAction, recordPaymentAction, setBudgetModeAction, setOptOutAction, setSharerAction } from "./actions";
import { formatAmount } from "./format";

const HEADING = "text-[length:var(--text-title)] font-semibold text-[var(--text)]";
const SUBHEADING = "text-[length:var(--text-heading)] font-semibold text-[var(--text)]";
const BODY = "text-[length:var(--text-body)] text-[var(--text)]";
const META = "text-[length:var(--text-meta)] text-[var(--text-muted)]";

// How an event is paid for (docs/plans/budget-overhaul-plan.md §6), chosen by
// the holder while nothing is entered.
export function ModeCard({
  mode,
  cycleScope,
  budgetCycleId,
  hasAsk,
}: {
  mode: "pooled" | "shared";
  cycleScope: string;
  budgetCycleId: string;
  hasAsk: boolean;
}) {
  return (
    <div className={`mt-5 ${CARD}`}>
      <h2 className={HEADING}>How is this event paid for?</h2>
      <p className={`mt-1 ${BODY}`}>
        {mode === "pooled"
          ? "Pooled: people contribute towards an average you ask for, and the event's account pays."
          : "Shared: there's no ask. Everything spent is split among the people coming, and they settle up with whoever paid."}
      </p>
      <p className={`mt-1 ${META}`}>
        {mode === "pooled"
          ? "In a shared budget, everyone sharing sees every expense and who owes whom: splitting in private can't work."
          : "Everyone sharing sees every expense and who owes whom."}{" "}
        You can change this until the first entry is made.
      </p>
      <form action={setBudgetModeAction} className="mt-3">
        <input type="hidden" name="budgetCycleId" value={budgetCycleId} />
        <input type="hidden" name="cycleScope" value={cycleScope} />
        <input type="hidden" name="mode" value={mode === "pooled" ? "shared" : "pooled"} />
        {mode === "pooled" && hasAsk ? (
          <p className={META}>Take the published ask back first to share the costs instead.</p>
        ) : (
          <SubmitButton className={BUTTON_SECONDARY} pendingLabel="Saving…">
            {mode === "pooled" ? "Split the costs among the people coming instead" : "Pool contributions instead"}
          </SubmitButton>
        )}
      </form>
    </div>
  );
}

function money(n: number) {
  return formatAmount(Math.abs(n));
}

// A shared budget's overview (§6): what was spent and split, where the viewer
// stands, the payments that would settle everyone, and the controls each
// person gets. Everything here is already filtered by getSharedBalances.
export default function SharingCard({
  shared,
  cycleScope,
  viewerId,
  members,
  canEdit,
  today,
}: {
  shared: SharedBalances;
  cycleScope: string;
  viewerId: string;
  /** Every member, for the holder adding someone to the split. */
  members: { id: string; name: string }[];
  /** The books are open. */
  canEdit: boolean;
  today: string;
}) {
  const { names } = shared;
  const me = `m:${viewerId}`;
  const sharing = shared.sharers.some((s) => s.memberId === viewerId);
  const hidden = (
    <>
      <input type="hidden" name="budgetCycleId" value={shared.budgetCycleId} />
      <input type="hidden" name="cycleScope" value={cycleScope} />
    </>
  );

  if (!shared.canSee) {
    return (
      <div id="sharing" className={`mt-5 ${CARD}`}>
        <h2 className={HEADING}>Shared costs</h2>
        <p className={`mt-1 ${BODY}`}>
          {formatAmount(shared.total)} spent so far, split among the people coming. Only they see who owes whom.
        </p>
      </div>
    );
  }

  // Who may act on a suggested payment, and how.
  const canPay = (from: string) =>
    from === me || (from === "pot" && shared.isHolder) || (from === "fund" && shared.isFundHolder);
  const canReceive = (to: string) => to === me || (to === "pot" && shared.isHolder) || (to === "fund" && shared.isFundHolder);
  const optedOutOf = (ids: string[]) => ids.includes(viewerId);
  const unplanned = shared.items.filter((i) => i.lineId === null && i.amount > 0);
  const perHead = shared.sharers.length > 0 ? Math.ceil(shared.total / shared.sharers.length) : null;
  const notSharing = members.filter((m) => !shared.sharers.some((s) => s.memberId === m.id));
  const canOptOut = canEdit && sharing && (shared.lines.length > 0 || unplanned.length > 0);
  const canManageSharers = canEdit && shared.isHolder;
  const canRecord = sharing || shared.isHolder || Boolean(shared.mine);

  return (
    <div id="sharing" className={`mt-5 ${CARD}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className={HEADING}>Shared costs</h2>
        <Tag>Shared</Tag>
        {shared.settled && <Tag tone="success">Books closed</Tag>}
      </div>
      <p className={`mt-1 ${BODY}`}>
        <span className="font-semibold">{formatAmount(shared.total)}</span> spent, split among {shared.sharers.length}{" "}
        {shared.sharers.length === 1 ? "person" : "people"}
        {perHead !== null && <> — about {formatAmount(perHead)} each before opt-outs</>}.
      </p>

      {shared.mine && (
        <p className={`mt-2 ${BODY}`}>
          {shared.mine.balance > 0 ? (
            <>
              You&rsquo;re owed <span className="font-semibold">{money(shared.mine.balance)}</span>.
            </>
          ) : shared.mine.balance < 0 ? (
            <>
              You owe <span className="font-semibold">{money(shared.mine.balance)}</span>.
            </>
          ) : (
            <>You&rsquo;re square.</>
          )}{" "}
          <span className={META}>
            You paid {formatAmount(shared.mine.paid)}; your share is {formatAmount(shared.mine.share)}
            {settledText(shared.mine) && <>; settling up, you&rsquo;ve {settledText(shared.mine)}</>}
            .
          </span>
        </p>
      )}

      {shared.pending.length > 0 && (
        <div className="mt-3">
          <p className={LABEL}>Payments waiting to be confirmed</p>
          <ul className="mt-1 space-y-2">
            {shared.pending.map((p) => (
              <li key={p.entryId} className="flex flex-wrap items-center gap-2">
                <span className={BODY}>
                  {names[p.from]} paid {names[p.to]} {formatAmount(p.amount)} on {p.occurredOn}
                </span>
                {p.canConfirm ? (
                  <>
                    <form action={decidePaymentAction}>
                      {hidden}
                      <input type="hidden" name="entryId" value={p.entryId} />
                      <input type="hidden" name="decision" value="confirm" />
                      <SubmitButton className={BUTTON_PRIMARY} pendingLabel="Confirming…">
                        It arrived
                      </SubmitButton>
                    </form>
                    <form action={decidePaymentAction}>
                      {hidden}
                      <input type="hidden" name="entryId" value={p.entryId} />
                      <input type="hidden" name="decision" value="reject" />
                      <SubmitButton className={BUTTON_GHOST} pendingLabel="Saving…">
                        It didn&rsquo;t
                      </SubmitButton>
                    </form>
                  </>
                ) : (
                  <span className={META}>waiting for {names[p.to]}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-3">
        <p className={LABEL}>To settle up</p>
        {shared.suggestions.length === 0 ? (
          <p className={`mt-1 ${BODY}`}>Everyone is square.</p>
        ) : (
          <ul className="mt-1 space-y-2">
            {shared.suggestions.map((s) => (
              <li key={`${s.from}-${s.to}`} className="flex flex-wrap items-center gap-2">
                <span className={BODY}>
                  {names[s.from]} pays {names[s.to]} <span className="font-semibold">{formatAmount(s.amount)}</span>
                </span>
                {(canPay(s.from) || canReceive(s.to)) && (
                  <form action={recordPaymentAction}>
                    {hidden}
                    <input type="hidden" name="from" value={s.from} />
                    <input type="hidden" name="to" value={s.to} />
                    <input type="hidden" name="amount" value={moneyInputValue(s.amount)} />
                    <input type="hidden" name="occurredOn" value={today} />
                    <SubmitButton className={BUTTON_SECONDARY} pendingLabel="Saving…">
                      {canReceive(s.to) && !canPay(s.from) ? "I got this" : s.from === "fund" ? "Pay from the community's budget" : "I paid this"}
                    </SubmitButton>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className={`mt-1 ${META}`}>
          The fewest payments that square everyone. A payment counts once whoever was paid says it arrived.
          {shared.settled && " The books are closed, so what the event's account was owed is now owed to the community's budget."}
        </p>
      </div>

      {/* Read-only, so it is simply shown: there is nothing to open it for. */}
      <div className="mt-4">
        <h3 className={SUBHEADING}>Everyone&rsquo;s balance</h3>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[32rem] text-left text-[length:var(--text-body)]">
            <thead className={META}>
              <tr>
                <th scope="col" className="py-1 font-normal">
                  Who
                </th>
                <th scope="col" className="py-1 font-normal">
                  Paid
                </th>
                <th scope="col" className="py-1 font-normal">
                  Share
                </th>
                <th scope="col" className="py-1 font-normal">
                  Settling up
                </th>
                <th scope="col" className="py-1 font-normal">
                  Balance
                </th>
              </tr>
            </thead>
            <tbody className="text-[var(--text)]">
              {shared.parties.map((p) => (
                <tr key={p.key} className="border-t border-[var(--border)]">
                  <td className="py-1">
                    {p.name}
                    {p.kind === "member" && !p.sharing && <span className={META}> (not sharing)</span>}
                  </td>
                  <td className="py-1">{formatAmount(p.paid)}</td>
                  <td className="py-1">{formatAmount(p.share)}</td>
                  <td className="py-1">{settledText(p) || "—"}</td>
                  <td className="py-1 font-semibold">
                    {p.balance === 0 ? "square" : p.balance > 0 ? `owed ${money(p.balance)}` : `owes ${money(p.balance)}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {(canOptOut || canManageSharers || canRecord) && (
      <div className="mt-4 flex flex-wrap gap-2 border-t border-[var(--border)] pt-4">
        {canOptOut && (
          <Modal
            trigger="What I didn’t have"
            triggerClassName={BUTTON_SECONDARY}
            title="What I didn’t have"
            description="Leave yourself out of a line or an expense, and it’s split among the others."
          >
            <ul className="space-y-1">
              {[
                ...shared.lines.map((l) => ({ target: `line:${l.lineId}`, label: l.label, out: optedOutOf(l.optedOut) })),
                ...unplanned.map((i) => ({ target: `entry:${i.entryId}`, label: `${i.label} (${formatAmount(i.amount)}, ${i.occurredOn})`, out: optedOutOf(i.optedOut) })),
              ].map((t) => (
                <li key={t.target} className="flex flex-wrap items-center gap-2">
                  <span className={BODY}>
                    {t.label}
                    {t.out && <span className={META}> — you&rsquo;re out</span>}
                  </span>
                  <form action={setOptOutAction}>
                    {hidden}
                    <input type="hidden" name="target" value={t.target} />
                    <input type="hidden" name="out" value={t.out ? "0" : "1"} />
                    <SubmitButton className={BUTTON_GHOST} pendingLabel="Saving…">
                      {t.out ? "Count me in" : "I didn't have this"}
                    </SubmitButton>
                  </form>
                </li>
              ))}
            </ul>
          </Modal>
        )}

        {canManageSharers && (
          <Modal
            trigger="Who shares"
            triggerClassName={BUTTON_SECONDARY}
            title="Who shares, and opt-outs"
            description={`Everyone marked coming shares, unless you take them out here. Sharing: ${shared.sharers.map((s) => s.name).join(", ") || "nobody yet"}.`}
          >
            <div className="flex flex-wrap gap-2">
              {shared.sharers.map((s) => (
                <form key={s.memberId} action={setSharerAction}>
                  {hidden}
                  <input type="hidden" name="memberId" value={s.memberId} />
                  <input type="hidden" name="sharing" value="0" />
                  <SubmitButton className={BUTTON_GHOST} pendingLabel="Saving…">
                    Take {s.name} out
                  </SubmitButton>
                </form>
              ))}
            </div>
            {notSharing.length > 0 && (
              <form action={setSharerAction} className="flex flex-wrap items-end gap-2">
                {hidden}
                <input type="hidden" name="sharing" value="1" />
                <label className="flex flex-col gap-1">
                  <span className={LABEL}>Add someone</span>
                  <SelectField name="memberId" defaultValue={notSharing[0].id} className={INPUT}>
                    {notSharing.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </SelectField>
                </label>
                <SubmitButton className={BUTTON_SECONDARY} pendingLabel="Saving…">
                  Add
                </SubmitButton>
              </form>
            )}
            {(shared.lines.length > 0 || unplanned.length > 0) && shared.sharers.length > 0 && (
              <form action={setOptOutAction} className="flex flex-wrap items-end gap-2">
                {hidden}
                <input type="hidden" name="out" value="1" />
                <label className="flex flex-col gap-1">
                  <span className={LABEL}>Leave out</span>
                  <SelectField name="memberId" defaultValue={shared.sharers[0].memberId} className={INPUT}>
                    {shared.sharers.map((s) => (
                      <option key={s.memberId} value={s.memberId}>
                        {s.name}
                      </option>
                    ))}
                  </SelectField>
                </label>
                <label className="flex flex-col gap-1">
                  <span className={LABEL}>of</span>
                  <SelectField name="target" defaultValue="" className={INPUT}>
                    {shared.lines.map((l) => (
                      <option key={l.lineId} value={`line:${l.lineId}`}>
                        {l.label}
                      </option>
                    ))}
                    {unplanned.map((i) => (
                      <option key={i.entryId} value={`entry:${i.entryId}`}>
                        {i.label} ({formatAmount(i.amount)})
                      </option>
                    ))}
                  </SelectField>
                </label>
                <SubmitButton className={BUTTON_SECONDARY} pendingLabel="Saving…">
                  Leave them out
                </SubmitButton>
              </form>
            )}
          </Modal>
        )}

        {canRecord && (
          <Modal trigger="Record another payment" triggerClassName={BUTTON_SECONDARY} title="Record another payment">
            <form action={recordPaymentAction} className="flex flex-wrap items-end gap-2">
              <CloseDialogWhenDone />
              {hidden}
              <label className="flex flex-col gap-1">
                <span className={LABEL}>From</span>
                <SelectField name="from" defaultValue={me} className={INPUT}>
                  {partyOptions(shared, me)}
                </SelectField>
              </label>
              <label className="flex flex-col gap-1">
                <span className={LABEL}>To</span>
                <SelectField name="to" defaultValue={shared.parties.find((p) => p.balance > 0 && p.key !== me)?.key ?? ""} className={INPUT}>
                  {partyOptions(shared, me)}
                </SelectField>
              </label>
              <label className="flex flex-col gap-1">
                <span className={LABEL}>Amount</span>
                <input type="text" inputMode="decimal" name="amount" required className={`${INPUT} w-28`} />
              </label>
              <label className="flex flex-col gap-1">
                <span className={LABEL}>Date</span>
                <input type="date" name="occurredOn" required defaultValue={today} className={`${INPUT} w-40`} />
              </label>
              <SubmitButton className={BUTTON_SECONDARY} pendingLabel="Saving…">
                Record
              </SubmitButton>
            </form>
          </Modal>
        )}
      </div>
      )}
    </div>
  );
}

// "paid 10 and received 5", leaving out what is nothing.
function settledText(p: { paidOut: number; received: number }) {
  return [p.paidOut > 0 && `paid ${formatAmount(p.paidOut)}`, p.received > 0 && `received ${formatAmount(p.received)}`]
    .filter(Boolean)
    .join(" and ");
}

function partyOptions(shared: SharedBalances, me: string) {
  const keys = new Map<string, string>();
  keys.set(me, "Me");
  for (const s of shared.sharers) keys.set(`m:${s.memberId}`, `m:${s.memberId}` === me ? "Me" : s.name);
  for (const p of shared.parties) if (!keys.has(p.key)) keys.set(p.key, p.name);
  if (!shared.settled) keys.set("pot", "The event's account");
  else keys.set("fund", "The community's budget");
  return [...keys.entries()].map(([key, label]) => (
    <option key={key} value={key}>
      {label}
    </option>
  ));
}
