import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { budgetLine, budgetSection } from "@/db/schema";
import type { member } from "@/db/schema";
import { createBudgetLine, createBudgetSection } from "@/lib/budget";

type Member = typeof member.$inferSelect;

// Sets an event budget's "Fixed costs" section to exactly these lines, the way
// a test used to set the budget's fixed costs before they became lines
// (docs/plans/budget-overhaul-plan.md B1). Amounts are cents.
export async function planLines(
  actor: Member,
  budgetCycleId: string,
  items: { label: string; amount: number; quantity?: number; perAttendee?: boolean }[],
) {
  let [section] = await db
    .select()
    .from(budgetSection)
    .where(and(eq(budgetSection.budgetCycleId, budgetCycleId), eq(budgetSection.name, "Fixed costs")));
  if (!section) section = await createBudgetSection(actor, budgetCycleId, { name: "Fixed costs" });
  await db.delete(budgetLine).where(eq(budgetLine.sectionId, section.id));
  for (const item of items) {
    await createBudgetLine(actor, section.id, {
      label: item.label,
      amount: item.amount,
      estimateKind: item.perAttendee ? "per_person" : item.quantity ? "quantity" : "amount",
      quantity: item.quantity ?? null,
    });
  }
  return section;
}
