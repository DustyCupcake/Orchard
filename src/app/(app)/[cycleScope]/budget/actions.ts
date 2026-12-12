"use server";

import { ZodError } from "zod";
import { eventInstantFromLocal } from "@/lib/cycles";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireMember as requireRealMember } from "@/lib/api";
import { assertNotViewingAs } from "@/lib/view-as";
import {
  confirmPayment,
  recordPayment,
  rejectPayment,
  setBudgetMode,
  setOptOut,
  setSharer,
  setProjectLoanShare,
  approveBudgetProposal,
  closeBudgetProposal,
  confirmEntry,
  declineBudgetProposal,
  getBudgetCycle,
  editPendingEntry,
  flagEntry,
  payBack,
  publishBudgetAsk,
  recordEntry,
  recordEntryInput,
  rejectEntry,
  requestEventAllocation,
  reverseEntry,
  settleEventBudget,
  setBudgetProposalSupport,
  submitBudgetProposal,
  submitBudgetProposalInput,
  updateBudgetCycle,
  updateBudgetCycleInput,
  updateBudgetProposal,
  updateBudgetProposalInput,
  withdrawBudgetProposal,
} from "@/lib/budget";
import { AppError } from "@/lib/errors";
import { parseMoneyOrThrow } from "@/lib/money";
import { parseAskField } from "./format";
import { budgetPath, COMMUNITY_BUDGET_SCOPE } from "./paths";

// LineItemsEditor.tsx mirrors its row state into one hidden JSON
// input — same "real <form>, client component only produces the
// payload, the Server Action's own Zod schema is the actual
// validation" shape settings/actions.ts's parseFieldsJson already
// established for FormBuilder. JSON.parse failing here means the
// hidden input itself is malformed (a bug, or a request built by
// hand) rather than anything a user typed — lineItemInput inside
// submitBudgetProposalInput etc. is what actually validates each
// item's label/amount/quantity/branchId.
//
// Each item's `amount` arrives as the text the person typed ("74,95"), and is
// turned into cents here, naming the line whose amount isn't one.
function parseLineItemsJson(raw: string): unknown {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw || "[]");
    if (!Array.isArray(parsed)) throw new Error("not an array");
  } catch {
    throw new AppError("Invalid line items — try reloading the page");
  }
  return (parsed as unknown[]).map((item) => {
    if (typeof item !== "object" || item === null) return item;
    const { amount, label } = item as { amount?: unknown; label?: unknown };
    if (typeof amount !== "string" && typeof amount !== "number") return item;
    const name = typeof label === "string" && label.trim() ? `"${label.trim()}"` : "a line item";
    if (typeof amount === "string" && amount.trim() === "") throw new AppError(`Give ${name} an amount`);
    return { ...item, amount: parseMoneyOrThrow(amount, `the amount for ${name}`) };
  });
}

// A proposal with nothing in the line items editor reaches the schema as
// an empty array, whose own message ("expected array to have >=1 items")
// means nothing to the person who left the rows blank.
function parseProposalLineItemsJson(raw: string): unknown {
  const items = parseLineItemsJson(raw) as unknown[];
  if (items.length === 0) {
    throw new AppError("Add at least one line item with a label and an amount");
  }
  return items;
}

// Every form on this page carries a hidden `cycleScope` field so a
// redirect after submitting lands back on the exact scoped URL it came
// from (docs/plans/development-plan.md's Phase 65) — never the bare /budget,
// which could bounce through the redirect shim to a *different*
// default scope. budgetPath also knows the community's own budget lives at
// /budget/fund and not at /fund/budget.
//
// `compose` names the form a refused submission came from ("proposal"), so the
// error lands back on that open form rather than on the page behind it. `edit`
// keeps a refused budget edit on the edit screen — throwing the person back to
// the overview would lose everything they just typed.
function redirectWithError(cycleScope: string, err: unknown, compose?: string, edit = false): never {
  const page = edit ? `${budgetPath(cycleScope)}/edit` : budgetPath(cycleScope);
  const back = `${page}?${compose ? `compose=${compose}&` : ""}error=`;
  if (err instanceof ZodError) {
    redirect(back + encodeURIComponent(err.issues[0]?.message ?? "Invalid input"));
  }
  if (err instanceof AppError) {
    redirect(back + encodeURIComponent(err.message));
  }
  throw err;
}

