import { lineItemTotal } from "@/lib/budget";
import type { BudgetLineItem } from "@/lib/budget";
import { localInputFromInstant } from "@/lib/dates";
import { formatMoney, parseMoneyOrThrow } from "@/lib/money";

// Every amount the budget pages show is cents underneath (src/lib/money.ts).
export function formatAmount(cents: number) {
  return formatMoney(cents);
}

// datetime-local has no offset, and the deadline is typed on the event's
// clock. Shared by the budget page and its edit screen so both fill the field
// the same way (the Server Action converts it back with eventInstantFromLocal).
export function toDatetimeLocal(date: Date, timeZone: string) {
  return localInputFromInstant(date.toISOString(), timeZone);
}

// The edit screen's ask field, read off the form. `undefined` means the field
// wasn't submitted at all (leave the ask alone); `null` is an emptied field
// (clear it); otherwise the amount typed, in cents, or a refusal that says
// what to type.
export function parseAskField(raw: FormDataEntryValue | null): number | null | undefined {
  if (raw === null) return undefined;
  const text = String(raw).trim();
  return text === "" ? null : parseMoneyOrThrow(text, "the ask");
}

// "8 × 50 = 400" / "23 attendees × 10 = 230" — the per-line breakdown
// shown next to a multiplied item so the total isn't a mystery. A
// plain (non-multiplied) item just shows its amount.
export function formatLineItemDetail(item: BudgetLineItem, attendeeCount: number | null) {
  const total = lineItemTotal(item, attendeeCount);
  if (item.perAttendee) {
    return attendeeCount === null
      ? `${formatAmount(item.amount)} per attendee — no event linked, so this counts as ${formatAmount(0)} for now`
      : `${attendeeCount} attendee${attendeeCount === 1 ? "" : "s"} × ${formatAmount(item.amount)} = ${formatAmount(total)}`;
  }
  if (item.quantity && item.quantity > 1) {
    return `${item.quantity} × ${formatAmount(item.amount)} = ${formatAmount(total)}`;
  }
  return formatAmount(item.amount);
}

