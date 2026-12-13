import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db, type DbOrTx } from "@/db";
import { budgetEntry, budgetEntryEdit, budgetLine, budgetProposal, member } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { AppError, ConflictError, ForbiddenError, NotFoundError } from "../errors";
import { requireModuleEnabled } from "../modules";
import { getCommunity } from "../settings";
import { getBudgetCycle } from "./cycles";
import { holdsBudgetGrant } from "./owner";
import { formatMoney } from "../money";
import { requireEventTakingPart } from "./proposals";

import { managedLineIds, managesLineSection, requireEntryLine } from "./sections";
import { loansFrom, sameLender } from "./loans";
import { confirmPayment, rejectPayment, sharerIds } from "./shared";

type Member = typeof memberTable.$inferSelect;
type EntryRow = typeof budgetEntry.$inferSelect;
type BudgetCycleRow = Awaited<ReturnType<typeof getBudgetCycle>>;

// The ledger: what actually happened, as opposed to what was planned
// (docs/plans/archive/budget-funds-plan.md D5). One table of entries per scope, an event
// or the community's own budget; a scope's balance is the sum of its *confirmed*
// entries. Entries are never edited or deleted: a correction is an adjustment
// that reverses the entry it undoes, so the original stays visible.
//
// Authority is the grant and nothing else (D13). Recording and confirming money
// use `holdsBudgetGrant` — a real holder of that scope's grant — and never
// `isBudgetOwner`, because the Budget module can be open to everyone, which makes
// every member an "owner" for deciding proposals and would make every member
// someone who confirms, and reads, everybody's money.
//
// Privacy is enforced here, in the read functions, not in the page (D8): the
// totals are open to every member, and an entry is visible only to the scope's
// holder and to the member it concerns. An Admin who isn't a holder is an
// ordinary member here.

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Give the date as YYYY-MM-DD")
  .refine((d) => new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), "That isn't a real date");

export const recordEntryInput = z.object({
  // `contribution` is money a *member* paid in, for the scope it is recorded in
  // (an event, or the community's own budget); `income` is money from anywhere
  // else (D11).
  kind: z.enum(["opening_balance", "expense", "income", "contribution", "loan", "loan_repayment"]),
  // An expense, income or contribution is entered as a positive amount: the kind
  // says which way the money went. An opening balance is whatever the balance
  // was, which is normally positive and is allowed to be anything.
  amount: z.number().int("Amounts are in whole cents"), // cents (src/lib/money.ts)
  // Required for everything but a contribution, which defaults to "Contribution".
  description: z.string().trim().max(300),
  occurredOn: isoDate,
  receiptNote: z.string().trim().max(500).nullable().optional(),
  // The approved proposal an expense spends against.
  proposalId: z.string().uuid().nullable().optional(),
  // The line an expense or income is entered against (a cost line for an
  // expense, an income line for income). Not both a line and a proposal.
  lineId: z.string().uuid().nullable().optional(),
  // Who paid an expense out of their own pocket, or who paid a contribution in.
  // Only the owner can set it; a member's own claim is always about themselves.
  memberId: z.string().uuid().nullable().optional(),
  // An expense paid from the event's own account rather than anyone's pocket:
  // the holder (leaving memberId empty) or a section's manager, in their section.
  paidFromPot: z.boolean().optional(),
  // An expense's receipt: have it, or missing (B11).
  receipt: z.enum(["have", "missing"]).nullable().optional(),
  // "This line is done" (B4): applied when the expense counts.
  lineDone: z.boolean().optional(),
  // "Count it towards my contribution instead of paying me back" (B12).
  asContribution: z.boolean().optional(),
  // Who lent the money, for a loan or a repayment (B7): a member, or the name of
  // someone outside the community.
  lenderMemberId: z.string().uuid().nullable().optional(),
  lenderName: z.string().trim().max(120).nullable().optional(),
});
export type RecordEntryInput = z.infer<typeof recordEntryInput>;

export const rejectEntryInput = z.object({ note: z.string().trim().max(500).nullable().optional() });
export const reverseEntryInput = z.object({ note: z.string().trim().min(1, "Say what is being corrected").max(500) });

// ---------------------------------------------------------------------------
// Scope
// ---------------------------------------------------------------------------

// `budgetCycleId` is an event's budget, or null for the community's own.
type Scope = { cycleId: string | null; budgetCycle: BudgetCycleRow | null };

async function resolveScope(actor: Member, budgetCycleId: string | null): Promise<Scope> {
  requireModuleEnabled(await getCommunity(actor), "budget");
  if (budgetCycleId === null) return { cycleId: null, budgetCycle: null };
  const budgetCycle = await getBudgetCycle(actor, budgetCycleId);
  if (budgetCycle.cycleId === null) {
    throw new ConflictError("The community's own budget has no round — record against the community budget itself");
  }
  return { cycleId: budgetCycle.cycleId, budgetCycle };
}

function scopeCondition(communityId: string, cycleId: string | null) {
  return and(
    eq(budgetEntry.communityId, communityId),
    cycleId === null ? isNull(budgetEntry.cycleId) : eq(budgetEntry.cycleId, cycleId),
  );
}