// Every write in this file goes through requireMember() below rather than the
// raw @/lib/api import directly, so a session actively rendering as someone
// else can never perform one -- "disabled at the UI layer [...] and
// re-checked/rejected server-side regardless." See src/lib/view-as.ts.
async function requireMember() {
  const actor = await requireRealMember();
  await assertNotViewingAs();
  return actor;
}

// Owner-only, enforced inside updateBudgetCycle — lets the title and deadline
// be corrected after creation. A blank title is left as it was.
export async function updateBudgetCycleAction(formData: FormData) {
  const actor = await requireMember();
  const budgetCycleId = String(formData.get("budgetCycleId"));
  const cycleScope = String(formData.get("cycleScope") ?? "active");

  try {
    const titleRaw = String(formData.get("title") ?? "").trim();
    const deadlineRaw = String(formData.get("proposalDeadline") ?? "").trim();
    // "No deadline" is a real choice, not an absent field: it clears one
    // that was set. A blank date field alone still means "leave it".
    const noDeadline = formData.get("noDeadline") === "on";
    const input = updateBudgetCycleInput.parse({
      title: titleRaw || undefined,
      proposalDeadline: noDeadline
        ? null
        : deadlineRaw
          ? await eventInstantFromLocal(actor.communityId, (await getBudgetCycle(actor, budgetCycleId)).cycleId, deadlineRaw)
          : undefined,
    });
    await updateBudgetCycle(actor, budgetCycleId, input);
  } catch (err) {
    redirectWithError(cycleScope, err, undefined, formData.get("returnTo") === "edit");
  }

  revalidatePath(budgetPath(cycleScope));
  revalidatePath(`${budgetPath(cycleScope)}/edit`);
  redirect(`${budgetPath(cycleScope)}?cycleUpdated=1`);
}

// The holder publishes the average asked (docs/plans/budget-overhaul-plan.md
// B9). An empty field takes the ask back.
export async function publishBudgetAskAction(formData: FormData) {
  const actor = await requireMember();
  const budgetCycleId = String(formData.get("budgetCycleId"));
  const cycleScope = String(formData.get("cycleScope") ?? "active");
  try {
    await publishBudgetAsk(actor, budgetCycleId, { amount: parseAskField(formData.get("amount") ?? "") ?? null });
  } catch (err) {
    redirectWithError(cycleScope, err);
  }
  revalidatePath(budgetPath(cycleScope));
  redirect(`${budgetPath(cycleScope)}?askPublished=1`);
}

// Who the plan is spread over (B8). Empty goes back to counting who's coming.
export async function setBudgetPeopleAction(formData: FormData) {
  const actor = await requireMember();
  const budgetCycleId = String(formData.get("budgetCycleId"));
  const cycleScope = String(formData.get("cycleScope") ?? "active");
  try {
    const raw = String(formData.get("people") ?? "").trim();
    const people = raw === "" ? null : Number(raw);
    if (people !== null && (!Number.isInteger(people) || people < 1)) {
      throw new AppError("Spread it over a whole number of people, at least one — or leave it empty to count who's coming");
    }
    await updateBudgetCycle(actor, budgetCycleId, { peopleOverride: people });
  } catch (err) {
    redirectWithError(cycleScope, err);
  }
  revalidatePath(budgetPath(cycleScope));
  redirect(`${budgetPath(cycleScope)}?cycleUpdated=1`);
}

