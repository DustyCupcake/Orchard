import Link from "next/link";
import type { ReactNode } from "react";
import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { db } from "@/db";
import { tier } from "@/db/schema";
import { getViewingContext } from "@/lib/view-as";
import { listOnceEverAnswers, listOutstandingQuestions } from "@/lib/profile-questions";
import { getCommunity, getCycleTypeCountProgress } from "@/lib/settings";
import { listPendingAudienceConsents } from "@/lib/sensitive-data";
import { listOwnContactMethods, resolvePrimaryEmail } from "@/lib/contact-methods";
import { listMyConsentStatus } from "@/lib/consent";
import { listOwnMemberLanguages } from "@/lib/member-languages";
import { listMemberAxisValues, listTraitAxes } from "@/lib/trait-axes";
import { listOwnTierRequestStates } from "@/lib/tier-requests";
import { listOwnAgentTokens } from "@/lib/agents/tokens";
import Page from "@/components/ui/Page";
import { Avatar } from "@/components/ui/Avatar";
import PageHeader from "@/components/ui/PageHeader";
import Section from "@/components/ui/Section";
import FlashBanner from "@/components/ui/FlashBanner";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { BUTTON_GHOST, BUTTON_SECONDARY, CARD, Tag } from "@/components/ui/kit";
import { leaveTierAction, requestTierAction, withdrawTierRequestAction } from "./actions";
import { CONTACT_VISIBILITY_LABELS, LANGUAGE_LEVEL_LABELS } from "./labels";

export const dynamic = "force-dynamic";

const MUTED = "text-[length:var(--text-body)] text-[var(--text-muted)]";

const DATE_STYLE = { inherit: "the community's date style", exact: "exact dates", period: "period names for dates" } as const;

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

// One row of the hub: what this part of the profile holds now, and a link to
// the screen where it's changed.
function SummaryCard({
  title,
  href,
  linkLabel,
  badge,
  children,
}: {
  title: string;
  href: string;
  linkLabel: string;
  badge?: ReactNode;
  children: ReactNode;
}) {
  return (
    <li className={`flex flex-wrap items-start gap-x-4 gap-y-3 ${CARD}`}>
      <div className="min-w-0 flex-1">
        <h2 className="flex flex-wrap items-center gap-2 text-[length:var(--text-title)] font-semibold text-[var(--text)]">
          {title}
          {badge}
        </h2>
        <div className="mt-1 flex flex-col gap-0.5">{children}</div>
      </div>
      <Link href={href} className={BUTTON_SECONDARY} aria-label={`${linkLabel} ${title.toLowerCase()}`}>
        {linkLabel}
      </Link>
    </li>
  );
}