// ---------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------

// Who may record what:
//
//   the scope's holder   an opening balance (the community's own budget, once),
//                        income, an expense, or a contribution a member paid in
//                        — born confirmed, since the person who confirms is the
//                        person recording it.
//   a section's manager  an expense against a line of their own section (B11's
//                        trust rule), paid by themselves or from the event's
//                        account — born confirmed; the holder can flag it.
//   any other member     an expense on an open event's budget, or a contribution
//                        to an event or to the community's own budget, always
//                        about themselves: they paid something out of pocket and
//                        are asking for it to be counted and paid back, or they
//                        paid money in and want it recorded. Born pending.
//
// With no holder, a member's claim waits: nobody can confirm it, and the Admins
// are told it is waiting (see listBudgetNeedsAction). That is the plan's answer
// to an open module or an unfilled grant, not an oversight.
export async function recordEntry(actor: Member, budgetCycleId: string | null, input: RecordEntryInput) {
  const scope = await resolveScope(actor, budgetCycleId);
  const parsed = recordEntryInput.parse(input);

  if (scope.budgetCycle) {
    await requireEventTakingPart(actor, scope.budgetCycle);
  }
  const holder = await holdsBudgetGrant(actor, { cycleId: scope.cycleId });

  if (!holder) {
    if (scope.cycleId === null && parsed.kind !== "contribution") {
      throw new ForbiddenError("Anyone can record a contribution they made to the community's budget; its other entries are the owner's");
    }
    if (scope.cycleId !== null && parsed.kind !== "expense" && parsed.kind !== "contribution") {
      throw new ForbiddenError("You can add an expense you paid for, or a contribution you made; income and opening balances are recorded by the budget's holder");
    }
  }
  if (parsed.kind !== "contribution" && !parsed.description) {
    throw new AppError("Say what it was for");
  }
  // A shared budget (§6) has no ask, so no contributions, and no loans: what is
  // spent is split among the people sharing it.
  if (scope.budgetCycle?.mode === "shared") {
    if (parsed.kind === "contribution") {
      throw new AppError("This budget is shared: there is no contribution to make, everyone pays their share of what was spent");
    }
    if (parsed.kind === "loan" || parsed.kind === "loan_repayment") {
      throw new AppError("A shared budget doesn't borrow: what is spent is split among the people sharing it");
    }
    if (parsed.asContribution) {
      throw new AppError("This budget is shared: what you paid is settled up with the others, not counted as a contribution");
    }
  }

  if (parsed.kind === "opening_balance") {
    if (scope.cycleId !== null) {
      throw new AppError("An opening balance belongs to the community's own budget, not an event's");
    }
    const [existing] = await db
      .select({ id: budgetEntry.id })
      .from(budgetEntry)
      .where(and(scopeCondition(actor.communityId, null), eq(budgetEntry.kind, "opening_balance")));
    if (existing) {
      throw new ConflictError("The opening balance has already been entered — record income or an expense for anything since");
    }
  } else if (parsed.amount <= 0) {
    throw new AppError("Enter the amount as a positive number — whether it was spent or received is the kind of entry");
  }

  // Whose pocket an expense came out of, or who paid a contribution in. A
  // member's own claim is about them; the owner may name someone, and must for a
  // contribution, since a contribution is always somebody's.
  // A section's manager entering an expense against their own section's line
  // counts at once, like the holder (B11).
  const manager =
    !holder && parsed.kind === "expense" && Boolean(parsed.lineId) && scope.cycleId !== null
      ? await managesLineSection(actor, parsed.lineId!)
      : false;
  const countsNow = holder || manager;

  if (parsed.paidFromPot && !countsNow) {
    throw new ForbiddenError("Only the budget's holder or the section's manager can enter what the event's account paid for");
  }
  if (parsed.paidFromPot && parsed.kind !== "expense") {
    throw new AppError("Only an expense is paid from the event's account");
  }

  let memberId: string | null = null;
  if (parsed.paidFromPot) {
    if (parsed.memberId) throw new AppError("Say who paid it, or that the event's account did, not both");
  } else if (!holder) {
    memberId = actor.id;
  } else if (parsed.kind === "contribution" && !parsed.memberId) {
    throw new AppError("Say who paid it");
  } else if (parsed.memberId) {
    const [m] = await db
      .select({ id: member.id })
      .from(member)
      .where(and(eq(member.id, parsed.memberId), eq(member.communityId, actor.communityId)));
    if (!m) throw new NotFoundError("Member not found in your community");
    memberId = m.id;
  }
  if (parsed.kind !== "expense" && parsed.kind !== "contribution" && memberId !== null) {
    throw new AppError("Only an expense or a contribution is about a member");
  }
  if (parsed.lineDone && (parsed.kind !== "expense" || !parsed.lineId)) {
    throw new AppError("Only an expense against a line can mark the line done");
  }
  if (parsed.asContribution && (parsed.kind !== "expense" || memberId === null)) {
    throw new AppError("Only an expense someone paid out of their own pocket can count towards their contribution");
  }
  if (parsed.receipt && parsed.kind !== "expense") {
    throw new AppError("Only an expense has a receipt to keep");
  }

  // A loan and its repayment name the lender, and are the holder's to record.
  const isLoan = parsed.kind === "loan" || parsed.kind === "loan_repayment";
  let lenderMemberId: string | null = null;
  let lenderName: string | null = null;
  if (isLoan) {
    if (scope.cycleId === null) {
      throw new AppError("Loans are taken by an event for its projects, and paid back by a later event");
    }
    lenderName = parsed.lenderName || null;
    if (parsed.lenderMemberId) {
      if (lenderName) throw new AppError("Name the lender once: a member, or someone outside the community");
      const [m] = await db
        .select({ id: member.id })
        .from(member)
        .where(and(eq(member.id, parsed.lenderMemberId), eq(member.communityId, actor.communityId)));
      if (!m) throw new NotFoundError("Member not found in your community");
      lenderMemberId = m.id;
    } else if (!lenderName) {
      throw new AppError("Say who lent it");
    }
    if (parsed.kind === "loan_repayment") {
      const owing = (await loansFrom(actor.communityId)).find((l) => sameLender(l, { lenderMemberId, lenderName }));
      if (!owing || owing.outstanding <= 0) throw new ConflictError("Nothing is owed to that lender");
      if (parsed.amount > owing.outstanding) {
        throw new AppError(`${formatMoney(owing.outstanding)} is still owed to them; pay back no more than that`);
      }
    }
  } else if (parsed.lenderMemberId || parsed.lenderName) {
    throw new AppError("Only a loan or its repayment has a lender");
  }

  if (parsed.lineId) {
    if (parsed.proposalId) {
      throw new AppError("An expense goes against a line or a proposal, not both");
    }
    if (parsed.kind === "loan") throw new AppError("A loan goes against the project it pays for, not a line");
    await requireEntryLine(actor, scope.cycleId, parsed.lineId, parsed.kind === "loan_repayment" ? "expense" : parsed.kind);
  }

  if (parsed.proposalId) {
    if (parsed.kind !== "expense" && parsed.kind !== "loan") {
      throw new AppError("Only an expense, or the loan that pays for it, can be tied to a project");
    }
    const [proposal] = await db
      .select()
      .from(budgetProposal)
      .where(and(eq(budgetProposal.id, parsed.proposalId), eq(budgetProposal.communityId, actor.communityId)));
    if (!proposal) throw new NotFoundError("Proposal not found");
    if (proposal.status !== "approved") {
      throw new ConflictError(`${parsed.kind === "loan" ? "A loan" : "An expense"} can only be tied to an approved project`);
    }
    if (proposal.kind !== "spending") {
      throw new AppError(`${parsed.kind === "loan" ? "A loan" : "An expense"} can only be tied to a project — a funding request has already moved its money`);
    }
    if (proposal.cycleId !== scope.cycleId) {
      throw new AppError("That proposal belongs to a different budget");
    }
  }

  const signed = parsed.kind === "expense" || parsed.kind === "loan_repayment" ? -parsed.amount : parsed.amount;
  const [created] = await db
    .insert(budgetEntry)
    .values({
      communityId: actor.communityId,
      cycleId: scope.cycleId,
      kind: parsed.kind,
      amount: signed,
      status: countsNow ? "confirmed" : "pending",
      memberId,
      submittedBy: actor.id,
      confirmedBy: countsNow ? actor.id : null,
      confirmedAt: countsNow ? new Date() : null,
      receipt: parsed.kind === "expense" ? (parsed.receipt ?? null) : null,
      closesLine: parsed.lineDone ?? false,
      asContribution: parsed.asContribution ?? false,
      description: parsed.description || "Contribution",
      occurredOn: parsed.occurredOn,
      receiptNote: parsed.receiptNote || null,
      proposalId: parsed.proposalId ?? null,
      lineId: parsed.lineId ?? null,
      lenderMemberId,
      lenderName,
    })
    .returning();
  if (countsNow) await applyWhenCounted(actor, created);
  return created;
}

