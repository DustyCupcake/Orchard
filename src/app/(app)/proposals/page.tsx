import { eq } from "drizzle-orm";
import Link from "next/link";
import { redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { db } from "@/db";
import { branch, member } from "@/db/schema";
import { getViewingContext } from "@/lib/view-as";
import { listProposals } from "@/lib/proposals";
import { listTasks } from "@/lib/tasks";
import { getCommunity, isAdmin, listTiers } from "@/lib/settings";
import {
  allowsMultipleGrants,
  listGrantsWithTaskInfo,
  type PermissionModuleKey,
} from "@/lib/permissions";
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

  const canGrantPermissions = await isAdmin(viewing);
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
  const [proposals, branches, members, tiers, communityTasksRaw, communityGrants, cycles, tagSuggestions, traitAxesRaw] =
    await Promise.all([
      listProposals(viewing, { status, cycleScope: { cycleIds: scopeCycleIds } }),
      db.select().from(branch).where(eq(branch.communityId, viewing.communityId)),
      db.select().from(member).where(eq(member.communityId, viewing.communityId)),
      listTiers(viewing),
      listTasks(viewing),
      canGrantPermissions ? listGrantsWithTaskInfo(viewing.communityId) : Promise.resolve([]),
      // Ungated by canGrantPermissions — every member activating a
      // proposal picks the new task's own cycle (below), not just an
      // admin granting permissions on it.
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

  // A brand-new proposal task can't already hold anything itself, so
  // "granted elsewhere" here just means "granted at all" — every
  // single-cardinality module with an existing grantee gets the same
  // "checking this moves it here" warning the settings panel and the
  // task detail view both show (docs/plans/development-plan.md's Phase 64).
  // For the two cycle-scoped modules, only a grant matching the form's
  // own default cycle counts as a conflict — a grant on a different
  // cycle isn't one.
  const elsewhereHolderByModule: Partial<Record<PermissionModuleKey, string>> = {};
  for (const g of communityGrants) {
    if (allowsMultipleGrants(g.moduleKey)) continue;
    if (g.cycleId !== defaultCycleId) continue;
    elsewhereHolderByModule[g.moduleKey] = g.title;
  }

  return (
    <main className="mx-auto max-w-[720px] px-6 py-10 md:px-12 md:py-14">
      <h1 className="text-[length:var(--text-display)] font-semibold leading-tight text-[var(--text)]">Proposals</h1>
      <p className="mt-2 text-[length:var(--text-body)] text-[var(--text-muted)]">
        The review queue —{" "}
        <Link href="/propose" className="text-[var(--accent-1)] hover:underline">
          propose a task
        </Link>
        , and any member can complete and activate one onto the board (there&rsquo;s no
        coordinator role gating this yet).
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
            elsewhereHolderByModule={elsewhereHolderByModule}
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
