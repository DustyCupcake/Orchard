"use client";

import { useState } from "react";
import { BUTTON_GHOST, BUTTON_SECONDARY, INPUT } from "@/components/ui/kit";
import type { BudgetLineItem } from "@/lib/budget";
import { formatMoney, moneyInputValue, parseMoney } from "@/lib/money";

// `amountText` is what the person typed ("74,95"); `amount` on a BudgetLineItem
// is cents. The text is what gets submitted, and the Server Action turns it
// into cents (parseLineItemsJson in actions.ts), so a typo is refused with a
// message instead of the row silently disappearing.
type Row = Omit<BudgetLineItem, "amount"> & { key: string; amountText: string };

// A row's key is generated once, when it's added, and never touched
// again — same reasoning FormBuilder's own generateFieldKey gives:
// it's a React list key, not a stored value, so nothing needs it to be
// stable across page loads, only across re-renders of this one editor.
function generateKey(): string {
  return `item_${Math.random().toString(36).slice(2, 10)}`;
}

function emptyRow(): Row {
  return { key: generateKey(), label: "", amountText: "" };
}

function toPayload(row: Row) {
  return {
    label: row.label,
    amount: row.amountText.trim(),
    quantity: row.quantity,
    perAttendee: row.perAttendee,
    branchId: row.branchId,
  };
}

type MultiplierMode = "none" | "quantity" | "attendee";

function modeOf(row: Row): MultiplierMode {
  if (row.perAttendee) return "attendee";
  if (row.quantity) return "quantity";
  return "none";
}

// The client can't import lib/budget's lineItemTotal (that barrel reaches the
// database), so this mirrors its arithmetic for the preview only. Zod's
// lineItemInput in the Server Action remains the single source of truth.
function previewTotal(row: Row, attendeeCount: number | null): number {
  const multiplier = row.perAttendee ? (attendeeCount ?? 0) : (row.quantity ?? 1);
  return (parseMoney(row.amountText) ?? 0) * multiplier;
}

function amountOf(row: Row): number | null {
  return parseMoney(row.amountText);
}

