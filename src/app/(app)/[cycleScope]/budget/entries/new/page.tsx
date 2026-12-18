import EntryFormScreen from "../../EntryFormScreen";
import type { BudgetSearchParams } from "../../chrome";

export const dynamic = "force-dynamic";

// One of the budget's screens; see EntryFormScreen.tsx. The community's own budget has
// the same screen under /budget/fund (see ../paths.ts).
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ cycleScope: string }>;
  searchParams: Promise<BudgetSearchParams>;
}) {
  const { cycleScope } = await params;
  return <EntryFormScreen cycleScope={cycleScope} searchParams={await searchParams} expense={false} />;
}
