import EffortFields from "@/components/EffortFields";
import { getViewerClock } from "@/lib/view-clock";
import AxisScaleField from "@/components/AxisScaleField";
import Link from "next/link";
import { Tag, BUTTON_PRIMARY, BUTTON_SECONDARY, INPUT, LABEL } from "@/components/ui/kit";
import PermissionGrantFields from "@/components/tasks/PermissionGrantFields";
import { type PermissionModuleKey } from "@/lib/permissions";
import { activateProposalAction, declineProposalAction } from "./actions";
import SelectField from "@/components/ui/SelectField";

type Proposal = {
  id: string;
  title: string;
  description: string;
  wantsToClaim: boolean;
  suggestedMemberNote: string | null;
  status: string;
  declineReason: string | null;
  // The real Task this proposal became, written on activation
  // (src/lib/proposals/crud.ts). Null while pending or declined.
  activatedTaskId: string | null;
  createdAt: Date;
  // The label of the member's agent connection, when a connected agent wrote
  // this on their behalf (docs/plans/mcp-interface-plan.md D4). Null for a
  // proposal the member made themselves.
  viaTokenLabel?: string | null;
  // Optional extras a proposer volunteered on /propose's own Advanced
  // section (src/app/(app)/propose/page.tsx) — every review field below
  // still defaults from these when set, but stays fully editable/
  // overridable here; nothing about activation is locked to what was
  // suggested.
  suggestedBranchId: string | null;
  suggestedCycleId: string | null;
  suggestedEffort: string | null;
  // jsonb — Drizzle infers this as unknown; cast at each use site,
  // matching this codebase's existing convention (e.g. contribution.ts's
  // identical `effortMagnitude as Record<string, unknown> | null`).
  suggestedEffortMagnitude: unknown;
  suggestedTags: string[] | null;
  suggestedCapacity: number | null;
  suggestedCritical: boolean | null;
  suggestedDueDate: string | null;
  suggestedAxisValues: unknown;
};

// A short read-only recap of whatever a proposer suggested, shown above
// the activation form so a reviewer sees it at a glance without having
// to open every disclosure below to discover it was already filled in.
function suggestionSummary(
  proposal: Proposal,
  branchNameById: Map<string, string>,
  cycleNameById: Map<string, string>,
) {
  const parts: string[] = [];
  if (proposal.suggestedBranchId) parts.push(branchNameById.get(proposal.suggestedBranchId) ?? "—");
  if (proposal.suggestedCycleId) parts.push(cycleNameById.get(proposal.suggestedCycleId) ?? "—");
  if (proposal.suggestedEffort) {
    const mag = proposal.suggestedEffortMagnitude as Record<string, unknown> | null;
    if (proposal.suggestedEffort === "one_off") {
      parts.push(`One-off${mag?.duration ? ` (${String(mag.duration)})` : ""}`);
    } else {
      const label = proposal.suggestedEffort === "ongoing" ? "Ongoing" : "Owns-a-thing";
      parts.push(`${label}${mag?.hours_per_week ? ` (${String(mag.hours_per_week)}h/week)` : ""}`);
    }
  }
  if (proposal.suggestedTags && proposal.suggestedTags.length > 0) parts.push(proposal.suggestedTags.join(", "));
  if (proposal.suggestedCapacity !== null) parts.push(`capacity ${proposal.suggestedCapacity}`);
  if (proposal.suggestedCritical) parts.push("critical");
  if (proposal.suggestedDueDate) parts.push(`due ${proposal.suggestedDueDate}`);
  return parts;
}

