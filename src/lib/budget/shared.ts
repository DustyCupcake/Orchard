import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { budgetCycle, budgetEntry, budgetLine, budgetOptOut, budgetSharer, member, participation } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { AppError, ConflictError, ForbiddenError, NotFoundError } from "../errors";
import { formatMoney } from "../money";
import { requireModuleEnabled } from "../modules";
import { getCommunity } from "../settings";
import { getBudgetCycle, getBudgetCycleForScope } from "./cycles";
import { addLoanPayoffLine } from "./loans";
import { holdsBudgetGrant } from "./owner";
import { membersOf } from "../members/current";

type Member = typeof memberTable.$inferSelect;
type BudgetCycleRow = typeof budgetCycle.$inferSelect;
type EntryRow = typeof budgetEntry.$inferSelect;

// Shared mode (docs/plans/budget-overhaul-plan.md §6). No ask and no
// contributions: everything spent is split equally among the people sharing
// the event, less anyone who opted out of a line or an expense ("I didn't
// eat"), and everyone settles up with whoever paid. The people sharing are
// those marked coming, corrected by the holder. Everyone sharing sees every
// entry and every balance, since splitting in private can't work.
//
// A side of a money movement is a *party*: a member, the event's own account
// (`pot`, when the holder paid for something from it), or the community's
// budget (`fund`). Parties are written as keys: `m:<member id>`, `pot`, `fund`.
//
// Once the event's books are closed, what was left in its account went to the
// community's budget (settleEventBudget), so the account's place in the
// balances passes to the community's budget too: whatever the people sharing
// still owed the account, they now owe the community's. And when someone who
// paid is still owed after the books close, the community budget's holder can
// pay them what is outstanding (B19); the debt then moves to the community's
// budget, from the people who haven't paid.

export type PartyKey = string;

export function memberKey(memberId: string): PartyKey {
  return `m:${memberId}`;
}

function parseParty(key: string): { party: "member" | "pot" | "fund"; memberId: string | null } {
  if (key === "pot" || key === "fund") return { party: key, memberId: null };
  if (key.startsWith("m:") && key.length > 2) return { party: "member", memberId: key.slice(2) };
  throw new AppError("Say who paid and who was paid");
}

function partyOf(party: string | null, memberId: string | null): PartyKey {
  if (party === "member" && memberId) return memberKey(memberId);
  return party === "fund" ? "fund" : "pot";
}

// ---------------------------------------------------------------------------
// The split
// ---------------------------------------------------------------------------

/**
 * Splits `amount` cents equally among `memberIds`, in their sorted order. The
 * cents that don't divide are handed out one at a time, starting `start` places
 * into that order, so a run of splits can carry on where the last left off and
 * the odd cents go round. The shares always sum to `amount`. A negative amount
 * (income shared out) splits the same way.
 */
export function splitEvenly(amount: number, memberIds: string[], start = 0): Map<string, number> {
  const ids = [...new Set(memberIds)].sort();
  const n = ids.length;
  const out = new Map<string, number>();
  if (n === 0) return out;
  const sign = amount < 0 ? -1 : 1;
  const whole = Math.abs(amount);
  const base = Math.floor(whole / n);
  const left = whole - base * n;
  ids.forEach((id) => out.set(id, base));
  for (let k = 0; k < left; k++) {
    const id = ids[(start + k) % n];
    out.set(id, out.get(id)! + 1);
  }
  for (const id of ids) out.set(id, sign * out.get(id)!);
  return out;
}

export interface SuggestedPayment {
  from: PartyKey;
  to: PartyKey;
  amount: number;
}

/**
 * Who pays whom: the largest debt to the largest credit, again and again, ties
 * broken by key so everyone sees the same list. Settles every balance exactly
 * when the balances sum to zero.
 */
