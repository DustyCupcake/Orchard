import type { member as memberTable } from "@/db/schema";
import { Banner, BUTTON_PRIMARY, BUTTON_SECONDARY, CARD, Tag, type Tone } from "@/components/ui/kit";
import { resolveAppUrlFromHeaders } from "@/lib/app-url";
import { AGENT_AREA_LABELS, AGENT_AREA_READS, AGENT_AREA_WRITES, areasOpenToAgents, parseScope } from "@/lib/agents/areas";
import { listOwnMcpCalls } from "@/lib/agents/call-log";
import { describeCurationForMember, resolveCurationSummary } from "@/lib/agents/reads/curation";
import { agentSettingsOf } from "@/lib/agents/settings";
import { listOwnAgentTokens, type AgentTokenStatus } from "@/lib/agents/tokens";
import { getCommunity } from "@/lib/settings";
import { getViewerClock } from "@/lib/view-clock";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import CreateTokenForm from "./CreateTokenForm";
import { acknowledgeAgentNoticeAction, revokeAgentTokenAction } from "./actions";
import { periodText } from "@/lib/retention/periods";

type Member = typeof memberTable.$inferSelect;

const STATUS: Record<AgentTokenStatus, { label: string; tone: Tone }> = {
  active: { label: "Active", tone: "success" },
  expired: { label: "Expired", tone: "neutral" },
  revoked: { label: "Revoked", tone: "neutral" },
  paused_notice: { label: "Paused: confirm the notice", tone: "warning" },
  paused_off: { label: "Paused: your community has agents switched off", tone: "warning" },
};

// docs/plans/mcp-interface-plan.md D2, D4, D13: the member's own side of
// connected agents. Their tokens, what each can do, what an agent did in their
// name, and a way to end any of it.
export default async function AgentSection({ member }: { member: Member }) {
  const [communityRow, tokens, calls, clock, appUrl] = await Promise.all([
    getCommunity(member),
    listOwnAgentTokens(member),
    listOwnMcpCalls(member, 15),
    getViewerClock(),
    resolveAppUrlFromHeaders(),
  ]);
  const settings = agentSettingsOf(communityRow);
  const open = areasOpenToAgents(communityRow);
  const waiting = tokens.filter((t) => t.status === "paused_notice");
  // The member's current curation, read out beside the Tasks write tick: what
  // writing there lets an agent do depends on what they could do themselves.
  const curationSentence =
    settings.access === "read_write" && open.includes("tasks") ? describeCurationForMember(await resolveCurationSummary(member)) : null;

  return (
    <div>
      <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
        Connect an AI assistant, such as Claude Code, to read your community&rsquo;s tasks for you, and, if you and your community allow it, to
        propose tasks, comment on them, and create and change tasks where you could yourself. It acts as you and can see what you can see, within what your community has opened to agents.
      </p>

      {waiting.length > 0 && (
        <div className="mt-3">
          <Banner tone="warning">
            Your community changed what it says about connected agents, so {waiting.length === 1 ? "one of your connections is" : `${waiting.length} of your connections are`}{" "}
            paused until you read it and confirm.
            <form action={acknowledgeAgentNoticeAction} className="mt-2 flex flex-col gap-2">
              <input type="hidden" name="noticeVersion" value={settings.noticeVersion} />
              <p className="whitespace-pre-line text-[var(--text)]">{settings.notice}</p>
              <label className="flex items-center gap-2 text-[var(--text)]">
                <input type="checkbox" name="acknowledged" required />I have read this
              </label>
              <div>
                <button type="submit" className={BUTTON_PRIMARY}>
                  Confirm and resume
                </button>
              </div>
            </form>
          </Banner>
        </div>
      )}

      {settings.access === "off" ? (
        <p className="mt-3 text-[length:var(--text-body)] text-[var(--text-muted)]">
          Your community hasn&rsquo;t turned on connected agents. An Admin can, under Settings, Connected agents.
        </p>
      ) : open.length === 0 ? (
        <p className="mt-3 text-[length:var(--text-body)] text-[var(--text-muted)]">
          Connected agents are on, but your community hasn&rsquo;t opened any area to them yet. An Admin does that under Settings, Connected
          agents.
        </p>
      ) : (
        <section className={`${CARD} mt-6`} aria-labelledby="connect-agent">
          <h2 id="connect-agent" className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">
            Connect an agent
          </h2>
          <div className="mt-3">
            <CreateTokenForm
              areas={open.map((a) => ({
                value: a,
                label: AGENT_AREA_LABELS[a],
                reads: AGENT_AREA_READS[a],
                // Offered only where the community lets agents write at all and the area has something to write.
                writes:
                  settings.access === "read_write"
                    ? [AGENT_AREA_WRITES[a], a === "tasks" ? curationSentence : null].filter(Boolean).join(" ") || null
                    : null,
              }))}
              canWrite={settings.access === "read_write"}
              notice={settings.notice}
              noticeVersion={settings.noticeVersion}
              mcpUrl={`${appUrl.replace(/\/+$/, "")}/api/mcp`}
            />
          </div>
        </section>
      )}

      {tokens.length > 0 && (
        <ul className="mt-6 flex flex-col gap-2">
          {tokens.map((t) => (
            <li key={t.id} className={CARD}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-[length:var(--text-body)] font-medium text-[var(--text)]">{t.label}</span>
                <Tag tone={STATUS[t.status].tone}>{STATUS[t.status].label}</Tag>
                <code className="text-[length:var(--text-meta)] text-[var(--text-muted)]">{t.prefix}…</code>
                {t.status !== "revoked" && (
                  <span className="ml-auto">
                    <ConfirmDialog
                      trigger="Revoke"
                      triggerClassName={BUTTON_SECONDARY}
                      title={`Revoke ${t.label}?`}
                      confirmLabel="Revoke connection"
                      action={revokeAgentTokenAction}
                      fields={{ tokenId: t.id }}
                    >
                      The agent using it stops working at once. To connect it again you make a new connection.
                    </ConfirmDialog>
                  </span>
                )}
              </div>
              <p className="mt-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                Reads{" "}
                {[...new Set(t.scopes.flatMap((s) => {
                  const p = parseScope(s);
                  return p ? [AGENT_AREA_LABELS[p.area]] : [];
                }))].join(", ") || "nothing"}
                {t.scopes.some((s) => parseScope(s)?.verb === "write") && (
                  <>
                    {" "}
                    · may also write in{" "}
                    {t.scopes
                      .flatMap((s) => {
                        const p = parseScope(s);
                        return p?.verb === "write" ? [AGENT_AREA_LABELS[p.area]] : [];
                      })
                      .join(", ")}
                  </>
                )}{" "}
                · last used {t.lastUsedAt ? clock.date(t.lastUsedAt) : "never"} · {t.status === "revoked" ? "revoked" : t.status === "expired" ? "expired" : "expires"}{" "}
                {clock.date(t.revokedAt ?? t.expiresAt)}
              </p>
            </li>
          ))}
        </ul>
      )}

      {calls.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-[length:var(--text-meta)] text-[var(--accent-1)]">What your agents did recently</summary>
          <p className="mt-2 text-[length:var(--text-meta)] text-[var(--text-muted)]">
            Only you can see this. Kept for {periodText("agentCalls")}.
          </p>
          <ul className="mt-1 flex flex-col gap-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
            {calls.map((c) => (
              <li key={c.id}>
                {clock.date(c.createdAt)} · <code>{c.tool}</code>
                {c.isWrite && " (a change)"} · {c.outcome === "ok" ? "worked" : c.outcome.replace("_", " ")}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
