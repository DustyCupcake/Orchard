import ProposalFormScreen from "../../../../[cycleScope]/budget/ProposalFormScreen";
import type { BudgetSearchParams } from "../../../../[cycleScope]/budget/chrome";
import { COMMUNITY_BUDGET_SCOPE } from "../../../../[cycleScope]/budget/paths";

export const dynamic = "force-dynamic";

// The community's own budget's copy of ProposalFormScreen.tsx (see [cycleScope]/budget/paths.ts).
export default async function Page({ searchParams }: { searchParams: Promise<BudgetSearchParams> }) {
  return <ProposalFormScreen cycleScope={COMMUNITY_BUDGET_SCOPE} searchParams={await searchParams} />;
}