export function suggestPayments(balances: { key: PartyKey; balance: number }[]): SuggestedPayment[] {
  const left = new Map(balances.filter((b) => b.balance !== 0).map((b) => [b.key, b.balance] as const));
  const out: SuggestedPayment[] = [];
  for (;;) {
    const entries = [...left.entries()];
    const debtor = entries.filter(([, v]) => v < 0).sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))[0];
    const creditor = entries.filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    if (!debtor || !creditor) break;
    const amount = Math.min(-debtor[1], creditor[1]);
    out.push({ from: debtor[0], to: creditor[0], amount });
    left.set(debtor[0], debtor[1] + amount);
    left.set(creditor[0], creditor[1] - amount);
    if (left.get(debtor[0]) === 0) left.delete(debtor[0]);
    if (left.get(creditor[0]) === 0) left.delete(creditor[0]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Mode and who shares
// ---------------------------------------------------------------------------

function requireShared(budget: BudgetCycleRow) {
  if (budget.mode !== "shared") throw new ConflictError("This budget isn't shared");
  if (budget.cycleId === null) throw new AppError("Only an event's budget can be shared");
}

async function requireHolder(actor: Member, budget: BudgetCycleRow, what: string) {
  if (!(await holdsBudgetGrant(actor, { cycleId: budget.cycleId }))) {
    throw new ForbiddenError(`Only this budget's holder can ${what}`);
  }
}

export const budgetModeInput = z.object({ mode: z.enum(["pooled", "shared"]) });

/**
 * Pooled or shared (§6). The holder's choice, and only while nothing has been
 * entered: switching would change what every entry already means. A shared
 * budget has no ask, so a published one is taken back first.
 */
export async function setBudgetMode(actor: Member, budgetCycleId: string, input: z.input<typeof budgetModeInput>) {
  requireModuleEnabled(await getCommunity(actor), "budget");
  const { mode } = budgetModeInput.parse(input);
  const budget = await getBudgetCycle(actor, budgetCycleId);
  if (budget.cycleId === null) throw new AppError("Only an event's budget can be shared");
  await requireHolder(actor, budget, "choose how it is paid for");
  if (budget.settledAt || budget.status !== "proposals_open") throw new ConflictError("This budget is finished");
  if (budget.mode === mode) return budget;
  const [anyEntry] = await db.select({ id: budgetEntry.id }).from(budgetEntry).where(eq(budgetEntry.cycleId, budget.cycleId)).limit(1);
  if (anyEntry) {
    throw new ConflictError("How the budget is paid for can only change before anything is entered in it");
  }
  if (mode === "shared" && budget.contributionPerMember !== null) {
    throw new ConflictError("Take the published ask back first: a shared budget has no ask");
  }
  const [updated] = await db.update(budgetCycle).set({ mode }).where(eq(budgetCycle.id, budget.id)).returning();
  // The loan payoff line (B7) belongs to a pooled budget: a shared one can't
  // repay a loan, so the line goes (nothing is entered yet, so nothing is
  // against it), and comes back, if loans are still carried, when pooled again.
  if (mode === "shared") {
    await db.delete(budgetLine).where(and(eq(budgetLine.budgetCycleId, budget.id), eq(budgetLine.loanPayoff, true)));
  } else {
    await addLoanPayoffLine(actor.communityId, budget.id);
  }
  return updated;
}

/** The members sharing a shared budget: those marked coming, with the holder's corrections. Sorted by id. */
export async function sharerIds(budget: Pick<BudgetCycleRow, "id" | "cycleId">): Promise<string[]> {
  if (budget.cycleId === null) return [];
  const coming = await db
    .select({ memberId: participation.memberId })
    .from(participation)
    .where(and(eq(participation.cycleId, budget.cycleId), eq(participation.status, "coming")));
  const overrides = await db.select().from(budgetSharer).where(eq(budgetSharer.budgetCycleId, budget.id));
  const ids = new Set(coming.map((r) => r.memberId));
  for (const o of overrides) {
    if (o.included) ids.add(o.memberId);
    else ids.delete(o.memberId);
  }
  return [...ids].sort();
}

export const sharerInput = z.object({ memberId: z.string().uuid(), sharing: z.boolean() });

/** The holder puts someone in or out of the split, whatever they said about coming. */
export async function setSharer(actor: Member, budgetCycleId: string, input: z.input<typeof sharerInput>) {
  const { memberId, sharing } = sharerInput.parse(input);
  const budget = await getBudgetCycle(actor, budgetCycleId);
  requireShared(budget);
  await requireHolder(actor, budget, "change who shares it");
  if (budget.settledAt) throw new ConflictError("This budget is settled; who shared it is fixed");
  const [m] = await db
    .select({ id: member.id })
    .from(member)
    .where(and(eq(member.id, memberId), membersOf(actor.communityId)));
  if (!m) throw new NotFoundError("Member not found in your community");

  const [coming] = await db
    .select({ id: participation.id })
    .from(participation)
    .where(and(eq(participation.cycleId, budget.cycleId!), eq(participation.memberId, memberId), eq(participation.status, "coming")));
  await db.delete(budgetSharer).where(and(eq(budgetSharer.budgetCycleId, budget.id), eq(budgetSharer.memberId, memberId)));
  // Matching what they said about coming needs no correction.
  if (sharing !== Boolean(coming)) {
    await db.insert(budgetSharer).values({
      communityId: actor.communityId,
      budgetCycleId: budget.id,
      memberId,
      included: sharing,
      setBy: actor.id,
    });
  }
  return sharerIds(budget);
}

export const optOutInput = z.object({
  lineId: z.string().uuid().nullable().optional(),
  entryId: z.string().uuid().nullable().optional(),
  // Whose share: yourself, unless the holder is saying it for someone.
  memberId: z.string().uuid().nullable().optional(),
  out: z.boolean(),
});

/**
 * "I didn't have this" (B18): leaves a member out of a line's costs, or out of
 * one expense entered against no line. Their own to say, or the holder's.
 */
export async function setOptOut(actor: Member, budgetCycleId: string, input: z.input<typeof optOutInput>) {
  const parsed = optOutInput.parse(input);
  const budget = await getBudgetCycle(actor, budgetCycleId);
  requireShared(budget);
  if (budget.settledAt) throw new ConflictError("This budget is settled; the split is fixed");
  const who = parsed.memberId ?? actor.id;
  if (who !== actor.id) await requireHolder(actor, budget, "say this for someone else");
  if (Boolean(parsed.lineId) === Boolean(parsed.entryId)) throw new AppError("Say which line or which expense");

  if (parsed.lineId) {
    const [line] = await db
      .select({ id: budgetLine.id })
      .from(budgetLine)
      .where(and(eq(budgetLine.id, parsed.lineId), eq(budgetLine.budgetCycleId, budget.id)));
    if (!line) throw new NotFoundError("Line not found in this budget");
  } else {
    const [entry] = await db
      .select()
      .from(budgetEntry)
      .where(and(eq(budgetEntry.id, parsed.entryId!), eq(budgetEntry.cycleId, budget.cycleId!)));
    if (!entry || entry.kind !== "expense" || entry.reversesEntryId) throw new NotFoundError("Expense not found in this budget");
    if (entry.lineId) throw new AppError("That expense is on a line: leave yourself out of the line instead");
  }

  const target = parsed.lineId
    ? and(eq(budgetOptOut.lineId, parsed.lineId), eq(budgetOptOut.memberId, who))
    : and(eq(budgetOptOut.entryId, parsed.entryId!), eq(budgetOptOut.memberId, who));
  if (parsed.out) {
    const [already] = await db.select({ id: budgetOptOut.id }).from(budgetOptOut).where(target);
    if (!already) {
      await db.insert(budgetOptOut).values({
        communityId: actor.communityId,
        budgetCycleId: budget.id,
        lineId: parsed.lineId ?? null,
        entryId: parsed.entryId ?? null,
        memberId: who,
        setBy: actor.id,
      });
    }
  } else {
    await db.delete(budgetOptOut).where(target);
  }
}

// ---------------------------------------------------------------------------
// Balances
// ---------------------------------------------------------------------------

export interface SharedParty {
  key: PartyKey;
  kind: "member" | "pot" | "fund";
  memberId: string | null;
  name: string;
  sharing: boolean;
  /** What they paid for that is shared out. */
  paid: number;
  /** Their part of everything shared. */
  share: number;
  /** Payments they made to settle up, and payments they received. */
  paidOut: number;
  received: number;
  /** Positive: they are owed this. Negative: they owe it. */
  balance: number;
}

export interface SharedItem {
  entryId: string;
  lineId: string | null;
  label: string;
  occurredOn: string;
  /** What is shared: a cost, or (negative) income shared out. Net of corrections. */
  amount: number;
  paidBy: PartyKey;
  /** Member ids sharing it. */
  sharedBy: string[];
  /** Member ids who left themselves out of it. */
  optedOut: string[];
}

export interface PendingPayment {
  entryId: string;
  from: PartyKey;
  to: PartyKey;
  amount: number;
  occurredOn: string;
  description: string;
  /** Whether the viewer is the one to confirm it. */
  canConfirm: boolean;
}

export interface SharedBalances {
  budgetCycleId: string;
  settled: boolean;
  /** Everything shared, in total. Open to every member. */
  total: number;
  /** Whether the viewer may see who owes whom (everyone sharing, a party, and the holders). */
  canSee: boolean;
  isHolder: boolean;
  isFundHolder: boolean;
  sharers: { memberId: string; name: string }[];
  parties: SharedParty[];
  suggestions: SuggestedPayment[];
  items: SharedItem[];
  /** The cost lines, with who left themselves out of each. */
  lines: { lineId: string; label: string; optedOut: string[] }[];
  pending: PendingPayment[];
  /** The viewer's own party, if they have one. */
  mine: SharedParty | null;
  names: Record<PartyKey, string>;
}

async function budgetForEvent(communityId: string, cycleId: string) {
  const [row] = await db
    .select()
    .from(budgetCycle)
    .where(and(eq(budgetCycle.communityId, communityId), eq(budgetCycle.cycleId, cycleId), eq(budgetCycle.mode, "shared")))
    .orderBy(asc(budgetCycle.createdAt));
  return row ?? null;
}

// The arithmetic, without who may see it.
async function computeShared(communityId: string, budget: BudgetCycleRow) {
  const cycleId = budget.cycleId!;
  const eventRows = await db
    .select()
    .from(budgetEntry)
    .where(and(eq(budgetEntry.communityId, communityId), eq(budgetEntry.cycleId, cycleId)));
  const fundRows = await db
    .select()
    .from(budgetEntry)
    .where(and(eq(budgetEntry.communityId, communityId), eq(budgetEntry.aboutCycleId, cycleId), eq(budgetEntry.kind, "payment")));
  const rows = [...eventRows, ...fundRows];
  const byId = new Map(rows.map((r) => [r.id, r] as const));
  const confirmed = rows.filter((r) => r.status === "confirmed");

  const sharers = await sharerIds(budget);
  const optOuts = await db.select().from(budgetOptOut).where(eq(budgetOptOut.budgetCycleId, budget.id));
  const outOfLine = new Map<string, string[]>();
  const outOfEntry = new Map<string, string[]>();
  for (const o of optOuts) {
    const map = o.lineId ? outOfLine : outOfEntry;
    const key = (o.lineId ?? o.entryId)!;
    map.set(key, [...(map.get(key) ?? []), o.memberId]);
  }
  const lines = await db
    .select()
    .from(budgetLine)
    .where(eq(budgetLine.budgetCycleId, budget.id))
    .orderBy(asc(budgetLine.position));

  const parties = new Map<PartyKey, Omit<SharedParty, "name" | "balance">>();
  const party = (key: PartyKey) => {
    let p = parties.get(key);
    if (!p) {
      const parsed = parseParty(key);
      p = { key, kind: parsed.party, memberId: parsed.memberId, sharing: false, paid: 0, share: 0, paidOut: 0, received: 0 };
      parties.set(key, p);
    }
    return p;
  };
  for (const id of sharers) party(memberKey(id)).sharing = true;

  // Each original expense or income, net of its corrections, shared among the
  // people sharing less those who left themselves out of it. In date order, so
  // the odd cents go round the same way for everyone.
  const reversals = new Map<string, number>();
  for (const r of confirmed) if (r.reversesEntryId) reversals.set(r.reversesEntryId, (reversals.get(r.reversesEntryId) ?? 0) + r.amount);
  const originals = confirmed
    .filter((r) => !r.reversesEntryId && r.cycleId === cycleId && (r.kind === "expense" || r.kind === "income"))
    .sort((a, b) => a.occurredOn.localeCompare(b.occurredOn) || a.createdAt.getTime() - b.createdAt.getTime());
  const items: SharedItem[] = [];
  let cents = 0;
  let unsplit = 0;
  for (const r of originals) {
    const amount = 0 - (r.amount + (reversals.get(r.id) ?? 0));
    if (amount === 0) continue;
    const paidBy = r.kind === "expense" && r.memberId ? memberKey(r.memberId) : "pot";
    const optedOut = (r.lineId ? outOfLine.get(r.lineId) : outOfEntry.get(r.id)) ?? [];
    let sharedBy = sharers.filter((id) => !optedOut.includes(id));
    // Everyone left themselves out: it is still the group's to pay.
    if (sharedBy.length === 0) sharedBy = sharers;
    party(paidBy).paid += amount;
    if (sharedBy.length === 0) {
      unsplit += amount;
    } else {
      const split = splitEvenly(amount, sharedBy, cents);
      cents += Math.abs(amount) % sharedBy.length;
      for (const [id, share] of split) party(memberKey(id)).share += share;
    }
    items.push({
      entryId: r.id,
      lineId: r.lineId,
      label: r.description,
      occurredOn: r.occurredOn,
      amount,
      paidBy,
      sharedBy,
      optedOut,
    });
  }

  for (const r of confirmed.filter((x) => x.kind === "payment")) {
    party(partyOf(r.payerParty, r.memberId)).paidOut += r.amount;
    party(partyOf(r.payeeParty, r.counterpartyMemberId)).received += r.amount;
  }

  // After the books close, the event's account is the community's budget.
  if (budget.settledAt && parties.has("pot")) {
    const pot = parties.get("pot")!;
    const fund = party("fund");
    fund.paid += pot.paid;
    fund.paidOut += pot.paidOut;
    fund.received += pot.received;
    parties.delete("pot");
  }

  const withBalance = [...parties.values()].map((p) => ({ ...p, balance: p.paid - p.share + p.paidOut - p.received }));
  return { rows, byId, sharers, items, lines, outOfLine, parties: withBalance, unsplit };
}

/**
 * Who owes whom in a shared budget, and the payments that would settle it.
 * Everyone sharing it, anyone who paid or was paid, and the holders see it
 * all; anyone else sees the total.
 */
export async function getSharedBalances(actor: Member, budgetCycleId: string): Promise<SharedBalances> {
  requireModuleEnabled(await getCommunity(actor), "budget");
  const budget = await getBudgetCycle(actor, budgetCycleId);
  requireShared(budget);
  const computed = await computeShared(actor.communityId, budget);
  const isHolder = await holdsBudgetGrant(actor, { cycleId: budget.cycleId });
  const isFundHolder = await holdsBudgetGrant(actor, { cycleId: null });
  const mineRaw = computed.parties.find((p) => p.memberId === actor.id) ?? null;
  const canSee = isHolder || isFundHolder || computed.sharers.includes(actor.id) || mineRaw !== null;
  const total = computed.items.reduce((sum, i) => sum + i.amount, 0);

  const members = await db.select({ id: member.id, name: member.name }).from(member).where(eq(member.communityId, actor.communityId));
  const nameOf = new Map(members.map((m) => [m.id, m.name] as const));
  const nameOfKey = (key: PartyKey) =>
    key === "pot" ? "The event's account" : key === "fund" ? "The community's budget" : (nameOf.get(key.slice(2)) ?? "—");

  const base = {
    budgetCycleId: budget.id,
    settled: Boolean(budget.settledAt),
    total,
    canSee,
    isHolder,
    isFundHolder,
  };
  if (!canSee) {
    return { ...base, sharers: [], parties: [], suggestions: [], items: [], lines: [], pending: [], mine: null, names: {} };
  }

  const parties = computed.parties
    .map((p) => ({ ...p, name: nameOfKey(p.key) }))
    .sort((a, b) => Number(b.kind === "member") - Number(a.kind === "member") || a.name.localeCompare(b.name));
  const names: Record<PartyKey, string> = {};
  for (const p of parties) names[p.key] = p.name;

  const pending: PendingPayment[] = [];
  for (const r of computed.rows.filter((x) => x.kind === "payment" && x.status === "pending")) {
    const from = partyOf(r.payerParty, r.memberId);
    const to = partyOf(r.payeeParty, r.counterpartyMemberId);
    names[from] ??= nameOfKey(from);
    names[to] ??= nameOfKey(to);
    pending.push({
      entryId: r.id,
      from,
      to,
      amount: r.amount,
      occurredOn: r.occurredOn,
      description: r.description,
      canConfirm: canDecidePayment(actor, r, isHolder, isFundHolder),
    });
  }
  const suggestions = suggestPayments(parties);
  for (const s of suggestions) {
    names[s.from] ??= nameOfKey(s.from);
    names[s.to] ??= nameOfKey(s.to);
  }

  return {
    ...base,
    sharers: computed.sharers.map((id) => ({ memberId: id, name: nameOf.get(id) ?? "—" })).sort((a, b) => a.name.localeCompare(b.name)),
    parties,
    suggestions,
    items: computed.items,
    lines: computed.lines
      .filter((l) => l.direction === "cost")
      .map((l) => ({ lineId: l.id, label: l.label, optedOut: computed.outOfLine.get(l.id) ?? [] })),
    pending,
    mine: parties.find((p) => p.memberId === actor.id) ?? null,
    names,
  };
}

// ---------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------

export const paymentInput = z.object({
  // Party keys: "m:<member id>", "pot" (the event's account) or "fund" (the community's budget).
  from: z.string().min(1),
  to: z.string().min(1),
  amount: z.number().int().positive("Enter the amount paid"),
  occurredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Give the date it was paid"),
  note: z.string().trim().max(200).nullable().optional(),
});

// Who confirms a payment: whoever was paid (the account's holder, for an
// account), or the event's holder for a payment between two members.
function canDecidePayment(actor: Member, r: EntryRow, isHolder: boolean, isFundHolder: boolean) {
  if (r.payeeParty === "member") return r.counterpartyMemberId === actor.id || (isHolder && r.payerParty === "member");
  if (r.payeeParty === "pot") return isHolder;
  return isFundHolder;
}

/**
 * Records a payment made to settle up a shared budget (§6). The payer or the
 * person paid records it, or the holder of an account on either side. It
 * counts at once when recorded by the side that was paid, or by the holder of
 * an account it touches (or the event's holder, between two members); otherwise
 * it waits for whoever was paid to confirm it.
 *
 * The event's account is a side only while the event's books are open; the
 * community's budget only once they are closed, when it can pay someone still
 * owed (up to what they are owed), and be paid by someone who owes.
 */
export async function recordPayment(actor: Member, budgetCycleId: string, input: z.input<typeof paymentInput>) {
  requireModuleEnabled(await getCommunity(actor), "budget");
  const parsed = paymentInput.parse(input);
  const budget = await getBudgetCycle(actor, budgetCycleId);
  requireShared(budget);
  const from = parseParty(parsed.from);
  const to = parseParty(parsed.to);
  if (parsed.from === parsed.to) throw new AppError("Someone can't pay themselves");
  for (const side of [from, to]) {
    if (side.memberId) {
      const [m] = await db
        .select({ id: member.id })
        .from(member)
        .where(and(eq(member.id, side.memberId), eq(member.communityId, actor.communityId)));
      if (!m) throw new NotFoundError("Member not found in your community");
    }
  }
  const touchesPot = from.party === "pot" || to.party === "pot";
  const touchesFund = from.party === "fund" || to.party === "fund";
  if (touchesPot && touchesFund) throw new AppError("Money between the event and the community's budget isn't a payment between people");
  if (touchesPot && budget.settledAt) {
    throw new ConflictError("This event's books are closed: what was owed to or by its account is now the community's budget's");
  }
  if (touchesFund && !budget.settledAt) {
    throw new ConflictError("The community's budget comes in once the event's books are closed; until then, settle up with the event's account");
  }

  const isHolder = await holdsBudgetGrant(actor, { cycleId: budget.cycleId });
  const isFundHolder = touchesFund ? await holdsBudgetGrant(actor, { cycleId: null }) : false;
  const isPayer = from.memberId === actor.id;
  const isPayee = to.memberId === actor.id;
  const speaksForAccount = (touchesPot && isHolder) || (touchesFund && isFundHolder);
  const holderBetweenMembers = isHolder && from.party === "member" && to.party === "member";
  if (!isPayer && !isPayee && !speaksForAccount && !holderBetweenMembers) {
    throw new ForbiddenError("Record a payment you made or received; the holders record their accounts'");
  }
  if (from.party === "fund" && !isFundHolder) {
    throw new ForbiddenError("Only the community budget's holder can pay from it");
  }
  if (from.party === "pot" && !isHolder) {
    throw new ForbiddenError("Only this budget's holder can pay from the event's account");
  }

  // The community's budget pays only what someone is still owed (B19).
  if (from.party === "fund") {
    const computed = await computeShared(actor.communityId, budget);
    const owed = computed.parties.find((p) => p.key === parsed.to)?.balance ?? 0;
    if (owed <= 0) throw new ConflictError("They aren't owed anything from this event");
    if (parsed.amount > owed) throw new AppError(`They're owed ${formatMoney(owed)}; pay no more than that`);
  }

  const countsNow = isPayee || speaksForAccount || holderBetweenMembers;
  const [row] = await db
    .insert(budgetEntry)
    .values({
      communityId: actor.communityId,
      cycleId: touchesFund ? null : budget.cycleId,
      aboutCycleId: touchesFund ? budget.cycleId : null,
      kind: "payment",
      amount: parsed.amount,
      status: countsNow ? "confirmed" : "pending",
      memberId: from.memberId,
      counterpartyMemberId: to.memberId,
      payerParty: from.party,
      payeeParty: to.party,
      submittedBy: actor.id,
      confirmedBy: countsNow ? actor.id : null,
      confirmedAt: countsNow ? new Date() : null,
      description: parsed.note?.trim() || (from.party === "fund" ? "Paid by the community's budget" : "Settling up"),
      occurredOn: parsed.occurredOn,
    })
    .returning();
  return row;
}

async function paymentFor(actor: Member, entryId: string) {
  const [entry] = await db
    .select()
    .from(budgetEntry)
    .where(and(eq(budgetEntry.id, entryId), eq(budgetEntry.communityId, actor.communityId)));
  if (!entry || entry.kind !== "payment") throw new NotFoundError("Payment not found");
  if (entry.status !== "pending") throw new ConflictError("That payment has already been decided");
  const eventCycleId = entry.cycleId ?? entry.aboutCycleId;
  const budget = eventCycleId ? await budgetForEvent(actor.communityId, eventCycleId) : null;
  if (!budget) throw new NotFoundError("Payment not found");
  const isHolder = await holdsBudgetGrant(actor, { cycleId: budget.cycleId });
  const isFundHolder = await holdsBudgetGrant(actor, { cycleId: null });
  if (!canDecidePayment(actor, entry, isHolder, isFundHolder)) {
    throw new ForbiddenError("Only whoever was paid can confirm a payment");
  }
  return entry;
}

/** Whoever was paid says the money arrived. */
export async function confirmPayment(actor: Member, entryId: string) {
  const entry = await paymentFor(actor, entryId);
  const [updated] = await db
    .update(budgetEntry)
    .set({ status: "confirmed", confirmedBy: actor.id, confirmedAt: new Date() })
    .where(and(eq(budgetEntry.id, entry.id), eq(budgetEntry.status, "pending")))
    .returning();
  if (!updated) throw new ConflictError("That payment has already been decided");
  return updated;
}

/** Whoever was paid says it didn't arrive. */
export async function rejectPayment(actor: Member, entryId: string, input: { note?: string | null } = {}) {
  const entry = await paymentFor(actor, entryId);
  const [updated] = await db
    .update(budgetEntry)
    .set({ status: "rejected", confirmedBy: actor.id, confirmedAt: new Date(), decisionNote: input.note?.trim() || null })
    .where(and(eq(budgetEntry.id, entry.id), eq(budgetEntry.status, "pending")))
    .returning();
  if (!updated) throw new ConflictError("That payment has already been decided");
  return updated;
}

/** The shared budget of an event, if it has one: for pages that start from the event. */
export async function getSharedBudgetForEvent(actor: Member, eventCycleId: string) {
  const budget = await getBudgetCycleForScope(actor, eventCycleId);
  return budget && budget.mode === "shared" ? budget : null;
}
