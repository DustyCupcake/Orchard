import { eq } from "drizzle-orm";
import Link from "next/link";
import { redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { db } from "@/db";
import { branch, member } from "@/db/schema";
import { getViewingContext } from "@/lib/view-as";
import { listProposals } from "@/lib/proposals";
import { listTasks } from "@/lib/tasks";
import { curatesAnywhere } from "@/lib/curation";
import { getCommunity, listTiers } from "@/lib/settings";
import { PERMISSION_MODULE_KEYS, type PermissionModuleKey } from "@/lib/permissions";
import { resolveGrantAttach } from "@/lib/grant-attach";
import { resolveDefaultScopeSegment, resolveViewScopeFromSegment, listCycles } from "@/lib/cycles";
import { listAllDistinctTags } from "@/lib/tags";
import { COMMITMENT_PREFERENCE_AXIS_KEY, listTraitAxes } from "@/lib/trait-axes";
import { Banner } from "@/components/ui/kit";
import ProposalCard from "./ProposalCard";

export const dynamic = "force-dynamic";

export default async function ProposalsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; submitted?: string; status?: string }>;
}) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) {
    redirect(await loginUrl());
  }

  const { error, submitted, status } = await searchParams;

  // The placement is picked in the form, so show Activate to anyone who
  // curates somewhere; the server gates the placement actually chosen.
  const canActivate = await curatesAnywhere(viewing);
  // The viewer's own event scope (same resolution the board uses): the
  // selected event(s) plus community-level proposals, which stay
  // visible whichever event is selected.
  const activeScopeSegment = await resolveDefaultScopeSegment(viewing);
  const activeScope = await resolveViewScopeFromSegment(viewing, activeScopeSegment);
  const scopeCycleIds = activeScope
    ? activeScope.kind === "aggregate"
      ? activeScope.cycles.map((c) => c.id)
      : [activeScope.cycle.id]
    : [];
  const [proposals, branches, members, tiers, communityTasksRaw, cycles, tagSuggestions, traitAxesRaw] =
    await Promise.all([
      listProposals(viewing, { status, cycleScope: { cycleIds: scopeCycleIds } }),
      db.select().from(branch).where(eq(branch.communityId, viewing.communityId)),
      db.select().from(member).where(eq(member.communityId, viewing.communityId)),
      listTiers(viewing),
      listTasks(viewing),
      // Every member activating a proposal picks the new task's own cycle.
      listCycles(viewing),
      listAllDistinctTags(viewing),
      listTraitAxes(viewing),
    ]);
  const traitAxes = traitAxesRaw.filter((a) => a.key !== COMMITMENT_PREFERENCE_AXIS_KEY);
  const communityTasks = communityTasksRaw.map((t) => ({ id: t.id, title: t.title }));
  // Already loaded for the form's own "depends on" / "completed task"
  // selects, so naming an activated proposal's task costs nothing extra.
  const taskTitleById = new Map(communityTasks.map((t) => [t.id, t.title] as const));

  const memberNameById = new Map(members.map((m) => [m.id, m.name]));

  // The activation form's shared cycle-select default (docs/
  // development-plan.md's Phase 68) — the viewer's own resolved active
  // scope, when it's a specific cycle; mirrors the task detail page's
  // identical default exactly. Also now the default for the new task's
  // own cycleId field, not just the permissions grant's cycle scope.
  const communityRow = await getCommunity(viewing);
  const defaultCycleId = await (async () => {
    const segment = await resolveDefaultScopeSegment(viewing);
    const scope = await resolveViewScopeFromSegment(viewing, segment);
    return scope?.kind === "single" && !scope.cycle.closedAt ? scope.cycle.id : null;
  })();

  // Who may attach what depends on where the task lands, which the form
  // picks. Offer a module if the viewer could attach it on a task in any
  // branch (at the default event or outside one); the server re-checks the
  // placement actually chosen and skips what the viewer may not attach there.
  // The field shows to anyone who can attach at least one module somewhere.
  const placementCycleIds = [...new Set<string | null>([null, defaultCycleId])];
  const reasonByModule = new Map<PermissionModuleKey, string>();
  const attachable = new Set<PermissionModuleKey>();
  for (const b of branches) {
    for (const cycleId of placementCycleIds) {
      const decisions = await resolveGrantAttach(viewing, { communityId: viewing.communityId, branchId: b.id, cycleId });
      for (const [k, d] of decisions) {
        if (d.allowed) attachable.add(k);
        else if (!reasonByModule.has(k)) reasonByModule.set(k, d.reason);
      }
    }
  }
  const canGrantPermissions = attachable.size > 0;
  const disabledReasonByModule: Partial<Record<PermissionModuleKey, string>> = {};
  for (const k of PERMISSION_MODULE_KEYS) {
    if (!attachable.has(k)) disabledReasonByModule[k] = reasonByModule.get(k) ?? "You can't attach this permission.";
  }

  return (
    <main className="mx-auto max-w-[720px] px-6 py-10 md:px-12 md:py-14">
      <h1 className="text-[length:var(--text-display)] font-semibold leading-tight text-[var(--text)]">Proposals</h1>
      <p className="mt-2 text-[length:var(--text-body)] text-[var(--text-muted)]">
        The review queue —{" "}
        <Link href="/propose" className="text-[var(--accent-1)] hover:underline">
          propose a task
        </Link>
        , and a task curator can complete and activate one onto the board.
      </p>

      {submitted && <div className="mt-4"><Banner tone="success">Proposal submitted — thank you!</Banner></div>}
      {error && <div className="mt-4"><Banner tone="danger">{error}</Banner></div>}

      {proposals.length === 0 && <p className="mt-6 text-[length:var(--text-body)] text-[var(--text-muted)]">Nothing here.</p>}

      <div className="mt-6">
        {proposals.map((p) => (
          <ProposalCard
            key={p.id}
            proposal={p}
            branches={branches}
            tiers={tiers}
            communityTasks={communityTasks}
            submitterName={memberNameById.get(p.submittedBy) ?? "—"}
            suggestedMemberName={
              p.suggestedMemberId ? (memberNameById.get(p.suggestedMemberId) ?? "—") : null
            }
            canGrantPermissions={canGrantPermissions}
            canActivate={canActivate}
            canDecline={canActivate || p.submittedBy === viewing.id}
            disabledReasonByModule={disabledReasonByModule}
            cyclesEnabled={communityRow.cyclesEnabled}
            cycles={cycles}
            defaultCycleId={defaultCycleId}
            tagSuggestions={tagSuggestions}
            traitAxes={traitAxes}
            activatedTaskTitle={p.activatedTaskId ? (taskTitleById.get(p.activatedTaskId) ?? null) : null}
          />
        ))}
      </div>
    </main>
  );
}