// Open to any member — "any member submits an itemized proposal". An empty
// `budgetCycleId` is the community's own budget.
export async function submitBudgetProposalAction(formData: FormData) {
  const actor = await requireMember();
  const budgetCycleId = String(formData.get("budgetCycleId") ?? "").trim() || null;
  const cycleScope = String(formData.get("cycleScope") ?? "active");

  try {
    const input = submitBudgetProposalInput.parse({
      title: String(formData.get("title") ?? ""),
      description: String(formData.get("description") ?? "").trim() || undefined,
      lineItems: parseProposalLineItemsJson(String(formData.get("lineItemsJson") ?? "")),
      branchId: String(formData.get("branchId") ?? "").trim() || null,
    });
    await submitBudgetProposal(actor, budgetCycleId, input);
  } catch (err) {
    redirectWithError(cycleScope, err, "proposal");
  }

  revalidatePath(budgetPath(cycleScope));
  redirect(`${budgetPath(cycleScope)}?submitted=1`);
}

// Submitter-only, enforced inside updateBudgetProposal.
export async function updateBudgetProposalAction(formData: FormData) {
  const actor = await requireMember();
  const proposalId = String(formData.get("proposalId"));
  const cycleScope = String(formData.get("cycleScope") ?? "active");

  try {
    const input = updateBudgetProposalInput.parse({
      title: String(formData.get("title") ?? ""),
      description: String(formData.get("description") ?? "").trim() || undefined,
      lineItems: parseProposalLineItemsJson(String(formData.get("lineItemsJson") ?? "")),
      branchId: String(formData.get("branchId") ?? "").trim() || null,
    });
    await updateBudgetProposal(actor, proposalId, input);
  } catch (err) {
    redirectWithError(cycleScope, err);
  }

  revalidatePath(budgetPath(cycleScope));
  redirect(`${budgetPath(cycleScope)}?updated=1`);
}

// Submitter-only, enforced inside withdrawBudgetProposal.
export async function withdrawBudgetProposalAction(formData: FormData) {
  const actor = await requireMember();
  const proposalId = String(formData.get("proposalId"));
  const cycleScope = String(formData.get("cycleScope") ?? "active");

  try {
    await withdrawBudgetProposal(actor, proposalId);
  } catch (err) {
    redirectWithError(cycleScope, err);
  }

  revalidatePath(budgetPath(cycleScope));
  redirect(`${budgetPath(cycleScope)}?withdrawn=1`);
}

// Back a proposal, or take that back. `supporting` says which; one per member,
// and the proposer is already behind their own (enforced inside).
export async function supportBudgetProposalAction(formData: FormData) {
  const actor = await requireMember();
  const proposalId = String(formData.get("proposalId"));
  const cycleScope = String(formData.get("cycleScope") ?? "active");

  try {
    await setBudgetProposalSupport(actor, proposalId, formData.get("supporting") === "true");
  } catch (err) {
    redirectWithError(cycleScope, err);
  }

  revalidatePath(budgetPath(cycleScope));
  redirect(budgetPath(cycleScope));
}

// The budget's owner only, and only up to what the backers cover — both
// enforced inside approveBudgetProposal. A blank amount means "everything that
// is backed".
export async function approveBudgetProposalAction(formData: FormData) {
  const actor = await requireMember();
  const proposalId = String(formData.get("proposalId"));
  const cycleScope = String(formData.get("cycleScope") ?? "active");

  try {
    const amountRaw = String(formData.get("amount") ?? "").trim();
    await approveBudgetProposal(actor, proposalId, {
      amount: amountRaw ? parseMoneyOrThrow(amountRaw) : undefined,
      note: String(formData.get("note") ?? "").trim() || null,
    });
  } catch (err) {
    redirectWithError(cycleScope, err);
  }

  revalidatePath(budgetPath(cycleScope));
  redirect(`${budgetPath(cycleScope)}?approved=1`);
}