// What an expense asked for that waits until it counts: closing its line, and
// offsetting it against the payer's contribution.
async function applyWhenCounted(actor: Member, entry: EntryRow, executor: DbOrTx = db) {
  if (entry.closesLine && entry.lineId) {
    await executor
      .update(budgetLine)
      .set({ doneAt: new Date(), doneBy: actor.id })
      .where(and(eq(budgetLine.id, entry.lineId), isNull(budgetLine.doneAt)));
  }
  if (entry.asContribution && entry.memberId) {
    await writeOffset(actor, entry.cycleId, entry.memberId, -entry.amount, entry.occurredOn, `Counted as a contribution: ${entry.description}`, executor);
  }
}

// Money owed to a member, settled by counting it as what they paid in (B12): a
// reimbursement and a contribution for the same amount, written as one pair.
// No cash moves; what they're owed falls and what they've contributed rises.
async function writeOffset(actor: Member, cycleId: string | null, memberId: string, amount: number, occurredOn: string, description: string, executor: DbOrTx = db) {
  const offsetId = crypto.randomUUID();
  const common = {
    communityId: actor.communityId,
    cycleId,
    status: "confirmed" as const,
    memberId,
    submittedBy: actor.id,
    confirmedBy: actor.id,
    confirmedAt: new Date(),
    description,
    occurredOn,
    offsetId,
  };
  await executor.insert(budgetEntry).values([
    { ...common, kind: "reimbursement", amount: -amount },
    { ...common, kind: "contribution", amount },
  ]);
}