// The profile hub (docs/ui-guidelines.md §2): what's on your profile now,
// with each part changed on its own screen. Tiers are the exception: asking
// for or leaving one is a single button, so it stays here.
export default async function ProfilePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; notice?: string; verify?: string }>;
}) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());

  const { error, notice, verify } = await searchParams;
  // Confirmation links emailed before the contact screen existed point here.
  if (verify) redirect(`/profile/contact?verify=${encodeURIComponent(verify)}`);

  const isSelf = real.id === viewing.id;
  const [
    communityRow,
    communityTiers,
    tierRequestStates,
    cycleTypeProgress,
    ownContactMethods,
    deliveryAddress,
    ownLanguages,
    traitAxes,
    ownAxisValues,
    onceEverAnswers,
    outstanding,
    myConsentStatus,
    pendingAudienceConsents,
    agentTokens,
  ] = await Promise.all([
    getCommunity(viewing),
    db.select().from(tier).where(eq(tier.communityId, viewing.communityId)),
    listOwnTierRequestStates(viewing),
    getCycleTypeCountProgress(viewing),
    listOwnContactMethods(viewing),
    resolvePrimaryEmail(viewing.id),
    listOwnMemberLanguages(viewing),
    listTraitAxes(viewing),
    listMemberAxisValues(viewing.id),
    listOnceEverAnswers(viewing),
    listOutstandingQuestions(viewing),
    listMyConsentStatus(viewing),
    listPendingAudienceConsents(viewing),
    // A token is a credential in this member's name: never listed in View-as.
    isSelf ? listOwnAgentTokens(viewing) : Promise.resolve([]),
  ]);

  // Only a manual-criterion tier is asked for here; a computed one
  // (cycle_type_count) is owned by syncComputedTiers and shown read-only as
  // progress instead. A manual tier is requested and someone who can vouch
  // for it confirms (src/lib/tier-requests.ts); it is never a checkbox.
  const manualTiers = communityTiers.filter((t) => t.criterionType === "manual");
  const axesSet = traitAxes.filter((a) => ownAxisValues.get(a.id) != null).length;
  const activeConsents = myConsentStatus.filter((s) => s.active).length;
  const activeTokens = agentTokens.filter((t) => t.status === "active").length;
  const pausedTokens = agentTokens.filter((t) => t.status === "paused_notice").length;
  const timeZone = viewing.timeZone ?? `${communityRow.timeZone ?? "UTC"} (the community's)`;

  return (
    <Page width="content" header={
        <PageHeader
          title="Your profile"
          description={
            <span className="flex items-center gap-3">
              <Avatar person={viewing} size={64} />
              {viewing.name}
            </span>
          }
        />
      }>
      <FlashBanner error={error} notice={notice} />

      {outstanding.length > 0 && (
        <div className={`mb-6 flex flex-wrap items-center gap-3 ${CARD}`}>
          <p className="flex-1 text-[length:var(--text-body)] text-[var(--text)]">
            {outstanding.length === 1 ? "You have 1 question still to answer." : `You have ${outstanding.length} questions still to answer.`}
          </p>
          <Link href="/questions" className={BUTTON_SECONDARY}>
            Answer {outstanding.length === 1 ? "it" : "them"}
          </Link>
        </div>
      )}

      <ul className="flex flex-col gap-3">
        <SummaryCard title="Your details" href="/profile/edit" linkLabel="Edit">
          <p className={MUTED}>{viewing.tags.length > 0 ? `Tags: ${viewing.tags.join(", ")}` : "No tags yet"}</p>
          <p className={MUTED}>
            Time zone {timeZone} · {DATE_STYLE[viewing.dateDisplayMode ?? "inherit"]}
          </p>
        </SummaryCard>

        <SummaryCard title="Contact methods" href="/profile/contact" linkLabel="Manage">
          <p className={MUTED}>
            Your email goes to <span className="text-[var(--text)]">{deliveryAddress ?? "no address yet"}</span>
          </p>
          {ownContactMethods.slice(0, 4).map((m) => (
            <p key={m.id} className={MUTED}>
              {m.type}: {m.value} · {CONTACT_VISIBILITY_LABELS[m.visibility]}
            </p>
          ))}
          {ownContactMethods.length > 4 && <p className={MUTED}>and {ownContactMethods.length - 4} more</p>}
        </SummaryCard>

        <SummaryCard title="About you" href="/profile/traits" linkLabel="Edit">
          <p className={MUTED}>
            {ownLanguages.length > 0
              ? `Speaks ${ownLanguages.map((l) => `${l.language} (${LANGUAGE_LEVEL_LABELS[l.level].toLowerCase()})`).join(", ")}`
              : "No languages added"}
          </p>
          <p className={MUTED}>
            {[
              traitAxes.length > 0 ? `${axesSet} of ${traitAxes.length} work preferences set` : null,
              plural(onceEverAnswers.length, "answer", "answers") + " given",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </SummaryCard>

        <SummaryCard
          title="Privacy and consent"
          href="/profile/privacy"
          linkLabel="Review"
          badge={
            pendingAudienceConsents.length > 0 ? (
              <Tag tone="warning">{plural(pendingAudienceConsents.length, "request", "requests")}</Tag>
            ) : undefined
          }
        >
          <p className={MUTED}>
            {myConsentStatus.length > 0 ? `${activeConsents} of ${myConsentStatus.length} consents active` : "Nothing here needs your consent"}
          </p>
          {pendingAudienceConsents.length > 0 && (
            <p className={MUTED}>Your community is asking to share some answers more widely. Nothing changes until you agree.</p>
          )}
        </SummaryCard>

        <SummaryCard title="Notifications" href="/profile/notifications" linkLabel="Change">
          <p className={MUTED}>What you&rsquo;re told about, by email or on your phone or computer.</p>
        </SummaryCard>

        {isSelf && (
          <SummaryCard
            title="Connected agents"
            href="/profile/agents"
            linkLabel="Manage"
            badge={pausedTokens > 0 ? <Tag tone="warning">{pausedTokens} paused</Tag> : undefined}
          >
            <p className={MUTED}>
              {agentTokens.length === 0
                ? "Connect an AI assistant to read or work on tasks as you."
                : plural(activeTokens, "active connection", "active connections")}
            </p>
          </SummaryCard>
        )}
      </ul>

      {manualTiers.length > 0 && (
        <Section
          title="Tiers"
          description="A tier can unlock things, so you ask for one and an Admin — or someone already in it — confirms. Asking gives you nothing until they do. You can leave a tier any time."
        >
          <ul className="flex flex-col gap-2">
            {manualTiers.map((t) => {
              const held = viewing.tierIds.includes(t.id);
              const state = tierRequestStates.get(t.id);
              return (
                <li key={t.id} className={`flex flex-wrap items-center gap-2 ${CARD}`}>
                  <span className="flex-1 text-[length:var(--text-body)] text-[var(--text)]">
                    {t.name}
                    {held && <span className="text-[var(--success)]"> — you&rsquo;re in this tier</span>}
                    {!held && state?.status === "pending" && <span className="text-[var(--text-muted)]"> — waiting for someone to confirm</span>}
                    {!held && state?.status === "declined" && (
                      <span className="text-[var(--text-muted)]"> — your last request wasn&rsquo;t confirmed</span>
                    )}
                  </span>
                  {held ? (
                    <form action={leaveTierAction}>
                      <input type="hidden" name="tierId" value={t.id} />
                      <SubmitButton className={BUTTON_GHOST}>Leave</SubmitButton>
                    </form>
                  ) : state?.status === "pending" ? (
                    <form action={withdrawTierRequestAction}>
                      <input type="hidden" name="requestId" value={state.requestId} />
                      <SubmitButton className={BUTTON_GHOST}>Withdraw request</SubmitButton>
                    </form>
                  ) : (
                    <form action={requestTierAction}>
                      <input type="hidden" name="tierId" value={t.id} />
                      <SubmitButton className={BUTTON_SECONDARY}>{state?.status === "declined" ? "Ask again" : "Ask to join"}</SubmitButton>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      {cycleTypeProgress.length > 0 && (
        <Section
          title="Event-type progress"
          description={
            <>
              Counted from your declared{" "}
              <Link href="/participation" className="text-[var(--accent-1)] hover:underline">
                participation
              </Link>
              .
            </>
          }
        >
          <ul className="flex flex-col gap-0.5">
            {cycleTypeProgress.map((p) => (
              <li key={p.tierId} className={`text-[length:var(--text-body)] ${p.held ? "text-[var(--success)]" : "text-[var(--text-muted)]"}`}>
                {p.tierName} ({p.cycleTypeName}): {p.count}/{p.minCount} {p.held ? "— earned" : ""}
              </li>
            ))}
          </ul>
        </Section>
      )}
    </Page>
  );
}