// Structured entry for a BudgetCycle's fixed costs or a proposal's
// line items — see cycles.ts's lineItemInput for the shape this
// mirrors. Modeled on settings/FormBuilder.tsx + FieldShapeEditor.tsx
// (the codebase's existing dynamic add/remove-row pattern): local
// row state here, still submitted through the surrounding plain
// <form action={serverAction}> via one hidden JSON input, so the
// Server Action's own parsing/Zod validation stays the single source
// of truth — this component only has to produce the right shape, not
// re-implement validation.
//
// The quantity/per-attendee choice is one select, not two independent
// checkboxes — Splitwise's own team held off shipping quantity
// multipliers on itemized bills specifically because two ways to
// scale an item risked confusing the common (unmultiplied) case; one
// mutually-exclusive control sidesteps that by construction.
export default function LineItemsEditor({
  name,
  initialItems,
  branches,
  minItems = 0,
  allowPerAttendee = true,
  attendeeCount,
}: {
  name: string;
  initialItems: BudgetLineItem[];
  branches: { id: string; name: string }[];
  minItems?: number;
  /** Off for the community's own budget, which has no attendees to multiply by. */
  allowPerAttendee?: boolean;
  /** Live "coming" count, so a × attendees row can show what it will cost. */
  attendeeCount?: number | null;
}) {
  const [rows, setRows] = useState<Row[]>(
    initialItems.length > 0
      ? initialItems.map(({ amount, ...item }) => ({ ...item, amountText: moneyInputValue(amount), key: generateKey() }))
      : [emptyRow()],
  );

  function updateRow(index: number, next: Partial<Row>) {
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...next } : r)));
  }

  function setMode(index: number, mode: MultiplierMode) {
    if (mode === "none") updateRow(index, { quantity: undefined, perAttendee: undefined });
    else if (mode === "attendee") updateRow(index, { quantity: undefined, perAttendee: true });
    else updateRow(index, { quantity: rows[index].quantity ?? 2, perAttendee: undefined });
  }

  function removeRow(index: number) {
    setRows((prev) => prev.filter((_, i) => i !== index));
  }

  // A row with no label and no amount is a blank draft and is left out. A row
  // with either is sent as typed, so the server can say what is wrong with it.
  const payload = rows.filter((r) => r.label.trim() || r.amountText.trim()).map(toPayload);
  const counted = (r: Row) => Boolean(r.label.trim()) && (amountOf(r) ?? 0) > 0;

  return (
    <div className="flex flex-col gap-2">
      <input type="hidden" name={name} value={JSON.stringify(payload)} />
      {rows.map((row, i) => {
        const mode = modeOf(row);
        return (
          <div
            key={row.key}
            className="flex flex-wrap items-center gap-2 rounded-[var(--radius-md)] border border-[var(--border)] p-2"
          >
            <input
              type="text"
              placeholder="Label"
              value={row.label}
              onChange={(e) => updateRow(i, { label: e.target.value })}
              className={`${INPUT} min-w-0 flex-1 basis-40`}
            />
            <input
              type="text"
              inputMode="decimal"
              placeholder="Amount"
              aria-label="Amount"
              aria-invalid={row.amountText.trim() !== "" && amountOf(row) === null}
              value={row.amountText}
              onChange={(e) => updateRow(i, { amountText: e.target.value })}
              className={`${INPUT} w-28`}
            />
            <select
              value={mode}
              onChange={(e) => setMode(i, e.target.value as MultiplierMode)}
              className={`${INPUT} w-auto`}
              aria-label="Multiplier"
            >
              <option value="none">×1</option>
              <option value="quantity">fixed quantity…</option>
              {allowPerAttendee && <option value="attendee">× attendees</option>}
            </select>
            {mode === "quantity" && (
              <input
                type="number"
                min={2}
                value={row.quantity}
                onChange={(e) => updateRow(i, { quantity: Number(e.target.value) || 2 })}
                className={`${INPUT} w-16`}
                aria-label="Quantity"
              />
            )}
            <select
              value={row.branchId ?? ""}
              onChange={(e) => updateRow(i, { branchId: e.target.value || undefined })}
              className={`${INPUT} w-auto`}
              aria-label="Branch"
            >
              <option value="">No branch</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            {row.amountText.trim() !== "" && amountOf(row) === null && (
              <span className="basis-full text-[length:var(--text-meta)] text-[var(--danger)]">
                Not an amount — write it like 12 or 12.50.
              </span>
            )}
            {mode !== "none" && (amountOf(row) ?? 0) > 0 && (
              <span className="basis-full text-[length:var(--text-meta)] text-[var(--text-muted)]">
                {mode === "attendee" && `${attendeeCount ?? 0} attending × ${formatMoney(amountOf(row) ?? 0)} = `}
                {mode === "quantity" && `${row.quantity ?? 1} × ${formatMoney(amountOf(row) ?? 0)} = `}
                {formatMoney(previewTotal(row, attendeeCount ?? null))}
              </span>
            )}
            {rows.length > minItems && (
              <button type="button" onClick={() => removeRow(i)} className={BUTTON_GHOST}>
                Remove
              </button>
            )}
          </div>
        );
      })}
      <button type="button" onClick={() => setRows((prev) => [...prev, emptyRow()])} className={`${BUTTON_SECONDARY} w-fit`}>
        + Add line item
      </button>
      {rows.some(counted) && (
        <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
          Line items total{" "}
          {formatMoney(rows.reduce((sum, r) => sum + (counted(r) ? previewTotal(r, attendeeCount ?? null) : 0), 0))}
          {allowPerAttendee && attendeeCount !== undefined && ` over ${attendeeCount ?? 0} people coming`}.
        </p>
      )}
    </div>
  );
}