// ---------------------------------------------------------------------------
// Deciding, correcting, reimbursing
// ---------------------------------------------------------------------------

async function getEntry(actor: Member, entryId: string) {
  const [row] = await db
    .select()
    .from(budgetEntry)
    .where(and(eq(budgetEntry.id, entryId), eq(budgetEntry.communityId, actor.communityId)));
  if (!row) throw new NotFoundError("Entry not found");
  requireModuleEnabled(await getCommunity(actor), "budget");
  return row;
}

// A holder of the entry's own scope, and nobody else: an event's owner cannot
// touch the community's money, nor the community's owner an event's.
async function requireEntryHolder(actor: Member, entry: EntryRow) {
  if (!(await holdsBudgetGrant(actor, { cycleId: entry.cycleId }))) {
    throw new ForbiddenError("Only a holder of this budget can do that");
  }
}

export async function confirmEntry(actor: Member, entryId: string) {
  const entry = await getEntry(actor, entryId);
  // A payment is confirmed by whoever was paid, not by the holder as such.
  if (entry.kind === "payment") return confirmPayment(actor, entryId);
  await requireEntryHolder(actor, entry);
  if (entry.status !== "pending") {
    throw new ConflictError("That entry has already been decided");
  }
  // Several tasks may hold the budget, so two holders can confirm at once. The
  // status check above is only a courtesy: this guarded update is the atomic
  // gate, and what the entry asks for once it counts (closing its line, an
  // offset against a contribution) happens in the same transaction, so the
  // loser applies nothing a second time.
  return db.transaction(async (tx) => {
    const [updated] = await tx
      .update(budgetEntry)
      .set({ status: "confirmed", confirmedBy: actor.id, confirmedAt: new Date() })
      .where(and(eq(budgetEntry.id, entryId), eq(budgetEntry.status, "pending")))
      .returning();
    if (!updated) throw new ConflictError("That entry has already been decided");
    await applyWhenCounted(actor, updated, tx);
    return updated;
  });
}

// Rejecting keeps the row, marked rejected, so there is a trail.
export async function rejectEntry(actor: Member, entryId: string, input: z.infer<typeof rejectEntryInput> = {}) {
  const entry = await getEntry(actor, entryId);
  if (entry.kind === "payment") return rejectPayment(actor, entryId, input);
  await requireEntryHolder(actor, entry);
  if (entry.status !== "pending") {
    throw new ConflictError("That entry has already been decided");
  }
  const parsed = rejectEntryInput.parse(input);
  const [updated] = await db
    .update(budgetEntry)
    .set({ status: "rejected", confirmedBy: actor.id, confirmedAt: new Date(), decisionNote: parsed.note || null })
    .where(and(eq(budgetEntry.id, entryId), eq(budgetEntry.status, "pending")))
    .returning();
  if (!updated) throw new ConflictError("That entry has already been decided");
  return updated;
}

// Entries are never edited or deleted. A correction is an adjustment for the
// opposite amount that points at the entry it undoes, carrying the same
// proposal and member so every total nets out; the original stays visible.
export async function reverseEntry(actor: Member, entryId: string, input: z.infer<typeof reverseEntryInput>) {
  const entry = await getEntry(actor, entryId);
  await requireEntryHolder(actor, entry);
  const parsed = reverseEntryInput.parse(input);

  if (entry.status !== "confirmed") {
    throw new ConflictError("Only a confirmed entry can be reversed — a pending one can be rejected instead");
  }
  if (entry.reversesEntryId) {
    throw new ConflictError("That is already a reversal — record a new entry for what is right");
  }
  if (entry.kind === "opening_balance") {
    throw new ConflictError("The opening balance can't be reversed — record income or an expense for the difference");
  }
  if (entry.kind === "payment") {
    throw new ConflictError("A payment can't be reversed — record a payment back the other way");
  }
  const today = new Date().toISOString().slice(0, 10);
  // Two holders can reverse the same entry at once, and a reversal posted twice
  // would undo it twice. Take the entry's row lock, then look for an existing
  // reversal: the second caller waits here and finds the first one's.
  return db.transaction(async (tx) => {
    await tx.select({ id: budgetEntry.id }).from(budgetEntry).where(eq(budgetEntry.id, entryId)).for("update");
    const [already] = await tx.select({ id: budgetEntry.id }).from(budgetEntry).where(eq(budgetEntry.reversesEntryId, entryId));
    if (already) {
      throw new ConflictError("That entry has already been reversed");
    }
    // The two halves of an offset are undone together, so what a member is owed
    // and what they contributed never disagree.
    if (entry.offsetId) {
      const halves = await tx.select().from(budgetEntry).where(eq(budgetEntry.offsetId, entry.offsetId));
      const partner = halves.find((h) => h.id !== entry.id && !h.reversesEntryId);
      if (partner) {
        const [partnerReversed] = await tx.select({ id: budgetEntry.id }).from(budgetEntry).where(eq(budgetEntry.reversesEntryId, partner.id));
        if (!partnerReversed) await insertReversal(actor, partner, parsed.note, today, tx);
      }
    }
    return insertReversal(actor, entry, parsed.note, today, tx);
  });
}

