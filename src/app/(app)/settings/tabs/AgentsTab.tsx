import Link from "next/link";
import type { community as communityTable } from "@/db/schema";
import { Banner, BUTTON_SECONDARY, Tag, type Tone } from "@/components/ui/kit";
import { AGENT_AREAS, AGENT_AREA_LABELS, AGENT_AREA_READS } from "@/lib/agents/areas";
import { agentSettingsOf } from "@/lib/agents/settings";
import type { AgentTokenStatus, CommunityAgentToken } from "@/lib/agents/tokens";
import { DEFAULT_AGENT_NOTICE } from "@/lib/agents/notice";
import { SelectField, SettingsGroup, SettingsSection, TextAreaField, ToggleField } from "../ui";
import { revokeAgentTokenAsAdminAction, updateAgentAccessAction, updateAgentNoticeAction } from "../actions";

// docs/plans/mcp-interface-plan.md D13. Whether members' AI agents may connect
// to this community at all is a statement about how the community treats its
// members' data, so it is the community's setting and the code has no opinion:
// the default is Off.

const ACCESS_STATE: Record<string, string> = {
  off: "Off — members can't connect agents, and any token already made is refused",
  read: "Read-only — agents can read what you've opened, and can't change anything",
  read_write: "Read and write — agents can read what you've opened, and members can also let them propose tasks and comment",
};

const STATUS: Record<AgentTokenStatus, { label: string; tone: Tone }> = {
  active: { label: "Active", tone: "success" },
  expired: { label: "Expired", tone: "neutral" },
  revoked: { label: "Revoked", tone: "neutral" },
  paused_notice: { label: "Waiting on the notice", tone: "warning" },
  paused_off: { label: "Paused: access is off", tone: "warning" },
};

function dateOf(d: Date | null) {
  return d ? d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "never";
}

