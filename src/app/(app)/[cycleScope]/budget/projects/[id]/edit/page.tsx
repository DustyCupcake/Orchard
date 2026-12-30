import ProposalEditScreen from "../../../ProposalEditScreen";

export const dynamic = "force-dynamic";

// The community's own budget has the same screen under /budget/fund (see ../paths.ts).
export default async function Page({ params }: { params: Promise<{ cycleScope: string; id: string }> }) {
  const { cycleScope, id } = await params;
  return <ProposalEditScreen cycleScope={cycleScope} proposalId={id} />;
}
