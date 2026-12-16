import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { agentToken, community, member } from "@/db/schema";
import { TOOLS } from "../mcp/registry";
import { sendAgentTaskAuthoringEmail } from "../mailer";
import { notify } from "../notifications/dispatch";
import { publicAppUrl } from "../public-url";

// docs/plans/mcp-interface-plan.md D3 and §10 Q7: a token that could already
// write in Tasks gains task creation and editing the day direct authoring ships,
// because it reuses `tasks:write`. Its member is told once, with no re-confirm and
// no pause (the community's ceiling and the member's own curation already bound
// it), and this is that notice.
//
// Which tokens are owed it is decided by migration 0148, which sets
// `agent_token.authoring_notice_pending` on the live `tasks:write` tokens that
// existed then and on no others. Claiming the flag is what makes it once: the
// update that clears it is the one that returns the rows, so two overlapping runs
// (or a restart) cannot both tell the same member, and a failed send is not
// retried every five minutes (the shape remindUpcomingShifts has). A member with
// several such tokens hears once, naming them.
//
// The channels are the member's own choices (notify): there is no inbox in Orchard
// for a push to be a doorbell to, so a member who has switched every channel off
// for this category is not told, which is their right and why the changelog and
// the in-app documentation say it too.
export async function tellAuthoringTokenHolders(): Promise<{ members: number }> {
  const claimed = await db
    .update(agentToken)
    .set({ authoringNoticePending: false })
    .where(eq(agentToken.authoringNoticePending, true))
    .returning({
      memberId: agentToken.memberId,
      label: agentToken.label,
      revokedAt: agentToken.revokedAt,
      expiresAt: agentToken.expiresAt,
    });

  // A connection that was revoked or ran out in the meantime has nothing to
  // announce; its flag is cleared all the same so it is not looked at again.
  const now = Date.now();
  const labelsByMember = new Map<string, string[]>();
  for (const t of claimed) {
    if (t.revokedAt !== null || t.expiresAt.getTime() <= now) continue;
    labelsByMember.set(t.memberId, [...(labelsByMember.get(t.memberId) ?? []), t.label]);
  }
  if (labelsByMember.size === 0) return { members: 0 };

  const people = await db
    .select({ id: member.id, name: member.name, communityName: community.name })
    .from(member)
    .innerJoin(community, eq(community.id, member.communityId))
    .where(inArray(member.id, [...labelsByMember.keys()]));

  let told = 0;
  for (const person of people) {
    const labels = (labelsByMember.get(person.id) ?? []).sort();
    const many = labels.length > 1;
    try {
      await notify({
        category: "agent_task_authoring",
        recipientIds: [person.id],
        push: {
          title: `Your agent connection${many ? "s" : ""} can now create and change tasks`,
          body: `${labels.map((l) => `"${l}"`).join(", ")} can now create and change tasks wherever you could. Edit or revoke ${many ? "them" : "it"} on your profile.`,
          url: "/profile#connected-agents",
          tag: `agent-authoring:${person.id}`,
        },
        email: ({ address }) =>
          sendAgentTaskAuthoringEmail(address, {
            name: person.name,
            communityName: person.communityName,
            labels,
            profileUrl: `${publicAppUrl()}/profile#connected-agents`,
          }),
      });
      told += 1;
    } catch (err) {
      console.error("[agents] could not tell a member their agent connection now authors tasks", err);
    }
  }
  return { members: told };
}

// The scheduled job. The notice says the connection *can* create tasks, so it
// must not go before a tool that does exists: this checks the registry, and so
// the notice goes out with the slice that registers the first such tool and
// needs no flag for anyone to remember to flip. Until then the pending flags just
// wait.
export function authoringToolsAreRegistered(): boolean {
  return TOOLS.some((t) => t.name === "create_task" || t.name === "plan_tasks");
}

export async function runAuthoringNoticeJob(): Promise<void> {
  if (!authoringToolsAreRegistered()) return;
  await tellAuthoringTokenHolders();
}
