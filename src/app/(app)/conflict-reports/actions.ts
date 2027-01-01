"use server";

import { ZodError } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireMember as requireRealMember } from "@/lib/api";
import { assertNotViewingAs } from "@/lib/view-as";
import {
  acknowledgeConflictReport,
  escalateConflictReport,
  fileConflictReport,
  fileConflictReportInput,
  recusePeer,
  recuseSelf,
  deleteConflictReport,
  resolveConflictReport,
  resolveConflictReportInput,
} from "@/lib/conflict";
import { AppError } from "@/lib/errors";

function redirectWithError(err: unknown): never {
  if (err instanceof ZodError) {
    redirect(`/conflict-reports?error=${encodeURIComponent(err.issues[0]?.message ?? "Invalid input")}`);
  }
  if (err instanceof AppError) {
    redirect(`/conflict-reports?error=${encodeURIComponent(err.message)}`);
  }
  throw err;
}

// Phase 54 (View-as): every write in this file goes through
// requireMember() below rather than the raw @/lib/api import
// directly, so a session actively rendering as someone else can
// never perform one -- "disabled at the UI layer [...] and
// re-checked/rejected server-side regardless." See src/lib/view-as.ts.
async function requireMember() {
  const actor = await requireRealMember();
  await assertNotViewingAs();
  return actor;
}

export type ReportFormState = { error?: string };

// A refusal comes back as state, so what was written stays in the form.
export async function fileConflictReportAction(_prev: ReportFormState, formData: FormData): Promise<ReportFormState> {
  const actor = await requireMember();

  try {
    const input = fileConflictReportInput.parse({
      description: String(formData.get("description") ?? "").trim() || undefined,
      excludeMemberIds: formData.getAll("excludeMemberIds").map(String),
    });
    await fileConflictReport(actor, input);
  } catch (err) {
    if (err instanceof ZodError) return { error: err.issues[0]?.message ?? "Invalid input" };
    if (err instanceof AppError) return { error: err.message };
    throw err;
  }

  revalidatePath("/conflict-reports");
  redirect("/conflict-reports?notice=report_filed");
}

export async function acknowledgeConflictReportAction(formData: FormData) {
  const actor = await requireMember();
  const reportId = String(formData.get("reportId"));

  try {
    await acknowledgeConflictReport(actor, reportId);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/conflict-reports");
  redirect("/conflict-reports?notice=report_acknowledged");
}

export async function resolveConflictReportAction(formData: FormData) {
  const actor = await requireMember();
  const reportId = String(formData.get("reportId"));

  try {
    const input = resolveConflictReportInput.parse({
      resolutionNote: String(formData.get("resolutionNote") ?? ""),
    });
    await resolveConflictReport(actor, reportId, input);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/conflict-reports");
  redirect("/conflict-reports?notice=report_resolved");
}

export async function deleteConflictReportAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await deleteConflictReport(actor, String(formData.get("reportId")));
  } catch (err) {
    redirectWithError(err);
  }
  revalidatePath("/conflict-reports");
  redirect("/conflict-reports?notice=report_deleted");
}

export async function escalateConflictReportAction(formData: FormData) {
  const actor = await requireMember();
  const reportId = String(formData.get("reportId"));

  try {
    await escalateConflictReport(actor, reportId);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/conflict-reports");
  redirect("/conflict-reports?notice=report_escalated");
}

export async function recuseSelfAction(formData: FormData) {
  const actor = await requireMember();
  const reportId = String(formData.get("reportId"));

  try {
    await recuseSelf(actor, reportId);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/conflict-reports");
  redirect("/conflict-reports?notice=report_recused_self");
}

export async function recusePeerAction(formData: FormData) {
  const actor = await requireMember();
  const reportId = String(formData.get("reportId"));
  const memberId = String(formData.get("memberId"));

  try {
    await recusePeer(actor, reportId, memberId);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/conflict-reports");
  redirect("/conflict-reports?notice=report_recused");
}