export default async function ProposalCard({
  proposal,
  branches,
  tiers,
  communityTasks,
  submitterName,
  suggestedMemberName,
  canGrantPermissions,
  canActivate,
  canDecline,
  disabledReasonByModule,
  cyclesEnabled,
  cycles,
  defaultCycleId,
  tagSuggestions,
  traitAxes,
  activatedTaskTitle,
}: {
  proposal: Proposal;
  branches: { id: string; name: string }[];
  tiers: { id: string; name: string }[];
  communityTasks: { id: string; title: string }[];
  submitterName: string;
  suggestedMemberName: string | null;
  canGrantPermissions: boolean;
  // Whether the viewer curates anywhere; the activation form is hidden otherwise.
  canActivate: boolean;
  // The proposer (to withdraw) or a curator; the server enforces it.
  canDecline: boolean;
  // Modules the viewer can attach nowhere they could place this task, with why.
  disabledReasonByModule: Partial<Record<PermissionModuleKey, string>>;
  cyclesEnabled: boolean;
  // The new task's own placement select — its grants' scopes derive
  // from wherever it lands (docs/plans/archive/cycle-scope-remediation-plan.md §2.1),
  // so this one cycle list is the only one the proposal form needs.
  // Every event, closed ones included — closed ones still name a proposal's
  // suggestion, but only open ones (and the one already suggested) are offered.
  cycles: { id: string; name: string; closedAt: Date | null }[];
  defaultCycleId: string | null;
  tagSuggestions: string[];
  traitAxes: { id: string; lowLabel: string; highLabel: string; optionLabels: string[] }[];
  // The activated task's own title, which the reviewer is free to have
  // edited away from the proposal's during activation — so the link's
  // name has to come from the task, not from `proposal.title`.
  activatedTaskTitle: string | null;
}) {
  const clock = await getViewerClock();
  const branchNameById = new Map(branches.map((b) => [b.id, b.name]));
  const cycleNameById = new Map(cycles.map((c) => [c.id, c.name]));
  const suggested = suggestionSummary(proposal, branchNameById, cycleNameById);
  const suggestedMag = proposal.suggestedEffortMagnitude as Record<string, unknown> | null;
  const suggestedAxisValues = (proposal.suggestedAxisValues as Record<string, number> | null) ?? {};

  return (
    <div className="mb-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-3.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[length:var(--text-body)] font-semibold text-[var(--text)]">{proposal.title}</span>
        {proposal.status !== "pending" && <Tag tone={proposal.status === "declined" ? "danger" : "success"}>{proposal.status}</Tag>}
      </div>
      <div className="mt-0.5 text-[length:var(--text-meta)] text-[var(--text-muted)]">
        Proposed by {submitterName} · {clock.date(proposal.createdAt)}
        {proposal.viaTokenLabel != null && (
          <>
            {" "}
            · <Tag tone="warning">Written by an agent</Tag> on {submitterName}&rsquo;s connection &ldquo;{proposal.viaTokenLabel}&rdquo;. Read it as a
            draft: check it before you activate it.
          </>
        )}
      </div>
      {proposal.activatedTaskId && (
        <p className="mt-1.5 text-[length:var(--text-body)] text-[var(--text)]">
          Now on the board as{" "}
          <Link
            href={`/tasks/${proposal.activatedTaskId}`}
            className="font-medium text-[var(--accent-1)] hover:underline"
          >
            {activatedTaskTitle ?? proposal.title}
          </Link>
        </p>
      )}
      {proposal.description && <p className="mt-1.5 text-[length:var(--text-body)] text-[var(--text)]">{proposal.description}</p>}
      {proposal.wantsToClaim && (
        <p className="mt-1.5 text-[length:var(--text-meta)] text-[var(--text-muted)]">{submitterName} would like to claim this themselves.</p>
      )}
      {suggestedMemberName && (
        <p className="mt-1.5 text-[length:var(--text-meta)] text-[var(--text-muted)]">
          Suggested for: {suggestedMemberName}
          {proposal.suggestedMemberNote && ` — ${proposal.suggestedMemberNote}`}
        </p>
      )}
      {suggested.length > 0 && (
        <p className="mt-1.5 text-[length:var(--text-meta)] text-[var(--text-muted)]">Proposer suggested: {suggested.join(" · ")}</p>
      )}
      {proposal.status === "declined" && proposal.declineReason && (
        <p className="mt-1.5 text-[length:var(--text-meta)] text-[var(--text-muted)]">Declined: {proposal.declineReason}</p>
      )}

      {proposal.status === "pending" && (
        <>
          {canActivate ? (
          <form action={activateProposalAction} className="mt-3 flex flex-col gap-2">
            <input type="hidden" name="proposalId" value={proposal.id} />

            <input type="text" name="title" defaultValue={proposal.title} placeholder="Title" className={INPUT} />
            <textarea name="description" defaultValue={proposal.description} rows={2} placeholder="Description" className={INPUT} />

            <div className="flex flex-wrap items-center gap-2">
              <SelectField name="branchId" required defaultValue={proposal.suggestedBranchId ?? ""} className={INPUT}>
                <option value="">Branch…</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </SelectField>

              {cyclesEnabled && (
                <SelectField name="cycleId" defaultValue={proposal.suggestedCycleId ?? defaultCycleId ?? ""} className={INPUT}>
                  <option value="">Community-level (no event)</option>
                  {cycles.filter((c) => !c.closedAt || c.id === proposal.suggestedCycleId).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </SelectField>
              )}

              <EffortFields
                defaultEffort={proposal.suggestedEffort ?? "one_off"}
                defaultDuration={typeof suggestedMag?.duration === "string" ? suggestedMag.duration : "few_hours"}
                defaultHoursPerWeek={
                  typeof suggestedMag?.hours_per_week === "number" ? suggestedMag.hours_per_week : undefined
                }
              />
            </div>

            <input
              type="text"
              name="tags"
              placeholder="tags (comma-separated)"
              defaultValue={proposal.suggestedTags?.join(", ") ?? ""}
              list={`tag-suggestions-${proposal.id}`}
              className={INPUT}
            />
            <datalist id={`tag-suggestions-${proposal.id}`}>
              {tagSuggestions.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>

            {traitAxes.length > 0 && (
              <div className="flex flex-col gap-2">
                <span className={LABEL}>What kind of task is this? (optional)</span>
                {traitAxes.map((axis) => (
                  <AxisScaleField
                    key={axis.id}
                    axis={axis}
                    name={`axis_${axis.id}`}
                    defaultValue={suggestedAxisValues[axis.id] ?? null}
                  />
                ))}
              </div>
            )}

            <label className="flex flex-col gap-1">
              <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">Due date (optional — becomes a task milestone)</span>
              <input
                type="date"
                name="dueDate"
                defaultValue={proposal.suggestedDueDate ?? ""}
                className={`${INPUT} w-fit`}
              />
            </label>

            <details className="rounded-[var(--radius-md)] border border-[var(--border)] p-3">
              <summary className="cursor-pointer text-[length:var(--text-body)] font-medium text-[var(--text)]">More options</summary>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-1.5 text-[length:var(--text-body)] text-[var(--text-muted)]">
                  Capacity:
                  <input
                    type="number"
                    name="capacity"
                    placeholder="1"
                    min={1}
                    defaultValue={proposal.suggestedCapacity ?? ""}
                    className={`${INPUT} w-20`}
                  />
                </label>
                <label className="flex items-center gap-2 text-[length:var(--text-body)] text-[var(--text)]">
                  <input type="checkbox" name="critical" defaultChecked={proposal.suggestedCritical ?? false} /> Critical
                </label>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <select name="openness" defaultValue="request" className={INPUT}>
                  <option value="open">Open</option>
                  <option value="request">Request</option>
                  <option value="coordination_approved">Coordination-approved</option>
                  <option value="community_endorsed">Community-endorsed</option>
                </select>

                <input
                  type="number"
                  name="endorsementThreshold"
                  placeholder="endorsement threshold (0 = none needed)"
                  min={0}
                  className={`${INPUT} w-44`}
                />
                <input type="datetime-local" name="browsePeriodEnd" className={INPUT} />
                <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">(if community-endorsed — read on the event&rsquo;s clock, or the community&rsquo;s)</span>
              </div>
            </details>

            <details className="rounded-[var(--radius-md)] border border-[var(--border)] p-3">
              <summary className="cursor-pointer text-[length:var(--text-body)] font-medium text-[var(--text)]">Add a requirement (optional)</summary>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <select name="requirementType" defaultValue="" className={INPUT}>
                  <option value="">No requirement</option>
                  <option value="tier">Tier</option>
                  <option value="language">Language</option>
                  <option value="completed_task">Completed a specific task</option>
                  <option value="custom">Custom flag</option>
                </select>
                <select name="requirementMode" defaultValue="individual_gate" className={INPUT}>
                  <option value="individual_gate">Individual gate (blocks claiming)</option>
                  <option value="group_coverage">Group coverage (flags, doesn&rsquo;t block)</option>
                  <option value="soft_priority">Soft priority (surfacing only)</option>
                </select>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <select name="requirementTierId" defaultValue="" className={INPUT}>
                  <option value="">Tier…</option>
                  {tiers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">(if type = tier)</span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input type="text" name="requirementLanguage" placeholder="language" className={INPUT} />
                <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">(if type = language)</span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <select name="requirementCompletedTaskId" defaultValue="" className={INPUT}>
                  <option value="">Task…</option>
                  {communityTasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </select>
                <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">(if type = completed task)</span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input type="text" name="requirementFlag" placeholder="custom flag" className={INPUT} />
                <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">(if type = custom)</span>
              </div>
            </details>

            <details className="rounded-[var(--radius-md)] border border-[var(--border)] p-3">
              <summary className="cursor-pointer text-[length:var(--text-body)] font-medium text-[var(--text)]">Depends on (optional)</summary>
              <p className="mt-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">ctrl/cmd-click to select more than one</p>
              <select name="dependsOnTaskIds" multiple className={`${INPUT} mt-2 h-24`}>
                {communityTasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            </details>

            {canGrantPermissions && (
              <details className="rounded-[var(--radius-md)] border border-[var(--border)] p-3">
                <summary className="cursor-pointer text-[length:var(--text-body)] font-medium text-[var(--text)]">
                  Permissions granted by this task (optional)
                </summary>
                <p className="mt-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                  A task grants what it sits in: wherever this proposal lands on the board, each permission
                  you add is granted for that task&rsquo;s own scope only, and only if your role covers it
                  there. The placement you pick below decides that.
                </p>
                <div className="mt-3">
                  <PermissionGrantFields
                    name="grantModuleKeys"
                    disabledReasonByModule={disabledReasonByModule}
                    noteByModule={{
                      // The one check here whose reach the branch dropdown
                      // above can't narrow — worth saying at the point of
                      // ticking it, since those selects sit right there.
                      community_coordination:
                        "Ignores the branch. Placed in an event, it coordinates that event; left outside one, it coordinates the whole community.",
                    }}
                  />
                </div>
              </details>
            )}

            <button type="submit" className={`${BUTTON_PRIMARY} w-fit`}>
              Activate onto the board
            </button>
          </form>
          ) : (
            <p className="mt-3 text-[length:var(--text-meta)] text-[var(--text-muted)]">
              A task curator will review this one.
            </p>
          )}

          {canDecline && (
            <form action={declineProposalAction} className="mt-2 flex gap-2">
              <input type="hidden" name="proposalId" value={proposal.id} />
              <input type="text" name="reason" placeholder="reason (optional)" className={`${INPUT} flex-1`} />
              <button type="submit" className={BUTTON_SECONDARY}>
                Decline
              </button>
            </form>
          )}
        </>
      )}
    </div>
  );
}
