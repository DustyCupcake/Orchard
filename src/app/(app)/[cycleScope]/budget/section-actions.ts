"use server";

import { ZodError } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireMember as requireRealMember } from "@/lib/api";
import { assertNotViewingAs } from "@/lib/view-as";
import {
  addSectionsFromBranches,
  createBudgetLine,
  createBudgetSection,
  deleteBudgetLine,
  deleteBudgetSection,
  moveBudgetLine,
  moveBudgetSection,
  setBudgetLineDone,
  updateBudgetLine,
  updateBudgetSection,
} from "@/lib/budget";
import type { LineInput } from "@/lib/budget";
import { AppError } from "@/lib/errors";
import { parseMoneyOrThrow } from "@/lib/money";
import { budgetPath } from "./paths";

// Sections and lines (docs/plans/budget-overhaul-plan.md B1-B5). Every rule is
// in src/lib/budget/sections.ts; these only read the form and say where to go
// back to. A refused submission lands on the screen it came from, with the
// reason; each form has its own screen (section page, add a line, change a
// line, section settings), so the path is built from the ids in the form
// rather than guessed from the Referer.

async function requireMember() {
  const actor = await requireRealMember();
  await assertNotViewingAs();
  return actor;
}

function sectionPath(cycleScope: string, sectionId: string) {
  return `${budgetPath(cycleScope)}/sections/${sectionId}`;
}

function back(formData: FormData) {
  const cycleScope = String(formData.get("cycleScope") ?? "active");
  const sectionId = String(formData.get("sectionId") ?? "");
  return { cycleScope, page: sectionId ? sectionPath(cycleScope, sectionId) : budgetPath(cycleScope) };
}

function failed(page: string, err: unknown, anchor = ""): never {
  const message =
    err instanceof ZodError ? (err.issues[0]?.message ?? "Invalid input") : err instanceof AppError ? err.message : null;
  if (message === null) throw err;
  redirect(`${page}?error=${encodeURIComponent(message)}${anchor}`);
}

function done(cycleScope: string, page: string, notice: string): never {
  revalidatePath(budgetPath(cycleScope));
  revalidatePath(page);
  redirect(`${page}?${notice}=1`);
}

function text(formData: FormData, key: string) {
  return String(formData.get(key) ?? "").trim();
}

function optionalId(formData: FormData, key: string) {
  return text(formData, key) || null;
}

// "8" or "8%" or "7,5" — a percentage to basis points.
function parsePercent(raw: string): number {
  const cleaned = raw.replace("%", "").replace(",", ".").trim();
  if (cleaned === "") return 0;
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n < 0 || n > 100) throw new AppError("Contingency is a percentage from 0 to 100");
  return Math.round(n * 100);
}

function positiveWhole(raw: string, what: string): number | null {
  if (raw === "") return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) throw new AppError(`${what} is a whole number above zero`);
  return n;
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

export async function createSectionAction(formData: FormData) {
  const actor = await requireMember();
  const cycleScope = String(formData.get("cycleScope") ?? "active");
  const page = `${budgetPath(cycleScope)}/sections/new`;
  let id = "";
  try {
    const row = await createBudgetSection(actor, String(formData.get("budgetCycleId")), {
      name: text(formData, "name"),
      branchId: optionalId(formData, "branchId"),
      taskId: optionalId(formData, "taskId"),
      contingencyBp: parsePercent(text(formData, "contingency")),
    });
    id = row.id;
  } catch (err) {
    failed(page, err);
  }
  done(cycleScope, sectionPath(cycleScope, id), "sectionCreated");
}

export async function addSectionsFromBranchesAction(formData: FormData) {
  const actor = await requireMember();
  const cycleScope = String(formData.get("cycleScope") ?? "active");
  const page = budgetPath(cycleScope);
  try {
    await addSectionsFromBranches(actor, String(formData.get("budgetCycleId")));
  } catch (err) {
    failed(page, err, "#sections");
  }
  done(cycleScope, page, "sectionsAdded");
}

