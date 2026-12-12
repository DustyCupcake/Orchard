"use client";

import { useState } from "react";
import { CheckField, INPUT, LABEL } from "@/components/ui/kit";
import { formatMoney, moneyInputValue, parseMoney } from "@/lib/money";

// The fields of one line (docs/plans/budget-overhaul-plan.md B3), inside a real
// <form>: only the fields the chosen rule needs are shown, with the total it
// works out at, so "9 × 31 people × 6 days" is never a surprise. The Server
// Action does the real checking.

type Kind = "amount" | "per_person" | "per_person_day" | "quantity";

export interface LineDefaults {
  label: string;
  note: string | null;
  direction: "cost" | "income";
  estimateKind: Kind;
  amount: number;
  quantity: number | null;
  days: number | null;
  gifted: boolean;
  giftedBy: string | null;
}

const AMOUNT_LABEL: Record<Kind, string> = {
  amount: "Estimate",
  per_person: "Per person",
  per_person_day: "Per person, per day",
  quantity: "Price of one",
};

export default function LineFields({ defaults, people }: { defaults?: LineDefaults; people: number }) {
  const [kind, setKind] = useState<Kind>(defaults?.estimateKind ?? "amount");
  const [direction, setDirection] = useState<"cost" | "income">(defaults?.direction ?? "cost");
  const [amountText, setAmountText] = useState(defaults ? moneyInputValue(defaults.amount) : "");
  const [quantity, setQuantity] = useState(defaults?.quantity ? String(defaults.quantity) : "");
  const [days, setDays] = useState(defaults?.days ? String(defaults.days) : "");
  const [gifted, setGifted] = useState(defaults?.gifted ?? false);

  const amount = parseMoney(amountText);
  const total =
    amount === null
      ? null
      : kind === "amount"
        ? amount
        : kind === "per_person"
          ? amount * people
          : kind === "per_person_day"
            ? amount * people * (Number(days) || 0)
            : amount * (Number(quantity) || 0);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-3">
        <label className="flex min-w-[220px] flex-1 flex-col gap-1">
          <span className={LABEL}>What</span>
          <input type="text" name="label" required defaultValue={defaults?.label ?? ""} className={INPUT} />
        </label>
        <label className="flex flex-col gap-1">
          <span className={LABEL}>Cost or income</span>
          <select
            name="direction"
            value={direction}
            onChange={(e) => setDirection(e.target.value as "cost" | "income")}
            className={INPUT}
          >
            <option value="cost">A cost</option>
            <option value="income">Income (rent, a deposit back…)</option>
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          <span className={LABEL}>How it&rsquo;s worked out</span>
          <select name="estimateKind" value={kind} onChange={(e) => setKind(e.target.value as Kind)} className={INPUT}>
            <option value="amount">An amount</option>
            <option value="per_person">Per person</option>
            <option value="per_person_day">Per person per day</option>
            <option value="quantity">Quantity × price</option>
          </select>
        </label>
        {kind === "quantity" && (
          <label className="flex flex-col gap-1">
            <span className={LABEL}>How many</span>
            <input
              type="number"
              min={1}
              step={1}
              name="quantity"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              className={`${INPUT} w-24`}
            />
          </label>
        )}
        <label className="flex flex-col gap-1">
          <span className={LABEL}>{AMOUNT_LABEL[kind]}</span>
          <input
            type="text"
            inputMode="decimal"
            name="amount"
            value={amountText}
            onChange={(e) => setAmountText(e.target.value)}
            placeholder={gifted ? "0" : ""}
            aria-invalid={amountText.trim() !== "" && amount === null}
            className={`${INPUT} w-32`}
          />
        </label>
        {kind === "per_person_day" && (
          <label className="flex flex-col gap-1">
            <span className={LABEL}>Days</span>
            <input
              type="number"
              min={1}
              max={366}
              step={1}
              name="days"
              value={days}
              onChange={(e) => setDays(e.target.value)}
              className={`${INPUT} w-24`}
            />
          </label>
        )}
        <span className="pb-2 text-[length:var(--text-meta)] text-[var(--text-muted)]">
          {amountText.trim() !== "" && amount === null
            ? "Not an amount — write it like 12 or 12.50."
            : total !== null && kind !== "amount"
              ? `= ${formatMoney(total)}${kind === "per_person" || kind === "per_person_day" ? ` with ${people} ${people === 1 ? "person" : "people"}` : ""}`
              : ""}
        </span>
      </div>

      <label className="flex flex-col gap-1">
        <span className={LABEL}>Note (optional)</span>
        <input type="text" name="note" defaultValue={defaults?.note ?? ""} placeholder="What it covers, where the figure came from" className={INPUT} />
      </label>

      {direction === "cost" && (
        <div className="flex flex-wrap items-center gap-3">
          <CheckField label="Gifted — it counts as nothing" name="gifted" checked={gifted} onChange={setGifted} />
          {gifted && (
            <input
              type="text"
              name="giftedBy"
              defaultValue={defaults?.giftedBy ?? ""}
              placeholder="By whom (optional)"
              aria-label="Gifted by"
              className={`${INPUT} w-48`}
            />
          )}
        </div>
      )}
    </div>
  );
}
