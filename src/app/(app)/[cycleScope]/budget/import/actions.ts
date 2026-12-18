"use server";

import { ZodError } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireMember as requireRealMember } from "@/lib/api";
import { assertNotViewingAs } from "@/lib/view-as";
import { importRows, previewImport } from "@/lib/budget";
import type { ImportChoices, ImportPreview } from "@/lib/budget";
import { AppError } from "@/lib/errors";
import { budgetPath } from "../paths";

// The import page's two steps (B15). Every rule is in src/lib/budget/import.ts;
// these return the preview to the page, or import and go back to the budget.

async function requireMember() {
  const actor = await requireRealMember();
  await assertNotViewingAs();
  return actor;
}

function message(err: unknown) {
  if (err instanceof AppError) return err.message;
  if (err instanceof ZodError) return err.issues[0]?.message ?? "That couldn't be read";
  throw err;
}

export async function previewImportAction(
  budgetCycleId: string,
  text: string,
  choices: ImportChoices,
): Promise<{ preview: ImportPreview } | { error: string }> {
  try {
    const actor = await requireMember();
    return { preview: await previewImport(actor, budgetCycleId, text, choices) };
  } catch (err) {
    return { error: message(err) };
  }
}

export async function importAction(
  budgetCycleId: string,
  cycleScope: string,
  text: string,
  choices: ImportChoices,
): Promise<{ error: string }> {
  let done;
  try {
    const actor = await requireMember();
    done = await importRows(actor, budgetCycleId, { text, choices });
  } catch (err) {
    return { error: message(err) };
  }
  const back = budgetPath(cycleScope);
  revalidatePath(back, "layout");
  const query =
    done.kind === "lines"
      ? `importedLines=${done.imported}&importSections=${done.sectionsAdded}`
      : `imported=${done.imported}&importWaiting=${done.waiting}`;
  // Imported ledger rows show on Money; imported lines on the overview's sections.
  redirect(`${back}${done.kind === "lines" ? "" : "/money"}?${query}`);
}