// The holder's form sends every field; a section manager's sends only the
// description and contingency, so only those are passed on.
export async function updateSectionAction(formData: FormData) {
  const actor = await requireMember();
  const { cycleScope, page } = back(formData);
  try {
    const holderForm = formData.get("holderForm") === "1";
    await updateBudgetSection(actor, String(formData.get("sectionId")), {
      ...(holderForm && {
        name: text(formData, "name"),
        branchId: optionalId(formData, "branchId"),
        taskId: optionalId(formData, "taskId"),
      }),
      description: text(formData, "description") || null,
      contingencyBp: parsePercent(text(formData, "contingency")),
    });
  } catch (err) {
    failed(`${page}/edit`, err);
  }
  done(cycleScope, page, "sectionUpdated");
}

export async function deleteSectionAction(formData: FormData) {
  const actor = await requireMember();
  const { cycleScope, page } = back(formData);
  try {
    await deleteBudgetSection(actor, String(formData.get("sectionId")));
  } catch (err) {
    failed(`${page}/edit`, err);
  }
  done(cycleScope, budgetPath(cycleScope), "sectionDeleted");
}

export async function moveSectionAction(formData: FormData) {
  const actor = await requireMember();
  const cycleScope = String(formData.get("cycleScope") ?? "active");
  const page = budgetPath(cycleScope);
  try {
    await moveBudgetSection(actor, String(formData.get("sectionId")), formData.get("direction") === "up" ? "up" : "down");
  } catch (err) {
    failed(page, err, "#sections");
  }
  revalidatePath(page);
  redirect(`${page}#sections`);
}

// ---------------------------------------------------------------------------
// Lines
// ---------------------------------------------------------------------------

function lineFromForm(formData: FormData): LineInput {
  const label = text(formData, "label");
  const rawAmount = text(formData, "amount");
  const estimateKind = text(formData, "estimateKind") || "amount";
  const gifted = formData.get("gifted") === "on";
  const what = estimateKind === "amount" ? `the estimate for "${label || "this line"}"` : `the rate for "${label || "this line"}"`;
  // A gifted line needs no amount; anything else does, even if it is 0.
  const amount = rawAmount === "" && gifted ? 0 : rawAmount === "" ? null : parseMoneyOrThrow(rawAmount, what);
  if (amount === null) throw new AppError(`Give "${label || "this line"}" an estimate — 0 is fine if it isn't known yet`);
  if (amount < 0) throw new AppError("An estimate can't be negative — make it an income line instead");
  return {
    label,
    note: text(formData, "note") || null,
    direction: formData.get("direction") === "income" ? "income" : "cost",
    estimateKind: estimateKind as LineInput["estimateKind"],
    amount,
    quantity: positiveWhole(text(formData, "quantity"), "The quantity"),
    days: positiveWhole(text(formData, "days"), "The number of days"),
    gifted,
    giftedBy: text(formData, "giftedBy") || null,
  };
}

export async function createLineAction(formData: FormData) {
  const actor = await requireMember();
  const { cycleScope, page } = back(formData);
  try {
    await createBudgetLine(actor, String(formData.get("sectionId")), lineFromForm(formData));
  } catch (err) {
    failed(`${page}/lines/new`, err);
  }
  done(cycleScope, page, "lineAdded");
}

export async function updateLineAction(formData: FormData) {
  const actor = await requireMember();
  const { cycleScope, page } = back(formData);
  const lineId = String(formData.get("lineId"));
  try {
    await updateBudgetLine(actor, lineId, lineFromForm(formData));
  } catch (err) {
    failed(`${page}/lines/${lineId}/edit`, err);
  }
  done(cycleScope, page, "lineUpdated");
}

export async function deleteLineAction(formData: FormData) {
  const actor = await requireMember();
  const { cycleScope, page } = back(formData);
  try {
    await deleteBudgetLine(actor, String(formData.get("lineId")));
  } catch (err) {
    failed(page, err);
  }
  done(cycleScope, page, "lineDeleted");
}

export async function moveLineAction(formData: FormData) {
  const actor = await requireMember();
  const { page } = back(formData);
  try {
    await moveBudgetLine(actor, String(formData.get("lineId")), formData.get("direction") === "up" ? "up" : "down");
  } catch (err) {
    failed(page, err);
  }
  revalidatePath(page);
  redirect(page);
}

export async function setLineDoneAction(formData: FormData) {
  const actor = await requireMember();
  const { cycleScope, page } = back(formData);
  const isDone = formData.get("done") === "true";
  try {
    await setBudgetLineDone(actor, String(formData.get("lineId")), isDone);
  } catch (err) {
    failed(page, err);
  }
  done(cycleScope, page, isDone ? "lineDone" : "lineReopened");
}