// The budget's owner only, and a decline needs a note — enforced inside
// declineBudgetProposal.
export async function declineBudgetProposalAction(formData: FormData) {
  const actor = await requireMember();
  const proposalId = String(formData.get("proposalId"));
  const cycleScope = String(formData.get("cycleScope") ?? "active");

  try {
    await declineBudgetProposal(actor, proposalId, { note: String(formData.get("note") ?? "") });
  } catch (err) {
    redirectWithError(cycleScope, err);
  }

  revalidatePath(budgetPath(cycleScope));
  redirect(`${budgetPath(cycleScope)}?declined=1`);
}

// Settling an event's budget closes its books: a surplus returns to the community's
// budget, and an overspend opens a proposal the community decides (D7, D14). The
// owner's, or once the event has closed the community budget's holder's,
// enforced inside settleEventBudget.
export async function settleEventBudgetAction(formData: FormData) {
  const actor = await requireMember();
  const budgetCycleId = String(formData.get("budgetCycleId"));
  const cycleScope = String(formData.get("cycleScope") ?? "active");

  let outcome = "settled=1";
  try {
    const result = await settleEventBudget(actor, budgetCycleId);
    if (result.deficitProposal) outcome = "settling=1";
  } catch (err) {
    redirectWithError(cycleScope, err);
  }

  revalidatePath(budgetPath(cycleScope));
  revalidatePath(budgetPath(COMMUNITY_BUDGET_SCOPE));
  redirect(`${budgetPath(cycleScope)}?${outcome}`);
}

// The event's owner asks the community's budget for an amount, the shortfall
// unless they say otherwise (B17). Owner-only, enforced inside
// requestEventAllocation.
export async function requestEventAllocationAction(formData: FormData) {
  const actor = await requireMember();
  const budgetCycleId = String(formData.get("budgetCycleId"));
  const cycleScope = String(formData.get("cycleScope") ?? "active");

  try {
    const amountRaw = String(formData.get("amount") ?? "").trim();
    await requestEventAllocation(actor, budgetCycleId, {
      amount: amountRaw ? parseMoneyOrThrow(amountRaw, "the amount to ask for") : undefined,
      note: String(formData.get("note") ?? "").trim() || null,
    });
  } catch (err) {
    redirectWithError(cycleScope, err);
  }

  revalidatePath(budgetPath(cycleScope));
  revalidatePath(budgetPath(COMMUNITY_BUDGET_SCOPE));
  redirect(`${budgetPath(cycleScope)}?requested=1`);
}

// ---------------------------------------------------------------------------
// The ledger
// ---------------------------------------------------------------------------

// Records an entry: the holder's expense, income or (for the community's own
// budget, once) opening balance, born confirmed; or a member's own expense,
// born pending. An empty `budgetCycleId` is the community's own budget. A
// refused submission lands back on the open form.
export async function recordEntryAction(formData: FormData) {
  const actor = await requireMember();
  const budgetCycleId = String(formData.get("budgetCycleId") ?? "").trim() || null;
  const cycleScope = String(formData.get("cycleScope") ?? "active");

  try {
    const amountRaw = String(formData.get("amount") ?? "").trim();
    const input = recordEntryInput.parse({
      kind: String(formData.get("kind") ?? "expense"),
      amount: parseMoneyOrThrow(amountRaw),
      description: String(formData.get("description") ?? ""),
      occurredOn: String(formData.get("occurredOn") ?? ""),
      receiptNote: String(formData.get("receiptNote") ?? "").trim() || null,
      proposalId: String(formData.get("proposalId") ?? "").trim() || null,
      lineId: String(formData.get("lineId") ?? "").trim() || null,
      ...paidByFields(actor.id, String(formData.get("paidBy") ?? formData.get("memberId") ?? "").trim()),
      receipt: receiptField(formData),
      lineDone: formData.get("lineDone") === "on",
      asContribution: formData.get("asContribution") === "on",
    });
    await recordEntry(actor, budgetCycleId, input);
  } catch (err) {
    redirectWithError(cycleScope, err, "entry");
  }

  revalidatePath(budgetPath(cycleScope));
  redirect(`${budgetPath(cycleScope)}?recorded=1`);
}