export default function AgentsTab({
  community,
  tokens,
  authorized,
}: {
  community: typeof communityTable.$inferSelect;
  tokens: CommunityAgentToken[];
  authorized: boolean;
}) {
  const settings = agentSettingsOf(community);
  const tickable = new Set<string>(settings.tickable);

  return (
    <div className="flex flex-col gap-8">
      <SettingsSection
        id="agent-access"
        title="Agent access"
        description="A member can connect an AI assistant to Orchard with a personal token. It acts as that member and can only see what they could see, within what you open here. Everything an agent reads leaves Orchard and is handled by whichever AI service the member connected, which is why this is yours to decide and why it starts Off."
      >
        <SettingsGroup
          id="agent-access-level"
          action={updateAgentAccessAction}
          submitLabel="Save agent access"
          title="How far agents may reach"
          stateLabel="Whether members can connect agents, and which areas they may reach"
          state={
            <>
              {ACCESS_STATE[settings.access]}
              {settings.access !== "off" && (
                <>
                  {" · "}
                  {settings.areas.length === 0
                    ? "no area opened yet"
                    : `open: ${AGENT_AREAS.filter((a) => settings.areas.includes(a)).map((a) => AGENT_AREA_LABELS[a]).join(", ")}`}
                </>
              )}
            </>
          }
          description="Switching to Off stops every connected agent at once without deleting anyone's token; switching back on restores them. Nothing an agent does can go beyond what the member could do in Orchard, and a few things are never reachable whatever you tick here: settings, permissions, other members' answers and contact details, conflict reports and everything in Recruitment."
        >
          <SelectField
            label="Agent access"
            name="agentAccess"
            defaultValue={settings.access}
            options={[
              { value: "off", label: "Off" },
              { value: "read", label: "Read-only" },
              { value: "read_write", label: "Read and write" },
            ]}
            hint="Read-only means no tool can change anything, whatever a member's token says. With Read and write, a member can still only give a token the writing they chose to. In Tasks that means proposing tasks, commenting, and creating and changing tasks wherever the member could in Orchard: wherever a member curates tasks, their agent can too, and while curation is open to everyone (the state communities begin in), every member's write token can. Everything an agent writes is marked as written by an agent."
          />
          <fieldset className="flex flex-col gap-3">
            <legend className="text-[length:var(--text-meta)] font-medium text-[var(--text-muted)]">Areas agents may reach</legend>
            {AGENT_AREAS.map((area) => (
              <ToggleField
                key={area}
                label={AGENT_AREA_LABELS[area]}
                name="agentAreas"
                value={area}
                defaultChecked={settings.areas.includes(area)}
                disabledReason={tickable.has(area) ? undefined : "Switched off: turn its module on under Operations first."}
                hint={AGENT_AREA_READS[area]}
              />
            ))}
            <p className="max-w-[560px] text-[length:var(--text-meta)] leading-relaxed text-[var(--text-muted)]">
              Nothing is ticked to begin with, so opening an area is always a choice somebody made. More areas will appear here as
              agents learn to reach them.
            </p>
          </fieldset>
          <p className="max-w-[560px] text-[length:var(--text-meta)] leading-relaxed text-[var(--text-muted)]">
            Turning this on is the kind of choice a community may want to make together, because a switch can be turned back but data an
            agent has already read cannot be taken back.{" "}
            <Link href="/assemblies" className="underline">
              Start an Assembly
            </Link>{" "}
            if you want the community&rsquo;s view first. This does not stop you.
          </p>
        </SettingsGroup>
      </SettingsSection>

      <SettingsSection
        id="agent-notice"
        title="What members are told"
        description="Shown to a member when they create a token, and they tick a box to say they have read it."
      >
        <SettingsGroup
          id="agent-notice-text"
          action={updateAgentNoticeAction}
          submitLabel="Save notice"
          title="The community's notice"
          stateLabel="The notice shown when a member connects an agent"
          state={settings.noticeIsDefault ? "Using the default wording" : "Using the community's own wording"}
          description="The default says that anything an agent reads leaves Orchard, what an agent can do, and how to stop it. Add the community's own position to it, or replace it."
        >
          <TextAreaField
            label="Notice"
            name="agentNotice"
            rows={6}
            defaultValue={settings.notice}
            hint="Leave it as it is, or clear it, to use the default."
          />
          <ToggleField
            label="Ask members to confirm again"
            name="requireReconfirm"
            defaultChecked={false}
            hint="Only if you change the wording above. Each member's tokens pause until they read the new notice and confirm, on their profile. Left unticked, existing tokens carry on."
          />
          {settings.noticeIsDefault && (
            <p className="max-w-[560px] whitespace-pre-line text-[length:var(--text-meta)] text-[var(--text-muted)]">
              The default wording, for reference: {DEFAULT_AGENT_NOTICE}
            </p>
          )}
        </SettingsGroup>
      </SettingsSection>

      <SettingsSection
        id="agent-connections"
        title="Connected agents"
        description="That agents exist, whose they are and how far they reach. What an agent actually did is the member's own record, and not shown here."
      >
        {!authorized ? (
          <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">Only Admins can see who has connected an agent.</p>
        ) : tokens.length === 0 ? (
          <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">No one has connected an agent yet.</p>
        ) : (
          <>
            {settings.access === "off" && <Banner tone="warning">Agent access is Off, so none of these work at the moment.</Banner>}
            <ul className="flex flex-col gap-2">
              {tokens.map((t) => (
                <li
                  key={t.id}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[var(--radius-md)] border border-[var(--border)] p-3 text-[length:var(--text-body)]"
                >
                  <span className="font-medium">{t.label}</span>
                  <span className="text-[var(--text-muted)]">{t.ownerName}</span>
                  <Tag tone={STATUS[t.status].tone}>{STATUS[t.status].label}</Tag>
                  <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
                    reads {t.areas.map((a) => AGENT_AREA_LABELS[a]).join(", ") || "nothing"}
                    {t.writeAreas.length > 0 && <> · may also write in {t.writeAreas.map((a) => AGENT_AREA_LABELS[a]).join(", ")}</>} · last used {dateOf(t.lastUsedAt)} · expires{" "}
                    {dateOf(t.expiresAt)}
                  </span>
                  {t.status !== "revoked" && t.status !== "expired" && (
                    <form action={revokeAgentTokenAsAdminAction} className="ml-auto">
                      <input type="hidden" name="tokenId" value={t.id} />
                      <button type="submit" className={BUTTON_SECONDARY}>
                        Revoke
                      </button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </SettingsSection>
    </div>
  );
}
