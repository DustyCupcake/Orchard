import { listOpenLanes, laneRuleOf } from "@/lib/recruitment";
import type { InviteContext } from "./InviteMarkPicker";

// The invite lanes open in each place an invite can be for — the community in
// general, and each open event — because which lane an invite takes depends on
// which lanes the event has opened (docs/plans/admission-flow.md §2a).
export async function loadInviteContexts(
  communityId: string,
  openEvents: { id: string; name: string }[],
): Promise<InviteContext[]> {
  const lanesFor = async (cycleId: string | null) =>
    (await listOpenLanes(communityId, cycleId)).map(laneRuleOf).filter((l) => l.kind === "invite");
  return Promise.all([
    lanesFor(null).then((lanes) => ({ id: "", label: "General", lanes })),
    ...openEvents.map(async (e) => ({ id: e.id, label: e.name, lanes: await lanesFor(e.id) })),
  ]);
}