// The budget's holder only, enforced inside each of these.
export async function confirmEntryAction(formData: FormData) {
  const actor = await requireMember();
  const cycleScope = String(formData.get("cycleScope") ?? "active");
  try {
    await confirmEntry(actor, String(formData.get("entryId")));
  } catch (err) {
    redirectWithError(cycleScope, err);
  }
  revalidatePath(budgetPath(cycleScope));
  redirect(`${budgetPath(cycleScope)}?entryConfirmed=1`);
}

export async function rejectEntryAction(formData: FormData) {
  const actor = await requireMember();
  const cycleScope = String(formData.get("cycleScope") ?? "active");
  try {
    await rejectEntry(actor, String(formData.get("entryId")), { note: String(formData.get("note") ?? "").trim() || null });
  } catch (err) {
    redirectWithError(cycleScope, err);
  }
  revalidatePath(budgetPath(cycleScope));
  redirect(`${budgetPath(cycleScope)}?entryRejected=1`);
}

export async function reverseEntryAction(formData: FormData) {
  const actor = await requireMember();
  const cycleScope = String(formData.get("cycleScope") ?? "active");
  try {
    await reverseEntry(actor, String(formData.get("entryId")), { note: String(formData.get("note") ?? "") });
  } catch (err) {
    redirectWithError(cycleScope, err);
  }
  revalidatePath(budgetPath(cycleScope));
  redirect(`${budgetPath(cycleScope)}?entryReversed=1`);
}

// Who paid an expense, as the form says it: "me", "pot" (the event's own
// account), or a member's id (the holder, entering for someone).
function paidByFields(actorId: string, paidBy: string) {
  if (paidBy === "pot") return { paidFromPot: true, memberId: null };
  if (paidBy === "me") return { memberId: actorId };
  return { memberId: paidBy || null };
}

function receiptField(formData: FormData) {
  const r = String(formData.get("receipt") ?? "");
  return r === "have" || r === "missing" ? r : null;
}

// The holder pays someone back what they're owed, in part or in full, or counts
// it as their contribution.
export async function payBackAction(formData: FormData) {
  const actor = await requireMember();
  const budgetCycleId = String(formData.get("budgetCycleId") ?? "").trim() || null;
  const cycleScope = String(formData.get("cycleScope") ?? "active");
  try {
    await payBack(actor, budgetCycleId, {
      memberId: String(formData.get("memberId") ?? ""),
      amount: parseMoneyOrThrow(String(formData.get("amount") ?? "").trim(), "the amount paid back"),
      how: formData.get("how") === "contribution" ? "contribution" : "paid",
      note: String(formData.get("note") ?? "").trim() || null,
    });
  } catch (err) {
    redirectWithError(cycleScope, err);
  }
  revalidatePath(budgetPath(cycleScope));
  redirect(`${budgetPath(cycleScope)}?paidBack=1`);
}

// Flag a counted entry to look at again, or (with no note and `clear`) unflag it.
export async function flagEntryAction(formData: FormData) {
  const actor = await requireMember();
  const cycleScope = String(formData.get("cycleScope") ?? "active");
  const entryId = String(formData.get("entryId"));
  try {
    await flagEntry(actor, entryId, formData.get("clear") ? null : { note: String(formData.get("note") ?? "") });
  } catch (err) {
    redirectWithError(cycleScope, err);
  }
  revalidatePath(budgetPath(cycleScope));
  redirect(`${budgetPath(cycleScope)}?${formData.get("clear") ? "unflagged" : "flagged"}=1`);
}

