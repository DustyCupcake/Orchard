import ProjectsScreen from "../../../[cycleScope]/budget/ProjectsScreen";
import type { BudgetSearchParams } from "../../../[cycleScope]/budget/chrome";
import { COMMUNITY_BUDGET_SCOPE } from "../../../[cycleScope]/budget/paths";

export const dynamic = "force-dynamic";

// The community's own budget's copy of ProjectsScreen.tsx (see [cycleScope]/budget/paths.ts).
export default async function Page({ searchParams }: { searchParams: Promise<BudgetSearchParams> }) {
  return <ProjectsScreen cycleScope={COMMUNITY_BUDGET_SCOPE} searchParams={await searchParams} />;
}