async function insertReversal(actor: Member, entry: EntryRow, note: string, today: string, executor: DbOrTx = db) {
  const [created] = await executor
    .insert(budgetEntry)
    .values({
      communityId: actor.communityId,
      cycleId: entry.cycleId,
      // A reimbursement's reversal is a reimbursement too, so everything that
      // leaves reimbursements out of a balance leaves it out as well.
      kind: entry.kind === "reimbursement" ? "reimbursement" : "adjustment",
      amount: -entry.amount,
      status: "confirmed",
      memberId: entry.memberId,
      submittedBy: actor.id,
      confirmedBy: actor.id,
      confirmedAt: new Date(),
      decisionNote: note,
      description: `Reversal of: ${entry.description}`,
      occurredOn: today,
      proposalId: entry.proposalId,
      lineId: entry.lineId,
      lenderMemberId: entry.lenderMemberId,
      lenderName: entry.lenderName,
      reversesEntryId: entry.id,
    })
    .returning();
  return created;
}

export const payBackInput = z.object({
  memberId: z.string().uuid(),
  amount: z.number().int("Amounts are in whole cents").positive("Enter what was paid back"),
  // Paid back in money, or counted towards their contribution instead (B12).
  how: z.enum(["paid", "contribution"]).default("paid"),
  occurredOn: isoDate.optional(),
  note: z.string().trim().max(300).nullable().optional(),
});

/**
 * The holder pays a member back some or all of what they're owed (B12). It is a
 * reimbursement entry, partial allowed but never more than is owed; or, with
 * `how: "contribution"`, the amount counts as what they paid in instead.
 */
export async function payBack(actor: Member, budgetCycleId: string | null, input: z.input<typeof payBackInput>) {
  const scope = await resolveScope(actor, budgetCycleId);
  const parsed = payBackInput.parse(input);
  if (!(await holdsBudgetGrant(actor, { cycleId: scope.cycleId }))) {
    throw new ForbiddenError("Only a holder of this budget can pay people back");
  }
  if (scope.budgetCycle?.settledAt) {
    throw new ConflictError("This budget is settled; its books are closed");
  }
  if (scope.budgetCycle?.mode === "shared") {
    throw new ConflictError("In a shared budget people settle up with each other, not with the event's account");
  }
  const occurredOn = parsed.occurredOn ?? new Date().toISOString().slice(0, 10);
  // Two holders can pay the same person back at once, and each would see the
  // full amount still owed. One lock per budget scope makes the second look
  // again after the first has been written.
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('orchard:budget:pay-back'), hashtext(${`${actor.communityId}:${scope.cycleId ?? "community"}`}))`,
    );
    const owed = (await getOwed(actor, budgetCycleId)).find((o) => o.memberId === parsed.memberId);
    if (!owed || owed.owed <= 0) throw new ConflictError("They aren't owed anything from this budget");
    if (parsed.amount > owed.owed) {
      throw new AppError(`They're owed ${formatMoney(owed.owed)}; pay back no more than that`);
    }
    if (parsed.how === "contribution") {
      await writeOffset(actor, scope.cycleId, parsed.memberId, parsed.amount, occurredOn, parsed.note || "Counted as a contribution from what they were owed", tx);
      return;
    }
    await tx.insert(budgetEntry).values({
      communityId: actor.communityId,
      cycleId: scope.cycleId,
      kind: "reimbursement",
      amount: -parsed.amount,
      status: "confirmed",
      memberId: parsed.memberId,
      submittedBy: actor.id,
      confirmedBy: actor.id,
      confirmedAt: new Date(),
      description: parsed.note || "Paid back",
      occurredOn,
    });
  });
}

export const flagEntryInput = z.object({ note: z.string().trim().min(1, "Say what to look at").max(300) });

// The holder marks a counted entry to look at again (B11's other half of the
// trust rule). It still counts; the flag is a note, cleared when settled.
export async function flagEntry(actor: Member, entryId: string, input: z.infer<typeof flagEntryInput> | null) {
  const entry = await getEntry(actor, entryId);
  await requireEntryHolder(actor, entry);
  if (input === null) {
    const [updated] = await db
      .update(budgetEntry)
      .set({ flaggedAt: null, flaggedBy: null, flagNote: null })
      .where(eq(budgetEntry.id, entryId))
      .returning();
    return updated;
  }
  const parsed = flagEntryInput.parse(input);
  if (entry.status !== "confirmed") throw new ConflictError("Only a counted entry can be flagged — a waiting one can be rejected");
  const [updated] = await db
    .update(budgetEntry)
    .set({ flaggedAt: new Date(), flaggedBy: actor.id, flagNote: parsed.note })
    .where(eq(budgetEntry.id, entryId))
    .returning();
  return updated;
}

