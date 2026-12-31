import Link from "next/link";
import { getViewerClock } from "@/lib/view-clock";
import { getDayLabeler } from "@/lib/day-labeler";
import type { DayView } from "@/lib/dates";
import { FlameIcon } from "@phosphor-icons/react/dist/ssr";
import type { requirement as requirementTable } from "@/db/schema";
import { describeRequirement, isSelfAssignWorthAskingAbout } from "@/lib/tasks";
import { attentionReasonText, type AttentionReason } from "@/lib/attention/compute";
import { attentionLabel, effortSummary } from "@/lib/format";
import { Tag, ATTENTION_TONE, BUTTON_PRIMARY, BUTTON_SECONDARY, INPUT } from "@/components/ui/kit";
import { PeopleInline } from "@/components/ui/Avatar";
import ActionMenu from "@/components/ui/ActionMenu";
import { TaskSelectionCheckbox } from "@/components/tasks/BulkClaimSelect";
import ClaimGate from "@/components/tasks/ClaimGate";
import { BranchChip, CapacityChip, DateChip, EffortChip } from "@/components/tasks/MetaChips";
import {
  boardConfirmClaimAction,
  claimAction,
  escalateTaskAction,
  finishAction,
  finishWaitingAction,
  parkAction,
  releaseAction,
  resumeAction,
  withdrawRequestAction,
} from "./actions";

const ATTENTION_BORDER_VAR: Record<string, string> = {
  soft: "var(--warning)",
  hard: "var(--danger)",
  escalated: "var(--danger)",
};

type Assignment = {
  taskId: string;
  memberId: string;
  memberName: string;
  avatarColor: string | null;
  avatarEmoji: string | null;
  isShadow: boolean;
  // Set when a missed confirmation made the holder outgoing: their seat reads as open.
  confirmationLapsedAt?: Date | null;
  // Set when an endorsement round opened by objections did not endorse the holder: same, their seat reads as open.
  displacedAt?: Date | null;
};
const personOf = (a: Assignment) => ({ id: a.memberId, name: a.memberName, avatarColor: a.avatarColor, avatarEmoji: a.avatarEmoji });
type Requirement = typeof requirementTable.$inferSelect;
type Task = {
  id: string;
  title: string;
  description: string;
  status: string;
  capacity: number | null;
  openness: string;
  effort: string;
  effortMagnitude: unknown;
  nextCheckinAt: Date | null;
  waitingNote: string | null;
  critical: boolean;
  attentionLevel: string;
  attentionReason: AttentionReason | null;
  cycleId: string | null;
  phaseId: string | null;
};

