import { eq, inArray } from "drizzle-orm";
import { redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { db } from "@/db";
import { phase, task } from "@/db/schema";
import { settingsChangeEntityEnum } from "@/db/schema";
import { getViewingContext } from "@/lib/view-as";
import { getCommunity, listBranches, listCycleTypes, listPendingBranches, listTiers, requireAdmins } from "@/lib/settings";
import Tabs from "@/components/ui/Tabs";
import {
  listGrantsWithTaskInfo,
  listHoldersByTaskId,
  listOpenModuleKeys,
  countConflictReportsVisibleToWholeTeam,
  type PermissionModuleKey,
} from "@/lib/permissions";
import { listTasks } from "@/lib/tasks";
import { listCycles } from "@/lib/cycles";
import { resolveViewScopeCycleForMember } from "@/lib/cycles/view-scope";
import { listProfileQuestions } from "@/lib/profile-questions";
import { toFieldShape, type TextValidation } from "@/lib/field-shape";
import { listTraitAxes } from "@/lib/trait-axes";
import { listSensitiveFieldAccessRules } from "@/lib/sensitive-data";
import { listForms } from "@/lib/forms";
import { listConsentPurposes } from "@/lib/consent";
import { getFoundersAssemblyPromptState } from "@/lib/assemblies";
import { computeFoundingSetup } from "@/lib/founding-setup";
import Link from "next/link";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { Banner } from "@/components/ui/kit";
import { ReadOnlyNote } from "./ui";
import { TABS, type TabKey } from "./tabs";
import SettingsSearch from "./SettingsSearch";
import { buildSettingsIndex } from "./search-index";
import FoundersAssemblyPrompt from "./FoundersAssemblyPrompt";
import GeneralTab from "./tabs/GeneralTab";
import PermissionsTab from "./tabs/PermissionsTab";
import { listBranchPermissionLinks } from "@/lib/branch-permission-modules";
import OperationsTab from "./tabs/OperationsTab";
import { unwiredKitchenSignals } from "./KitchenQuestionsPanel";
import { isModuleEnabled } from "@/lib/modules";
import RecruitmentTab from "./tabs/RecruitmentTab";
import ProfilePrivacyTab from "./tabs/ProfilePrivacyTab";
import FormsTab from "./tabs/FormsTab";
import HistoryTab from "./tabs/HistoryTab";
import { countSettingsChangesByEntity, listSettingsChanges } from "@/lib/settings/history";
import AgentsTab from "./tabs/AgentsTab";
import VoiceTab, { type VoiceTabData } from "./tabs/VoiceTab";
import { describeSitePublishers, getSiteDocument, SITE_DOCUMENT } from "@/lib/public-site";
import { describePublishers, getDocument, listVersions } from "@/lib/content-documents";
import { getSitePrefix } from "@/lib/public-site/prefix";
import { getPagesWording, PAGES_DOCUMENT, type PagesWording } from "@/lib/voice/pages";
import { describeInfoLink } from "@/lib/public-site/info-page";
import { getLiveVoice, getVoiceDocument, VOICE_DOCUMENT } from "@/lib/voice";
import { listEmailWordings } from "@/lib/voice/emails";
import { getSiteLiveState } from "@/lib/public-site/live";
import { getViewerClock } from "@/lib/view-clock";
import { listCommunityAgentTokens } from "@/lib/agents/tokens";

export const dynamic = "force-dynamic";

// The tabs are now seven files under ./tabs rather than seven blocks in a
// 2000-line page. The split isn't cosmetic: each tab's body moved with
// its own actions and its own helpers, which is what let the community-
// settings tabs be rebuilt around one-card-one-save (see ./ui.tsx)
// without touching the CRUD tabs' behaviour, and what will let the next
// tab to grow past a screen be edited without reading the other six.
// What stays here is the part that genuinely is one thing:
// the access check, the data every tab might need, and which tab is
// active. The tab list itself is in ./tabs.ts, shared with the settings search.

// There are no Admin-only tabs. The Members tab used to be one — it was
// the bulk roster import, and a settings screen nobody opens twice should
// not have had a one-off action on it. That moved to the member directory
// and has since been replaced by inviting existing members
// (/members/invite), which is Admin-gated by a redirect and by
// requireAdmins in its actions.
// So every tab here is configuration a member has a stake in reading, and
// `authorized` below only decides what they can *write*.

function TabBar({ active, tabs }: { active: TabKey; tabs: readonly { key: TabKey; label: string }[] }) {
  return <Tabs tabs={tabs} active={active} hrefFor={(key) => `/settings?tab=${key}`} />;
}

function questionRuleTargets(questions: { id: string; label: string; archivedAt: Date | null }[]) {
  return questions.filter((q) => !q.archivedAt).map((q) => ({ id: q.id, label: q.label }));
}

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{
    tab?: string;
    entity?: string;
    error?: string;
    notice?: string;
  }>;
}) {
  const ctx = await getViewingContext();
  if (!ctx.real || !ctx.viewing) {
    redirect(await loginUrl());
  }
  const viewing = ctx.viewing;

  const { error, tab, entity, notice } = await searchParams;

  let authorized = false;
  try {
    await requireAdmins(viewing);
    authorized = true;
  } catch {
    authorized = false;
  }

  const visibleTabKeys = new Set(TABS.map((t) => t.key));
  const requested = (tab ?? "general") as TabKey;
  const activeTab: TabKey = visibleTabKeys.has(requested) ? requested : "general";

  const [
    communityRow,
    branches,
    tiers,
    cycleTypes,
    cycles,
    profileQuestions,
    traitAxes,
    rules,
    forms,
    consentPurposes,
    pendingBranches,
    communityTasks,
    currentPhaseNames,
  ] = await Promise.all([
    getCommunity(viewing),
    listBranches(viewing),
    listTiers(viewing),
    listCycleTypes(viewing),
    listCycles(viewing),
    listProfileQuestions(viewing, { includeArchived: true }),
    listTraitAxes(viewing, { includeArchived: true }),
    listSensitiveFieldAccessRules(viewing),
    listForms(viewing, { includeArchived: true }),
    listConsentPurposes(viewing),
    authorized ? listPendingBranches(viewing) : Promise.resolve([]),
    listTasks(viewing),
    // The phase names of the event this member is currently looking at, so
    // the Profile & Privacy tab can put a phase-scoped question under "for
    // other events" when the event on screen has no phase of that name.
    // Off-URL on purpose: /settings has no cycle segment, so this reads the
    // same persisted "what am I looking at" that the Contribution average
    // and Messages' arrival window read. Coerced to a Set below so the JSX
    // doesn't have to null-guard a possibly-ambiguous resolution.
    resolveViewScopeCycleForMember(viewing).then(async (r) => {
      if (r.kind !== "resolved") return [] as string[];
      const rows = await db.select({ name: phase.name }).from(phase).where(eq(phase.cycleId, r.cycle.id));
      return rows.map((p) => p.name.toLowerCase());
    }),
  ]);
  const currentPhases = new Set(currentPhaseNames);

  const confirmedBranches = branches.filter((b) => b.status === "confirmed");
  const branchNameById = new Map(branches.map((b) => [b.id, b.name]));

  // Question-keyed access rules and consent gates need a label, and need
  // to only offer questions they're allowed to name. ruleCountByQuestion
  // is what disables the "sensitive" checkbox on a question with no rule
  // yet — the write side refuses that combination, so a checkbox that
  // quietly accepts it would be a lie about what the settings do.
  const sensitiveQuestionOptions = questionRuleTargets(profileQuestions);
  const questionLabelById = new Map(profileQuestions.map((q) => [q.id, q.label]));
  const ruleCountByQuestion = new Map<string, number>();
  for (const r of rules) {
    if (r.questionId) {
      ruleCountByQuestion.set(r.questionId, (ruleCountByQuestion.get(r.questionId) ?? 0) + 1);
    }
  }

  // The Forms tab's "maps to profile question" dropdown
  // (src/lib/forms.ts's mapsToProfileQuestionId) only ever accepts a
  // once_ever, non-archived, non-sensitive question — see
  // requireValidMappedProfileQuestions — so an archived, sensitive or
  // per_cycle/phase one isn't offered as an option to begin with, rather
  // than being rejected only after submitting.
  const onceEverProfileQuestionOptions = profileQuestions
    .filter((q) => q.scope === "once_ever" && !q.archivedAt && !q.sensitive)
    // The shape travels with the option: linking a form field copies it, so
    // the builder can show what the question will look like at once.
    .map((q) => ({
      id: q.id,
      label: q.label,
      helpText: q.helpText ?? "",
      shape: toFieldShape({
        responseType: q.responseType,
        options: q.options,
        multiline: q.multiline,
        validation: q.validation as TextValidation,
        allowOther: q.allowOther,
        min: q.min,
        max: q.max,
        step: q.step,
      }),
    }));

  // The permissions tab's derived maps. Only built when that tab is the
  // one being read — four queries that no other tab needs, on a page
  // whose whole cost problem used to be doing everything for every tab.
  let permissionsData: {
    grantsFor: (moduleKey: PermissionModuleKey) => {
      taskId: string;
      title: string;
      branchName: string;
      cycleId: string | null;
      cycleName: string | null;
    }[];
    openModuleKeys: Set<PermissionModuleKey>;
    holdersByTaskId: Map<string, { memberId: string; name: string }[]>;
    sensitiveFieldsByModule: Map<PermissionModuleKey, string[]>;
    communityTasksForPicker: { id: string; title: string; branchName: string }[];
    conflictReportsAtStake: number;
    branchLinks: { branchId: string; branchName: string; moduleKeys: PermissionModuleKey[] }[];
  } | null = null;
  if (activeTab === "permissions") {
    const allGrants = await listGrantsWithTaskInfo(communityRow.id);
    const cycleNameById = new Map(cycles.map((c) => [c.id, c.name]));
    type GrantRow = {
      taskId: string;
      title: string;
      branchName: string;
      cycleId: string | null;
      cycleName: string | null;
    };
    const grantsByModule = new Map<PermissionModuleKey, GrantRow[]>();
    for (const g of allGrants) {
      const list = grantsByModule.get(g.moduleKey) ?? [];
      list.push({
        taskId: g.taskId,
        title: g.title,
        branchName: branchNameById.get(g.branchId) ?? "—",
        cycleId: g.cycleId,
        cycleName: g.cycleId ? (cycleNameById.get(g.cycleId) ?? null) : null,
      });
      grantsByModule.set(g.moduleKey, list);
    }
    const openModuleKeys = await listOpenModuleKeys(communityRow.id);
    const holdersByTaskId = await listHoldersByTaskId(allGrants.map((g) => g.taskId));

    // Which sensitive values are unlocked by a *grant* to each module.
    // Opening a module does not unlock them (D9 — deliberately deferred),
    // so this is shown as information about an existing, separate setting
    // rather than as a warning about the checkbox: the coupling is real
    // and invisible, and the person deciding should be able to see it
    // exists.
    //
    // The two target kinds are named rather than summarised. "a profile
    // question" was accurate once and stopped being useful the moment a
    // community had more than one — the reader of this panel is deciding
    // whether opening a module exposes anything, and "does it expose a
    // question?" is not an answer they can act on.
    // Which answers each permission grant unlocks. Every rule is
    // question-keyed now: the four fixed Sensitive-data columns went with
    // the `sensitive_data` module (migration 0080) and `question_id` is
    // NOT NULL, so "which of two things does this rule name" is
    // unrepresentable rather than something the form has to get right.
    // A rule naming a question that has since been deleted still has to
    // render as *something*, so it says so.
    const sensitiveFieldsByModule = new Map<PermissionModuleKey, string[]>();
    for (const rule of rules) {
      if (!rule.unlockedByGrantModuleKey) continue;
      const label = questionLabelById.get(rule.questionId);
      const existing = sensitiveFieldsByModule.get(rule.unlockedByGrantModuleKey) ?? [];
      existing.push(label ? `the “${label}” answer` : "a question that no longer exists");
      sensitiveFieldsByModule.set(rule.unlockedByGrantModuleKey, existing);
    }

    const linkRows = await listBranchPermissionLinks(communityRow.id);
    const branchLinks = confirmedBranches.map((b) => ({
      branchId: b.id,
      branchName: b.name,
      moduleKeys: linkRows.filter((l) => l.branchId === b.id).map((l) => l.moduleKey),
    }));

    permissionsData = {
      branchLinks,
      conflictReportsAtStake: openModuleKeys.has("conflict_team")
        ? 0
        : await countConflictReportsVisibleToWholeTeam(communityRow.id),
      grantsFor: (moduleKey) => grantsByModule.get(moduleKey) ?? [],
      openModuleKeys,
      holdersByTaskId,
      sensitiveFieldsByModule,
      communityTasksForPicker: communityTasks.map((t) => ({
        id: t.id,
        title: t.title,
        branchName: branchNameById.get(t.branchId) ?? "—",
      })),
    };
  }

  // The change log's two queries, only on the tab that shows it — same
  // reasoning as the permissions tab's four. The filter comes off the URL
  // and is validated against the enum by the lib's own type, so a
  // hand-edited ?entity= is a no-op filter rather than a query error.
  const historyData =
    activeTab === "history"
      ? await (async () => {
          // Checked against the enum rather than cast to it. A cast would
          // typecheck fine and then hand Postgres a value the column does
          // not contain, which is a 500 on a URL anyone can type.
          const filter = entity && (settingsChangeEntityEnum.enumValues as readonly string[]).includes(entity)
            ? (entity as (typeof settingsChangeEntityEnum.enumValues)[number])
            : undefined;
          const rows = await listSettingsChanges(viewing, { entity: filter });
          const counts = await countSettingsChangesByEntity(viewing);
          return { rows, counts, activeEntity: filter ?? null };
        })()
      : null;

  // Settings → Voice, only on its own tab. Both documents are read through
  // the content-document mechanism, which says what this member may do with
  // each; the page doesn't decide that.
  const voiceData: VoiceTabData | null =
    activeTab === "voice"
      ? await (async () => {
          const [lookView, lookVersions, lookPublishers, live, clock, wordingView, wordingVersions, wordingPublishers, wordingInEffect, emailRows] =
            await Promise.all([
              getVoiceDocument(viewing),
              listVersions(viewing, VOICE_DOCUMENT),
              describePublishers(viewing.communityId, VOICE_DOCUMENT),
              getLiveVoice(viewing.communityId),
              getViewerClock(),
              getDocument(viewing, PAGES_DOCUMENT),
              listVersions(viewing, PAGES_DOCUMENT),
              describePublishers(viewing.communityId, PAGES_DOCUMENT),
              getPagesWording(viewing.communityId),
              listEmailWordings(viewing),
            ]);
          const wording = {
            view: wordingView as typeof wordingView & { draft: PagesWording },
            inEffect: wordingInEffect,
            versionCount: wordingVersions.length,
            publishers: wordingPublishers,
          };
          const emails = { rows: emailRows, publishers: wordingPublishers, mayPublish: wordingView.mayPublish };
          const look = {
            view: lookView,
            inEffect: live,
            versionCount: lookVersions.length,
            publishers: lookPublishers,
            communityName: communityRow.name,
            infoPage: await describeInfoLink(viewing, live.interviewInfoLink),
          };
          if (!isModuleEnabled(communityRow, "public_site")) return { look, wording, emails, site: { moduleOn: false as const }, clock };
          const [view, versions, publishers, liveState, prefix] = await Promise.all([
            getSiteDocument(viewing),
            listVersions(viewing, SITE_DOCUMENT),
            describeSitePublishers(viewing.communityId),
            getSiteLiveState(viewing.communityId),
            getSitePrefix(viewing.communityId),
          ]);
          return {
            look,
            wording,
            emails,
            site: { moduleOn: true as const, view, versionCount: versions.length, publishers, live: liveState, prefix },
            clock,
          };
        })()
      : null;

  // "Review community setup": the founding walkthrough (/setup), whose steps
  // are computed, so it offers only what is missing. For an Admin.
  const foundingSetup = authorized ? await computeFoundingSetup(viewing) : null;

  // The Admin's list of connected agents, only on the tab that shows it and
  // only to an Admin: it says whose agents exist, which settings are readable
  // by every member do not.
  const agentTokens = activeTab === "agents" && authorized ? await listCommunityAgentTokens(viewing) : [];

  const ruleTaskIds = [...new Set(rules.map((r) => r.unlockedByTaskId).filter((v): v is string => Boolean(v)))];
  const ruleTaskRows = ruleTaskIds.length
    ? await db.select({ id: task.id, title: task.title }).from(task).where(inArray(task.id, ruleTaskIds))
    : [];
  const ruleTaskNameById = new Map(ruleTaskRows.map((t) => [t.id, t.title]));
  const tierNameById = new Map(tiers.map((t) => [t.id, t.name]));

  return (
    <Page width="content">
      <PageHeader title="Community settings" />
      <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
        {authorized
          ? "Everything here is the community's own configuration, and every change is written to the change log. Founding settings are the kind of thing a community might want to decide together — there is an Assembly for that."
          : activeTab === "voice"
            ? "You can read all of this. Changing it is for Admins, except the public site and the wording of the emails and joining pages under Voice, which any member can draft."
            : communityRow.adminsEverClaimed
            ? "You can read all of this. Changing it is for Admins."
            : "You can read all of this. Changing it is for Admins, who haven't been claimed yet."}
      </p>

      {error && (
        <div className="mt-4">
          <Banner tone="danger">{error}</Banner>
        </div>
      )}

      {foundingSetup && (
        <p className="mt-3 text-[length:var(--text-body)] text-[var(--text)]">
          <Link href="/setup" className="font-medium text-[var(--accent-1)] underline">
            Review community setup
          </Link>
          <span className="text-[var(--text-muted)]">
            {foundingSetup.next
              ? ` · ${foundingSetup.totalCount - foundingSetup.doneCount} of ${foundingSetup.totalCount} steps still to do`
              : " · every step is in place"}
          </span>
        </p>
      )}

      {!tab && (await getFoundersAssemblyPromptState(viewing.communityId)) === "show" && (
        <FoundersAssemblyPrompt />
      )}

      <div className="mt-6">
        <SettingsSearch entries={buildSettingsIndex({ kitchenEnabled: isModuleEnabled(communityRow, "kitchen") })} />
      </div>

      <div className="mt-4">
        <TabBar active={activeTab} tabs={TABS} />
      </div>

      {!authorized && activeTab !== "voice" && (
        <div className="mt-5">
          <ReadOnlyNote authorized={authorized} />
        </div>
      )}

      {/* Read-only is still one `<fieldset disabled>` around the whole tab
          body, and still deliberately. HTML disables every descendant form
          control, which covers the inputs, every per-card Save button and
          every delete/archive button in one attribute — in all seven tab
          files, none of which has to remember to thread a prop down. It is
          also the only mechanism that reaches the `type="button"`-driven
          widgets (FormBuilder, FieldShapeEditor, StarterQuestionPicker),
          which are not form controls at all; a prop would be the only thing
          that could, and seven hand-written tab files is a lot of surface for
          one attribute to be missing from.

          What changed is the other half. The old wrapper carried
          `disabled:opacity-60`, which dimmed 60% of every explanation on
          the page along with the controls — and on this screen the
          explanation is the most valuable thing there is, since it is what
          tells a member reading settings they have a stake in reading what
          each one actually does. Dropping the class leaves the prose at
          full strength and fades only the controls, which the primitives
          in ./ui.tsx each handle on their own.

          The `requireAdmins` call in every action below stays the actual
          gate either way. */}
      {/* Voice is the one tab a member who isn't an admin can change: anyone
          drafts the public site, and publishing has its own permission. So it
          sits outside the admins-only fieldset below. */}
      {activeTab === "voice" && voiceData && (
        <div className="mt-6 min-w-0">
          <VoiceTab data={voiceData} notice={notice} />
        </div>
      )}

      <fieldset disabled={!authorized} className="mt-6 min-w-0">
        {activeTab === "general" && (
          <GeneralTab community={communityRow} tiers={tiers} viewer={viewing} confirmedBranches={confirmedBranches} pendingBranches={pendingBranches} />
        )}

        {activeTab === "permissions" && permissionsData && (
          <PermissionsTab {...permissionsData} tiers={tiers} cycleTypes={cycleTypes} />
        )}

        {activeTab === "operations" && (
          <OperationsTab
            community={communityRow}
            forms={forms}
            unwiredKitchenSignals={isModuleEnabled(communityRow, "kitchen") ? unwiredKitchenSignals(profileQuestions) : []}
          />
        )}

        {activeTab === "recruitment" && (
          <RecruitmentTab
            community={communityRow}
            forms={forms}
            tiers={tiers}
            authorized={authorized}
          />
        )}

        {activeTab === "profile-privacy" && (
          <ProfilePrivacyTab
            profileQuestions={profileQuestions}
            traitAxes={traitAxes}
            rules={rules}
            consentPurposes={consentPurposes}
            tiers={tiers}
            communityTasks={communityTasks.map((t) => ({ id: t.id, title: t.title }))}
            currentPhases={currentPhases}
            kitchenEnabled={isModuleEnabled(communityRow, "kitchen")}
            sensitiveQuestionOptions={sensitiveQuestionOptions}
            questionLabelById={questionLabelById}
            ruleTaskNameById={ruleTaskNameById}
            tierNameById={tierNameById}
          />
        )}

        {activeTab === "forms" && (
          <FormsTab forms={forms} profileQuestions={onceEverProfileQuestionOptions} />
        )}

        {activeTab === "agents" && <AgentsTab community={communityRow} tokens={agentTokens} authorized={authorized} />}

        {activeTab === "history" && historyData && (
          <HistoryTab rows={historyData.rows} counts={historyData.counts} activeEntity={historyData.activeEntity} />
        )}
      </fieldset>
    </Page>
  );
}