export const editPendingEntryInput = z.object({
  amount: z.number().int("Amounts are in whole cents").positive("Enter the amount as a positive number").optional(),
  description: z.string().trim().min(1, "Say what it was for").max(300).optional(),
  occurredOn: isoDate.optional(),
  receipt: z.enum(["have", "missing"]).nullable().optional(),
  receiptNote: z.string().trim().max(500).nullable().optional(),
  lineId: z.string().uuid().nullable().optional(),
});

/**
 * Whoever entered a pending entry can change it until it is decided (B11), and
 * each change keeps what it was before in `budget_entry_edit`. A counted entry
 * is corrected by a reversal, as ever.
 */
export async function editPendingEntry(actor: Member, entryId: string, input: z.input<typeof editPendingEntryInput>) {
  const entry = await getEntry(actor, entryId);
  if (entry.submittedBy !== actor.id) throw new ForbiddenError("Only whoever entered it can change it");
  if (entry.status !== "pending") throw new ConflictError("It has been decided; ask the budget's holder to correct it");
  const parsed = editPendingEntryInput.parse(input);
  if (entry.kind === "payment" && parsed.lineId) throw new AppError("A payment between people isn't on a line");
  if (parsed.lineId) await requireEntryLine(actor, entry.cycleId, parsed.lineId, entry.kind);
  if (parsed.lineId === null && entry.closesLine) throw new AppError("It marks its line done; keep a line, or untick that first");
  if (parsed.receipt !== undefined && entry.kind !== "expense") throw new AppError("Only an expense has a receipt to keep");

  const next: Partial<EntryRow> = {};
  if (parsed.amount !== undefined) next.amount = entry.kind === "expense" ? -parsed.amount : parsed.amount;
  if (parsed.description !== undefined) next.description = parsed.description;
  if (parsed.occurredOn !== undefined) next.occurredOn = parsed.occurredOn;
  if (parsed.receipt !== undefined) next.receipt = parsed.receipt;
  if (parsed.receiptNote !== undefined) next.receiptNote = parsed.receiptNote || null;
  if (parsed.lineId !== undefined) next.lineId = parsed.lineId;
  const before = Object.fromEntries(
    Object.entries(next)
      .filter(([k, v]) => entry[k as keyof EntryRow] !== v)
      .map(([k]) => [k, entry[k as keyof EntryRow]]),
  );
  if (Object.keys(before).length === 0) return entry;
  await db.insert(budgetEntryEdit).values({ entryId, editedBy: actor.id, before });
  const [updated] = await db.update(budgetEntry).set(next).where(eq(budgetEntry.id, entryId)).returning();
  return updated;
}

