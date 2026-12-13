"use client";

import { useActionState, useState } from "react";
import { Banner, BUTTON_PRIMARY, BUTTON_SECONDARY, INPUT, LABEL } from "@/components/ui/kit";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { createAgentTokenAction, type CreateAgentTokenResult } from "./actions";

export type AreaOption = { value: string; label: string; reads: string; writes: string | null };

const EXPIRY_CHOICES = [
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
  { days: 365, label: "1 year" },
];

/**
 * Make a connection. The token is shown once, in the result of the action, and
 * lives only in this component's state: there is no page to come back to for
 * it, and it is not in the URL (docs/plans/mcp-interface-plan.md D2).
 */
export default function CreateTokenForm({
  areas,
  canWrite,
  notice,
  noticeVersion,
  mcpUrl,
}: {
  areas: AreaOption[];
  canWrite: boolean;
  notice: string;
  noticeVersion: number;
  mcpUrl: string;
}) {
  const [state, formAction] = useActionState(createAgentTokenAction, {} as CreateAgentTokenResult);
  const [dismissed, setDismissed] = useState<CreateAgentTokenResult | null>(null);

  if (state.ok && state.token && dismissed !== state) {
    const config = JSON.stringify(
      { mcpServers: { orchard: { type: "http", url: mcpUrl, headers: { Authorization: `Bearer ${state.token}` } } } },
      null,
      2,
    );
    return (
      <div className="flex flex-col gap-3" role="status">
        <Banner tone="success">
          <strong>{state.label}</strong> is connected. Copy the token now: it is shown once and Orchard can&rsquo;t show it again. It stops
          working on {state.expiresOn}, or sooner if you revoke it.
        </Banner>
        <label className="flex flex-col gap-1">
          <span className={LABEL}>Your token</span>
          <input readOnly value={state.token} onFocus={(e) => e.currentTarget.select()} className={`${INPUT} font-mono`} />
        </label>
        <label className="flex flex-col gap-1">
          <span className={LABEL}>For Claude Code, or any client that reads an .mcp.json file</span>
          <textarea readOnly rows={9} value={config} onFocus={(e) => e.currentTarget.select()} className={`${INPUT} font-mono`} />
        </label>
        <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
          The address is <code>{mcpUrl}</code>. Treat the token like a password: anyone who has it can read what you opened to it.
        </p>
        <div>
          <button type="button" className={BUTTON_SECONDARY} onClick={() => setDismissed(state)}>
            I&rsquo;ve copied it
          </button>
        </div>
      </div>
    );
  }

  return (
    <form action={formAction} className="flex flex-col gap-3">
      {state.error && <Banner tone="danger">{state.error}</Banner>}
      <input type="hidden" name="noticeVersion" value={noticeVersion} />
      <label className="flex max-w-[420px] flex-col gap-1">
        <span className={LABEL}>Name this connection</span>
        <input name="label" required maxLength={60} placeholder="laptop Claude Code" className={INPUT} />
      </label>
      <fieldset className="flex flex-col gap-2">
        <legend className={LABEL}>What it may read</legend>
        {areas.map((a) => (
          <label key={a.value} className="flex items-start gap-2 text-[length:var(--text-body)]">
            <input type="checkbox" name="areas" value={a.value} defaultChecked className="mt-1" />
            <span>
              {a.label}
              <span className="block text-[length:var(--text-meta)] text-[var(--text-muted)]">{a.reads}</span>
            </span>
          </label>
        ))}
        <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
          It reads only what you could read yourself.
          {canWrite ? " It can't change anything unless you also tick a box below." : " Your community lets agents read but not write."}
        </p>
      </fieldset>
      {areas.some((a) => a.writes) && (
        <fieldset className="flex flex-col gap-2">
          <legend className={LABEL}>What it may also do (off unless you tick it)</legend>
          {areas
            .filter((a) => a.writes)
            .map((a) => (
              <label key={a.value} className="flex items-start gap-2 text-[length:var(--text-body)]">
                <input type="checkbox" name="writeAreas" value={a.value} className="mt-1" />
                <span>
                  {a.label}: write
                  <span className="block text-[length:var(--text-meta)] text-[var(--text-muted)]">{a.writes}</span>
                </span>
              </label>
            ))}
        </fieldset>
      )}
      <label className="flex max-w-[220px] flex-col gap-1">
        <span className={LABEL}>It stops working after</span>
        <select name="expiresInDays" defaultValue={30} className={INPUT}>
          {EXPIRY_CHOICES.map((c) => (
            <option key={c.days} value={c.days}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <div className="rounded-[var(--radius-md)] border border-[var(--border)] p-3">
        <p className={LABEL}>What your community says about this</p>
        <p className="mt-1 whitespace-pre-line text-[length:var(--text-body)] text-[var(--text)]">{notice}</p>
        <label className="mt-2 flex items-center gap-2 text-[length:var(--text-body)]">
          <input type="checkbox" name="acknowledged" required />I have read this
        </label>
      </div>
      <div>
        <SubmitButton className={BUTTON_PRIMARY} pendingLabel="Connecting…">
          Create connection
        </SubmitButton>
      </div>
    </form>
  );
}
