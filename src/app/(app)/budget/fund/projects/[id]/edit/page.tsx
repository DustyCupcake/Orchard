import { COMMUNITY_BUDGET_SCOPE } from "../../../../../[cycleScope]/budget/paths";
import ProposalEditScreen from "../../../../../[cycleScope]/budget/ProposalEditScreen";

export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <ProposalEditScreen cycleScope={COMMUNITY_BUDGET_SCOPE} proposalId={(await params).id} />;
}