export async function listEntryEdits(actor: Member, entryId: string) {
  const entry = await getEntry(actor, entryId);
  const holder = await holdsBudgetGrant(actor, { cycleId: entry.cycleId });
  if (!holder && entry.submittedBy !== actor.id && entry.memberId !== actor.id) throw new NotFoundError("Entry not found");
  return db.select().from(budgetEntryEdit).where(eq(budgetEntryEdit.entryId, entryId)).orderBy(desc(budgetEntryEdit.editedAt));
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export interface BudgetEntryView {
  entry: EntryRow;
  /** Who paid it out of pocket, or paid it in. */
  memberName: string | null;
  /** For a loan or a repayment: who lent the money (B7). */
  lenderName: string | null;
  /** For a payment in a shared budget (§6): who paid, and who was paid. */
  payment: { from: string; to: string } | null;
  submitterName: string;
  /** The id of the reversal that undoes it, if one does. */
  reversedBy: string | null;
}

// The entries the actor may see: all of them for the scope's holder; for a
// section's manager, the entries against their sections' lines; and for
// anyone else only the ones they put in or that are about them — "a member sees
// their own expenses and what became of them" (D8). Nobody else's amounts, and
// not an Admin's by virtue of being one.
export async function listBudgetEntries(
  actor: Member,
  budgetCycleId: string | null,
): Promise<{ entries: BudgetEntryView[]; asHolder: boolean }> {
  const scope = await resolveScope(actor, budgetCycleId);
  const asHolder = await holdsBudgetGrant(actor, { cycleId: scope.cycleId });

  const rows = await db
    .select()
    .from(budgetEntry)
    .where(scopeCondition(actor.communityId, scope.cycleId))
    .orderBy(desc(budgetEntry.occurredOn), desc(budgetEntry.createdAt));

  // A section's manager also sees what was spent in their own sections (§5).
  const managed = asHolder || scope.cycleId === null ? new Set<string>() : await managedLineIds(actor, scope.cycleId);
  // In a shared budget everyone sharing it sees every entry (§6): splitting in
  // private can't work.
  const sharing = !asHolder && scope.budgetCycle?.mode === "shared" && (await sharerIds(scope.budgetCycle)).includes(actor.id);
  const visible = asHolder || sharing
    ? rows
    : rows.filter(
        (r) =>
          r.submittedBy === actor.id ||
          r.memberId === actor.id ||
          // Whoever was paid sees the payment.
          r.counterpartyMemberId === actor.id ||
          // A lender sees the loans they made, and what was paid back to them.
          r.lenderMemberId === actor.id ||
          (r.lineId !== null && managed.has(r.lineId)),
      );
  if (visible.length === 0) return { entries: [], asHolder };

  const members = await db.select({ id: member.id, name: member.name }).from(member).where(eq(member.communityId, actor.communityId));
  const nameOf = new Map(members.map((m) => [m.id, m.name] as const));
  const reversedBy = new Map(rows.filter((r) => r.reversesEntryId).map((r) => [r.reversesEntryId!, r.id] as const));

  return {
    asHolder,
    entries: visible.map((entry) => ({
      entry,
      memberName: entry.memberId ? (nameOf.get(entry.memberId) ?? null) : null,
      lenderName: entry.lenderMemberId ? (nameOf.get(entry.lenderMemberId) ?? null) : entry.lenderName,
      payment:
        entry.kind === "payment"
          ? {
              from: partyName(entry.payerParty, entry.memberId, nameOf),
              to: partyName(entry.payeeParty, entry.counterpartyMemberId, nameOf),
            }
          : null,
      submitterName: nameOf.get(entry.submittedBy) ?? "—",
      reversedBy: reversedBy.get(entry.id) ?? null,
    })),
  };
}

// What an entry counts as once reversals are looked through: an adjustment that
// undoes an expense is still, for totals, part of what was spent.
function partyName(party: string | null, memberId: string | null, nameOf: Map<string, string>) {
  if (party === "member" && memberId) return nameOf.get(memberId) ?? "—";
  return party === "fund" ? "the community's budget" : "the event's account";
}

export function effectiveKind(row: EntryRow, byId: Map<string, EntryRow>) {
  return row.reversesEntryId ? (byId.get(row.reversesEntryId)?.kind ?? row.kind) : row.kind;
}

export interface Owed {
  memberId: string;
  name: string;
  /** What they paid out of pocket that counts, net of reversals. */
  fronted: number;
  /** What has been paid back, or counted as their contribution. */
  paidBack: number;
  /** fronted − paidBack: what they're still owed (negative if paid back too much). */
  owed: number;
  /** Their expenses still waiting for the holder. */
  waiting: number;
}

/**
 * What a confirmed entry does to its scope's cash: the event's account, or the
 * community's. Paying someone back settles what was already counted as spent,
 * so it moves nothing here. A payment in a shared budget (§6) moves cash only
 * when the scope's own account is one of its sides; and in a shared budget an
 * expense a member paid for came out of their pocket, not the account, and is
 * settled between the people sharing, so it doesn't move the account either.
 */
export function cashEffect(row: EntryRow, kind: string, shared: boolean) {
  if (row.status !== "confirmed" || row.kind === "reimbursement") return 0;
  if (row.kind === "payment") {
    const account = row.cycleId === null ? "fund" : "pot";
    return (row.payeeParty === account ? row.amount : 0) - (row.payerParty === account ? row.amount : 0);
  }
  if (shared && kind === "expense" && row.memberId !== null) return 0;
  return row.amount;
}

/**
 * What each member is owed by a budget (B12). An expense marked paid back
 * before reimbursements were entries (`reimbursed_at` with no reimbursement
 * written) is left out, since it was settled the old way.
 */
export function owedFrom(rows: EntryRow[]): Map<string, Omit<Owed, "name">> {
  const byId = new Map(rows.map((r) => [r.id, r] as const));
  const out = new Map<string, Omit<Owed, "name">>();
  const of = (memberId: string) => {
    const o = out.get(memberId) ?? { memberId, fronted: 0, paidBack: 0, owed: 0, waiting: 0 };
    out.set(memberId, o);
    return o;
  };
  for (const r of rows) {
    if (!r.memberId) continue;
    const kind = effectiveKind(r, byId);
    if (r.status === "pending" && kind === "expense") of(r.memberId).waiting -= r.amount;
    if (r.status !== "confirmed") continue;
    if (kind === "expense" && !r.reimbursedAt) of(r.memberId).fronted -= r.amount;
    if (r.kind === "reimbursement") of(r.memberId).paidBack -= r.amount;
  }
  for (const o of out.values()) o.owed = o.fronted - o.paidBack;
  return out;
}

/**
 * Who this budget owes, and how much. The holder sees everyone; anyone else only
 * themselves (D8). Only people with something owed, paid back or waiting.
 */
export async function getOwed(actor: Member, budgetCycleId: string | null): Promise<Owed[]> {
  const scope = await resolveScope(actor, budgetCycleId);
  if (scope.budgetCycle?.mode === "shared") return [];
  const holder = await holdsBudgetGrant(actor, { cycleId: scope.cycleId });
  const rows = await db.select().from(budgetEntry).where(scopeCondition(actor.communityId, scope.cycleId));
  const owed = [...owedFrom(rows).values()].filter(
    (o) => (holder || o.memberId === actor.id) && (o.owed !== 0 || o.waiting !== 0 || o.fronted !== 0),
  );
  if (owed.length === 0) return [];
  const members = await db.select({ id: member.id, name: member.name }).from(member).where(eq(member.communityId, actor.communityId));
  const nameOf = new Map(members.map((m) => [m.id, m.name] as const));
  return owed
    .map((o) => ({ ...o, name: nameOf.get(o.memberId) ?? "—" }))
    .sort((a, b) => b.owed - a.owed || a.name.localeCompare(b.name));
}

export interface BudgetMoney {
  /** The sum of confirmed entries. */
  balance: number;
  /** Money recorded as income: from anywhere but a member's contribution. */
  income: number;
  /** Money members paid in as contributions, net of anything reversed. */
  contributed: number;
  /**
   * Net money moved between this budget and the other scope: for an event, what the
   * community's budget allocated to it (positive) less any surplus it returned
   * (negative); for the community's own budget, the reverse.
   */
  transfers: number;
  /** Money recorded as spent, net of anything reversed, loan repayments included. */
  spent: number;
  /** Borrowed for this budget's projects, net of anything reversed (B7). */
  borrowed: number;
  /** What members are still owed for things they paid for, in total. Names no one. */
  owed: number;
  /** Entries waiting for the holder, or null for anyone who isn't one. */
  pendingCount: number | null;
  /** Per approved proposal: what was approved and what has been spent against it. */
  proposals: { proposalId: string; approved: number; spent: number }[];
  /** Approved and not yet spent, over the approved proposals still open. */
  committed: number;
  /** balance less committed. */
  available: number;
}

// The totals, open to every member (D8). `budgetCycleId` is an event's budget,
// or null for the community's own. None of it names a member or an entry.
export async function getBudgetMoney(actor: Member, budgetCycleId: string | null): Promise<BudgetMoney> {
  const scope = await resolveScope(actor, budgetCycleId);
  const rows = await db.select().from(budgetEntry).where(scopeCondition(actor.communityId, scope.cycleId));
  const byId = new Map(rows.map((r) => [r.id, r] as const));
  // Paying someone back settles what the budget already counted as spent, so it
  // never moves the balance or the spending.
  const confirmed = rows.filter((r) => r.status === "confirmed" && r.kind !== "reimbursement");
  const shared = scope.budgetCycle?.mode === "shared";

  const balance = rows.reduce((sum, r) => sum + cashEffect(r, effectiveKind(r, byId), shared), 0);
  const income = confirmed.filter((r) => effectiveKind(r, byId) === "income").reduce((sum, r) => sum + r.amount, 0);
  const contributed = confirmed.filter((r) => effectiveKind(r, byId) === "contribution").reduce((sum, r) => sum + r.amount, 0);
  const transfers = confirmed.filter((r) => r.kind === "allocation" || r.kind === "settlement").reduce((sum, r) => sum + r.amount, 0);
  // `0 -` rather than a leading minus: negating a sum of zero gives -0, which
  // reads as "-0" on the page.
  const spent =
    0 -
    confirmed
      .filter((r) => ["expense", "loan_repayment"].includes(effectiveKind(r, byId)))
      .reduce((sum, r) => sum + r.amount, 0);
  const borrowed = confirmed.filter((r) => effectiveKind(r, byId) === "loan").reduce((sum, r) => sum + r.amount, 0);

  const approved = await db
    .select()
    .from(budgetProposal)
    .where(
      and(
        eq(budgetProposal.communityId, actor.communityId),
        eq(budgetProposal.status, "approved"),
        // Only spending proposals set money aside. A funding request moves its
        // money the moment it is approved, so it is never a commitment.
        eq(budgetProposal.kind, "spending"),
        scope.cycleId === null ? isNull(budgetProposal.cycleId) : eq(budgetProposal.cycleId, scope.cycleId),
      ),
    );
  const proposals = approved.map((p) => ({
    proposalId: p.id,
    approved: p.approvedAmount ?? 0,
    // Net of reversals, which carry the proposal of the entry they undo.
    spent: 0 - confirmed.filter((r) => r.proposalId === p.id && effectiveKind(r, byId) !== "loan").reduce((sum, r) => sum + r.amount, 0),
  }));
  const committed = proposals.reduce((sum, p) => sum + Math.max(0, p.approved - p.spent), 0);

  const holder = await holdsBudgetGrant(actor, { cycleId: scope.cycleId });
  return {
    balance,
    income,
    contributed,
    transfers,
    spent,
    borrowed,
    // In a shared budget nobody is paid back by the event: the people sharing
    // settle up between themselves (getSharedBalances).
    owed: shared ? 0 : [...owedFrom(rows).values()].reduce((sum, o) => sum + Math.max(0, o.owed), 0),
    pendingCount: holder ? rows.filter((r) => r.status === "pending").length : null,
    proposals,
    committed,
    available: balance - committed,
  };
}

// The balance alone: the sum of confirmed entries. Open to every member, like
// the rest of the totals.
export async function getScopeBalance(actor: Member, budgetCycleId: string | null): Promise<number> {
  return (await getBudgetMoney(actor, budgetCycleId)).balance;
}