// Task UI grammar (docs/design_handoff_conventions/README.md):
// - No status icon here — kanban columns / phase groups / coverage
//   groups already carry status; an icon would be noise.
// - One primary action per state, everything else in the ⋯ menu.
// - Requirements summarize: unmet individual gates listed, the rest
//   collapse to "N of M met"; soft_priority is detail-page-only.
export default async function TaskCard({
  task,
  assignments,
  requirements,
  unmetRequirements,
  groupCoverage,
  tierNames,
  branchName,
  currentMemberId,
  myPendingRequestId,
  isCoordinationHolderForTask,
  coordinationName,
  backstopName,
  dayView,
}: {
  task: Task;
  assignments: Assignment[];
  requirements: Requirement[];
  unmetRequirements: Requirement[];
  groupCoverage: Map<string, boolean>;
  tierNames: Map<string, string>;
  branchName: string;
  currentMemberId: string;
  myPendingRequestId: string | null;
  // §5.3 (docs/plans/archive/cycle-scope-remediation-plan.md) — the viewer's own
  // coordination coverage resolved from both dimensions: their branch
  // column or the task's cycle row. `coordinationName` is the
  // covering holder's name (whoever holds it, for every viewer).
  isCoordinationHolderForTask: boolean;
  coordinationName: string | null;
  backstopName: string | null;
  /** What the surrounding view already says (a phase card names its phase), so a date needn't repeat it. */
  dayView?: DayView;
}) {
  const clock = await getViewerClock();
  const labeler = await getDayLabeler();
  // A shadow isn't a real holder — doesn't count toward capacity, isn't
  // who "Held by" means — see docs/spec.md's "Shadow slots & succession"
  // and lifecycle.ts's assignmentCount(), which excludes them the same way.
  const realAssignments = assignments.filter((a) => !a.isShadow);
  const shadowAssignments = assignments.filter((a) => a.isShadow);
  const holds = realAssignments.some((a) => a.memberId === currentMemberId);
  const shadowing = shadowAssignments.some((a) => a.memberId === currentMemberId);
  const seated = realAssignments.filter((a) => !a.confirmationLapsedAt && !a.displacedAt).length;
  const hasRoom = task.capacity === null || seated < task.capacity;
  const unmetIds = new Set(unmetRequirements.map((r) => r.id));
  const eligible = unmetRequirements.length === 0;

  const requestGated = task.openness === "request" || task.openness === "coordination_approved";
  // A parked (waiting) task is joinable like a claimed one, and joining
  // never changes the parking (performClaimInTx).
  const parkedOrClaimed = task.status === "claimed" || task.status === "waiting";
  const joiningRequiresRequest = parkedOrClaimed && realAssignments.length > 0 && requestGated;
  const isCommunityEndorsed = task.openness === "community_endorsed";

  // A coordinator claiming their own unclaimed/flagged task opens the
  // self-assign dialog instead of claiming straight away — the same
  // predicate and the same server-side enforcement as
  // tasks/[id]/page.tsx (see join-requests.ts's claimOrRequestToJoin),
  // but the board card keeps a real Claim button either way. It used to
  // delete the button and link to the task page instead, which is what
  // made the ask feel permanent rather than something you'd only meet by
  // actually trying to claim something.
  const claimIsGated = isCoordinationHolderForTask && isSelfAssignWorthAskingAbout(task);

  const canAct =
    !isCommunityEndorsed &&
    !shadowing &&
    (task.status === "unclaimed" || (parkedOrClaimed && !holds && hasRoom)) &&
    eligible &&
    !myPendingRequestId;
  const canClaim = canAct && !joiningRequiresRequest;
  const canRequest = canAct && joiningRequiresRequest;
  const blockedByRequirements =
    !isCommunityEndorsed &&
    !shadowing &&
    (task.status === "unclaimed" || (parkedOrClaimed && !holds && hasRoom)) &&
    !eligible &&
    !myPendingRequestId;
  const canShadow = !holds && !shadowing && (task.status === "claimed" || task.status === "waiting");
  // D5 (docs/plans/task-interface-plan.md) — a coordinator (or a current
  // holder) can propose someone for a slot on any non-endorsed, non-done
  // task, even a full or waiting one; at capacity the nomination raises
  // the count by one. The form lives in the task page's "Who's on it"
  // section, right at the top of the main column.
  const canAskSomeone =
    !isCommunityEndorsed && task.status !== "done" && (isCoordinationHolderForTask || holds);
  const attention = attentionLabel(task.attentionLevel, task.status);
  const attentionReason = attentionReasonText(
    task,
    (date) => labeler.label(date, { cycleId: task.cycleId, phaseId: task.phaseId }, dayView).visible,
  );

  // Requirements summarization — individual_gate: unmet listed, met
  // counted; group_coverage: one standing status line each;
  // soft_priority: hidden on cards (detail page only).
  const gateReqs = requirements.filter((r) => r.mode === "individual_gate");
  const unmetGateReqs = gateReqs.filter((r) => unmetIds.has(r.id));
  const metGateCount = gateReqs.length - unmetGateReqs.length;
  const coverageReqs = requirements.filter((r) => r.mode === "group_coverage");

  // ── Action wiring (one primary + menu, per the grammar table) ──
  const escalateForm = isCoordinationHolderForTask && task.attentionLevel !== "escalated" && (
    <form action={escalateTaskAction}>
      <input type="hidden" name="taskId" value={task.id} />
      <button type="submit">Escalate</button>
    </form>
  );
  const releaseForm = (
    <form action={releaseAction}>
      <input type="hidden" name="taskId" value={task.id} />
      <button type="submit">Release</button>
    </form>
  );
  const shadowLink = canShadow && <Link href={`/tasks/${task.id}`}>Shadow this task</Link>;

  let primaryAction: React.ReactNode = null;
  let secondaryAction: React.ReactNode = null;
  const menuItems: React.ReactNode[] = [];

  if ((canClaim || canRequest) && !holds) {
    primaryAction = (
      <ClaimGate
        taskId={task.id}
        claimLabel={canRequest ? "Request to join" : "Claim"}
        gated={claimIsGated}
        confirmClaimAction={claimIsGated ? boardConfirmClaimAction : claimAction}
      />
    );
    if (shadowLink) menuItems.push(shadowLink);
    if (escalateForm) menuItems.push(escalateForm);
  } else if (task.status === "claimed" && holds) {
    primaryAction = (
      <form action={finishAction}>
        <input type="hidden" name="taskId" value={task.id} />
        <button type="submit" className={BUTTON_PRIMARY}>
          Finish
        </button>
      </form>
    );
    // Park needs inputs (date + note), so it's a disclosure, not a menu row.
    secondaryAction = (
      <details className="w-full">
        <summary className="inline-flex cursor-pointer items-center text-[length:var(--text-meta)] font-medium text-[var(--text-muted)] hover:text-[var(--text)]">
          Park until a check-in date…
        </summary>
        <form action={parkAction} className="mt-2 flex flex-wrap items-center gap-2">
          <input type="hidden" name="taskId" value={task.id} />
          <input type="date" name="nextCheckinAt" required className={`${INPUT} min-w-0`} />
          <input
            type="text"
            name="waitingNote"
            placeholder="waiting on…"
            className={`${INPUT} min-w-0 flex-1 basis-32`}
          />
          <button type="submit" className={BUTTON_SECONDARY}>
            Park
          </button>
        </form>
      </details>
    );
    menuItems.push(releaseForm);
    if (escalateForm) menuItems.push(escalateForm);
  } else if (task.status === "waiting" && holds) {
    primaryAction = (
      <form action={resumeAction}>
        <input type="hidden" name="taskId" value={task.id} />
        <button type="submit" className={BUTTON_PRIMARY}>
          Resume
        </button>
      </form>
    );
    menuItems.push(
      <form action={finishWaitingAction}>
        <input type="hidden" name="taskId" value={task.id} />
        <button type="submit">Mark done</button>
      </form>,
      <Link href={`/tasks/${task.id}`}>Re-snooze…</Link>,
      releaseForm,
    );
    if (escalateForm) menuItems.push(escalateForm);
  } else if (shadowing) {
    secondaryAction = (
      <form action={releaseAction}>
        <input type="hidden" name="taskId" value={task.id} />
        <button type="submit" className={BUTTON_SECONDARY}>
          Stop shadowing
        </button>
      </form>
    );
    if (escalateForm) menuItems.push(escalateForm);
  } else {
    // Not actionable for this viewer (endorsed flow, blocked, pending,
    // or just someone else's task) — links/menu only.
    if (shadowLink) menuItems.push(shadowLink);
    if (escalateForm) menuItems.push(escalateForm);
  }

  // State-independent, so it lands after the per-state items: proposing
  // someone is about filling the slot, not about the viewer's own hold.
  if (canAskSomeone) {
    // ?nominate=1 makes the task page render its "Nominate someone"
    // disclosure open, and #nominate scrolls to the form inside it. The
    // query does the opening because a fragment alone only opens a closed
    // <details> on a full page load, not on a client-side navigation.
    menuItems.push(<Link href={`/tasks/${task.id}?nominate=1#nominate`}>Ask someone about a slot…</Link>);
  }

  return (
    <div
      className="mb-3 rounded-[var(--radius-md)] border p-3"
      style={{
        borderColor: "var(--border)",
        borderLeft: `3px solid ${attention ? ATTENTION_BORDER_VAR[task.attentionLevel] : "var(--border)"}`,
        background: task.critical ? "var(--danger-soft)" : "var(--surface)",
      }}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <TaskSelectionCheckbox taskId={task.id} title={task.title} />
        {task.critical && (
          <span className="text-[var(--danger)]" title="Critical" aria-label="Critical" role="img">
            <FlameIcon size={14} weight="fill" />
          </span>
        )}
        <Link href={`/tasks/${task.id}`} className="text-[length:var(--text-body)] font-semibold text-[var(--text)] hover:text-[var(--accent-1)]">
          {task.title}
        </Link>
        {attention && <Tag tone={ATTENTION_TONE[task.attentionLevel] ?? "neutral"}>{attention}</Tag>}
        {/* docs/plans/archive/cycle-scope-remediation-plan.md §5.5 — an unclaimed
            critical in a scope that has a backstop names its accountable
            holder while staying open and claimable by anyone (D5). */}
        {backstopName && <Tag tone="danger">Backstop: {backstopName}</Tag>}
        {/* docs/plans/archive/cycle-scope-remediation-plan.md §5.3 — the covering
            coordination holder, resolved from both dimensions (§2.4):
            a cycle-less holder lights up its branch column, a
            cycle-placed holder its cycle row. */}
        {coordinationName && <Tag tone="neutral">Coordinated by {coordinationName}</Tag>}
        {task.cycleId === null && <Tag>not event-scoped</Tag>}
      </div>

      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
        <BranchChip name={branchName} />
        <EffortChip summary={effortSummary(task.effort, task.effortMagnitude)} />
        <CapacityChip held={seated} capacity={task.capacity} critical={task.critical} />
      </div>

      {attentionReason && (
        <p className="mt-1.5 text-[length:var(--text-meta)] text-[var(--text-muted)]">{attentionReason}</p>
      )}

      {task.description && (
        <p className="mt-1.5 line-clamp-2 text-[length:var(--text-body)] text-[var(--text)]">{task.description}</p>
      )}

      {realAssignments.length > 0 && (
        <p className="mt-1.5 text-[length:var(--text-meta)] text-[var(--text)]">
          Held by: <PeopleInline people={realAssignments.map(personOf)} />
        </p>
      )}
      {shadowAssignments.length > 0 && (
        <p className="mt-0.5 text-[length:var(--text-meta)] text-[var(--text-muted)]">
          Shadowed by: <PeopleInline people={shadowAssignments.map(personOf)} />
        </p>
      )}
      {task.status === "waiting" && (
        <p className="mt-1.5 flex flex-wrap items-center gap-2 text-[length:var(--text-meta)] text-[var(--text)]">
          <DateChip date={task.nextCheckinAt ? labeler.instantLabel(task.nextCheckinAt, clock.timeZone, { cycleId: task.cycleId, phaseId: task.phaseId }, dayView).visible : "—"} label="Check-in" />
          {task.waitingNote && <span className="text-[var(--text-muted)]">— {task.waitingNote}</span>}
        </p>
      )}

      {(unmetGateReqs.length > 0 || metGateCount > 0 || coverageReqs.length > 0) && (
        <ul className="my-1.5 flex flex-col gap-0.5 text-[length:var(--text-meta)]">
          {unmetGateReqs.map((r) => (
            <li key={r.id} className="text-[var(--danger)]">
              {describeRequirement(r, tierNames)} (not met)
            </li>
          ))}
          {gateReqs.length > 0 && unmetGateReqs.length === 0 && (
            <li className="text-[var(--success)]">
              {metGateCount} of {gateReqs.length} requirement{gateReqs.length !== 1 ? "s" : ""} met
            </li>
          )}
          {gateReqs.length > 0 && unmetGateReqs.length > 0 && metGateCount > 0 && (
            <li className="text-[var(--text-muted)]">
              {metGateCount} of {gateReqs.length} met
            </li>
          )}
          {coverageReqs.map((r) => {
            const covered = groupCoverage.get(r.id) ?? false;
            return (
              <li key={r.id} className={covered ? "text-[var(--success)]" : "text-[var(--warning)]"}>
                {describeRequirement(r, tierNames)} — {covered ? "covered" : "not yet covered"}
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        {primaryAction}
        {secondaryAction}

        {myPendingRequestId && (
          <>
            <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">Request pending</span>
            <form action={withdrawRequestAction}>
              <input type="hidden" name="taskId" value={task.id} />
              <input type="hidden" name="requestId" value={myPendingRequestId} />
              <button type="submit" className={BUTTON_SECONDARY}>
                Withdraw
              </button>
            </form>
          </>
        )}
        {blockedByRequirements && (
          <span className="text-[length:var(--text-meta)] text-[var(--danger)]">Not eligible — see unmet requirements</span>
        )}
        {claimIsGated && (
          <Link href={`/tasks/${task.id}`} className="text-[length:var(--text-meta)] font-medium text-[var(--accent-1)] hover:underline">
            Ask someone else about this →
          </Link>
        )}
        {isCommunityEndorsed && !holds && (
          <Link href={`/tasks/${task.id}`} className="text-[length:var(--text-meta)] font-medium text-[var(--accent-1)] hover:underline">
            Put yourself forward or endorse a candidate →
          </Link>
        )}
        {shadowing && <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">Shadowing</span>}

        {menuItems.length > 0 && (
          <span className="ml-auto">
            <ActionMenu>{menuItems.map((item, i) => <span key={i}>{item}</span>)}</ActionMenu>
          </span>
        )}
      </div>
    </div>
  );
}