// Whoever entered a waiting entry changes it.
export async function editEntryAction(formData: FormData) {
  const actor = await requireMember();
  const cycleScope = String(formData.get("cycleScope") ?? "active");
  const entryId = String(formData.get("entryId"));
  try {
    await editPendingEntry(actor, entryId, {
      amount: parseMoneyOrThrow(String(formData.get("amount") ?? "").trim()),
      description: String(formData.get("description") ?? ""),
      occurredOn: String(formData.get("occurredOn") ?? ""),
      receipt: receiptField(formData),
      receiptNote: String(formData.get("receiptNote") ?? "").trim() || null,
      ...(formData.has("lineId") ? { lineId: String(formData.get("lineId") ?? "").trim() || null } : {}),
    });
  } catch (err) {
    redirectWithError(cycleScope, err);
  }
  revalidatePath(budgetPath(cycleScope));
  redirect(`${budgetPath(cycleScope)}?entryEdited=1`);
}

export async function closeBudgetProposalAction(formData: FormData) {
  const actor = await requireMember();
  const cycleScope = String(formData.get("cycleScope") ?? "active");
  try {
    await closeBudgetProposal(actor, String(formData.get("proposalId")));
  } catch (err) {
    redirectWithError(cycleScope, err);
  }
  revalidatePath(budgetPath(cycleScope));
  redirect(`${budgetPath(cycleScope)}?proposalClosed=1`);
}

// The holder sets how much of a project a loan covers (B7), as a percentage.
export async function setLoanShareAction(formData: FormData) {
  const actor = await requireMember();
  const cycleScope = String(formData.get("cycleScope") ?? "active");
  try {
    const percent = Number(String(formData.get("loanPercent") ?? "0").replace(",", "."));
    if (!Number.isFinite(percent)) throw new AppError("Give the loan share as a percentage, like 50");
    await setProjectLoanShare(actor, String(formData.get("proposalId")), { loanBp: Math.round(percent * 100) });
  } catch (err) {
    redirectWithError(cycleScope, err);
  }
  revalidatePath(budgetPath(cycleScope));
  redirect(`${budgetPath(cycleScope)}?tab=proposals&loanShareSet=1`);
}

// A lender, as the loan forms give it: a member's id, or a name typed for
// someone outside the community.
function lenderFields(formData: FormData) {
  // A repayment's lender arrives as one value: "m:<member id>" or "n:<name>".
  const lender = String(formData.get("lender") ?? "");
  if (lender.startsWith("m:")) return { lenderMemberId: lender.slice(2), lenderName: null };
  if (lender.startsWith("n:")) return { lenderMemberId: null, lenderName: lender.slice(2) || null };
  const memberId = String(formData.get("lenderMemberId") ?? "").trim();
  const name = String(formData.get("lenderName") ?? "").trim();
  return memberId ? { lenderMemberId: memberId, lenderName: null } : { lenderMemberId: null, lenderName: name || null };
}

// The holder records money lent to the event (B7), or paid back to a lender.
export async function recordLoanAction(formData: FormData) {
  const actor = await requireMember();
  const cycleScope = String(formData.get("cycleScope") ?? "active");
  const repayment = formData.get("repayment") === "1";
  try {
    await recordEntry(actor, String(formData.get("budgetCycleId")), {
      kind: repayment ? "loan_repayment" : "loan",
      amount: parseMoneyOrThrow(String(formData.get("amount") ?? "").trim()),
      description: String(formData.get("description") ?? "").trim() || (repayment ? "Loan paid back" : "Loan"),
      occurredOn: String(formData.get("occurredOn") ?? ""),
      proposalId: repayment ? null : String(formData.get("proposalId") ?? "") || null,
      lineId: repayment ? String(formData.get("lineId") ?? "") || null : null,
      ...lenderFields(formData),
    });
  } catch (err) {
    redirectWithError(cycleScope, err);
  }
  revalidatePath(budgetPath(cycleScope));
  redirect(`${budgetPath(cycleScope)}?tab=money&${repayment ? "loanRepaid" : "loanRecorded"}=1`);
}

