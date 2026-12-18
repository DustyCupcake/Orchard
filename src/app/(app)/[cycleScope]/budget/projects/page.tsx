import ProjectsScreen from "../ProjectsScreen";
import type { BudgetSearchParams } from "../chrome";

export const dynamic = "force-dynamic";

// One of the budget's screens; see ProjectsScreen.tsx. The community's own budget has
// the same screen under /budget/fund (see ../paths.ts).
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ cycleScope: string }>;
  searchParams: Promise<BudgetSearchParams>;
}) {
  const { cycleScope } = await params;
  return <ProjectsScreen cycleScope={cycleScope} searchParams={await searchParams} />;
}