// Shared mode (docs/plans/budget-overhaul-plan.md §6) ------------------------

// The holder chooses pooled or shared, while nothing is entered.
export async function setBudgetModeAction(formData: FormData) {
  const actor = await requireMember();
  const cycleScope = String(formData.get("cycleScope") ?? "active");
  try {
    await setBudgetMode(actor, String(formData.get("budgetCycleId")), {
      mode: formData.get("mode") === "shared" ? "shared" : "pooled",
    });
  } catch (err) {
    redirectWithError(cycleScope, err);
  }
  revalidatePath(budgetPath(cycleScope));
  redirect(`${budgetPath(cycleScope)}?modeSet=1`);
}

// The holder puts someone in or out of the split.
export async function setSharerAction(formData: FormData) {
  const actor = await requireMember();
  const cycleScope = String(formData.get("cycleScope") ?? "active");
  try {
    await setSharer(actor, String(formData.get("budgetCycleId")), {
      memberId: String(formData.get("memberId") ?? ""),
      sharing: formData.get("sharing") === "1",
    });
  } catch (err) {
    redirectWithError(cycleScope, err);
  }
  revalidatePath(budgetPath(cycleScope));
  redirect(`${budgetPath(cycleScope)}?sharersSet=1#sharing`);
}

// "I didn't have this", or taking it back; the holder can say it for someone.
export async function setOptOutAction(formData: FormData) {
  const actor = await requireMember();
  const cycleScope = String(formData.get("cycleScope") ?? "active");
  try {
    const target = String(formData.get("target") ?? "");
    await setOptOut(actor, String(formData.get("budgetCycleId")), {
      lineId: target.startsWith("line:") ? target.slice(5) : null,
      entryId: target.startsWith("entry:") ? target.slice(6) : null,
      memberId: String(formData.get("memberId") ?? "") || null,
      out: formData.get("out") === "1",
    });
  } catch (err) {
    redirectWithError(cycleScope, err);
  }
  revalidatePath(budgetPath(cycleScope));
  redirect(`${budgetPath(cycleScope)}?optOutSet=1#sharing`);
}

// A payment made to settle up.
export async function recordPaymentAction(formData: FormData) {
  const actor = await requireMember();
  const cycleScope = String(formData.get("cycleScope") ?? "active");
  try {
    await recordPayment(actor, String(formData.get("budgetCycleId")), {
      from: String(formData.get("from") ?? ""),
      to: String(formData.get("to") ?? ""),
      amount: parseMoneyOrThrow(String(formData.get("amount") ?? "").trim(), "the amount paid"),
      occurredOn: String(formData.get("occurredOn") ?? "") || new Date().toISOString().slice(0, 10),
      note: String(formData.get("note") ?? "").trim() || null,
    });
  } catch (err) {
    redirectWithError(cycleScope, err);
  }
  revalidatePath(budgetPath(cycleScope));
  revalidatePath(budgetPath(COMMUNITY_BUDGET_SCOPE));
  redirect(`${budgetPath(cycleScope)}?paymentRecorded=1#sharing`);
}

// Whoever was paid confirms the payment arrived, or says it didn't.
export async function decidePaymentAction(formData: FormData) {
  const actor = await requireMember();
  const cycleScope = String(formData.get("cycleScope") ?? "active");
  const confirm = formData.get("decision") === "confirm";
  try {
    const entryId = String(formData.get("entryId"));
    if (confirm) await confirmPayment(actor, entryId);
    else await rejectPayment(actor, entryId, { note: String(formData.get("note") ?? "").trim() || null });
  } catch (err) {
    redirectWithError(cycleScope, err);
  }
  revalidatePath(budgetPath(cycleScope));
  revalidatePath(budgetPath(COMMUNITY_BUDGET_SCOPE));
  redirect(`${budgetPath(cycleScope)}?${confirm ? "paymentConfirmed" : "paymentRejected"}=1#sharing`);
}
