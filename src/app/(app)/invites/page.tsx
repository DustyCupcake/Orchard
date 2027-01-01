import Link from "next/link";
import { redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { and, eq, isNull, ne } from "drizzle-orm";
import { db } from "@/db";
import { cycle, member } from "@/db/schema";
import { getViewingContext } from "@/lib/view-as";
import { getCommunity } from "@/lib/settings";
import { isModuleEnabled } from "@/lib/modules";
import {
  communityInviteStatus,
  declarationFromInvite,
  isRecruitmentTaskHolder,
  listInquiries,
  listLanes,
  listMyCommunityInvites,
  listMyInviteesInFlight,
} from "@/lib/recruitment";
import { laneHandles } from "@/lib/recruitment/lane-rules";
import { resolveAppUrlFromHeaders } from "@/lib/app-url";
import { BUTTON_PRIMARY, BUTTON_SECONDARY, CARD, Tag, type Tone, STATUS_TONE } from "@/components/ui/kit";
import PageHeader from "@/components/ui/PageHeader";
import CopyLinkButton from "@/components/CopyLinkButton";
import AskMembersToSupport from "@/components/recruitment/AskMembersToSupport";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import EmptyState from "@/components/ui/EmptyState";
import FlashBanner from "@/components/ui/FlashBanner";
import Section from "@/components/ui/Section";
import { loadInviteContexts } from "./contexts";
import {
  claimInquiryAction,
  askMembersToSupportAction,
  resolveInquiryAction,
  revokeCommunityInviteAction,
} from "./actions";
import { getViewerClock } from "@/lib/view-clock";
import Page from "@/components/ui/Page";
import { membersOf } from "@/lib/members/current";

export const dynamic = "force-dynamic";

const STATUS_LABEL: Record<string, string> = {
  valid: "active",
  redeemed: "redeemed",
  revoked: "revoked",
  expired: "expired",
};

const INVITE_TONE: Record<string, Tone> = {
  valid: STATUS_TONE.active,
  redeemed: STATUS_TONE.settled,
  revoked: STATUS_TONE.closed,
  expired: STATUS_TONE.closed,
};

// See docs/spec.md's Recruitment "Invite links" and "A public inquiry
// inbox, not a CRM," and docs/plans/development-plan.md's Phase 32 — the two
// low-structure public entry points, plus the authenticated surfaces that
// manage them.
//
export default async function InvitesPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string;
    notice?: string;
    invite?: string;
  }>;
}) {
  const clock = await getViewerClock();
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) {
    redirect(await loginUrl());
  }

  const { error, notice, invite: createdId } = await searchParams;

  const communityRow = await getCommunity(viewing);
  const moduleOn = isModuleEnabled(communityRow, "recruitment");

  const [myInvites, isHolder, appUrl, cycles] = await Promise.all([
    moduleOn ? listMyCommunityInvites(viewing) : Promise.resolve([]),
    moduleOn ? isRecruitmentTaskHolder(viewing) : Promise.resolve(false),
    resolveAppUrlFromHeaders(),
    // The cycle picker — open cycles only: closed ones admit no one.
    moduleOn
      ? db
          .select({ id: cycle.id, name: cycle.name })
          .from(cycle)
          .where(and(eq(cycle.communityId, viewing.communityId), isNull(cycle.closedAt)))
          .orderBy(cycle.name)
      : Promise.resolve([]),
  ]);
  // The people this member invited who are still on their way in, and everyone
  // they could ask to vouch — the latter only when there is somebody to ask about.
  const invitees = moduleOn ? await listMyInviteesInFlight(viewing) : [];
  const askable =
    invitees.length > 0
      ? await db
          .select({ id: member.id, name: member.name })
          .from(member)
          .where(and(membersOf(viewing.communityId), ne(member.id, viewing.id)))
          .orderBy(member.name)
      : [];
  const inquiries = moduleOn && isHolder ? await listInquiries(viewing) : [];
  const cycleNames = new Map(cycles.map((c) => [c.id, c.name]));

  const inviteContexts = moduleOn ? await loadInviteContexts(viewing.communityId, cycles) : [];
  const laneNames = new Map((moduleOn ? await listLanes(viewing.communityId, { includeArchived: true }) : []).map((l) => [l.id, l.name]));

  const justCreated = notice === "created" ? myInvites.find((i) => i.id === createdId) : undefined;

  return (
    <Page
      width="content"
      header={
        <PageHeader
          title="Invites"
          actions={
            moduleOn && (
              <Link href="/invites/new" className={BUTTON_PRIMARY}>
                New invite link
              </Link>
            )
          }
        />
      }
    >
      <FlashBanner error={error} notice={notice}>
        {justCreated && (
          <span className="flex flex-wrap items-center gap-2">
            Invite created. Send them this link:
            <span className="break-all font-medium">
              {appUrl}/invite/{justCreated.token}
            </span>
            <CopyLinkButton path={`/invite/${justCreated.token}`} />
          </span>
        )}
      </FlashBanner>

      {!moduleOn && (
        <EmptyState>
          Recruitment isn&rsquo;t turned on for this community yet. An Admins holder can turn it on under Modules in
          Settings.
        </EmptyState>
      )}

      {moduleOn && (
        <>
          {invitees.length > 0 && (
            <Section
              title="People you invited, on their way in"
              description="Members who know them can vouch for them. It's optional and never a wait: if nobody does, they carry on with the process they're already in."
            >
              <div className="flex flex-col gap-3">
                {invitees.map((p) => (
                  <div key={p.id} className={CARD}>
                    <strong className="text-[var(--text)]">{p.name}</strong>
                    <p className="mt-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                      {p.supports.length === 0 ? "Nobody has vouched yet." : `Vouched for by ${p.supports.map((s) => s.name).join(", ")}.`}
                      {p.needed ? ` ${p.needed} would admit them without the rest.` : ""}
                    </p>
                    <div className="mt-2">
                      <AskMembersToSupport arrivalId={p.id} link={p.link} members={askable} action={askMembersToSupportAction} />
                    </div>
                  </div>
                ))}
              </div>
            </Section>
          )}

          <Section title="Your invite links">
            {myInvites.length === 0 && <EmptyState>The invite links you create will be listed here.</EmptyState>}
            <div className="flex flex-col gap-3">
              {myInvites.map((invite) => {
                const status = communityInviteStatus(invite);
                const laneRule = inviteContexts
                  .find((c) => c.id === (invite.cycleId ?? ""))
                  ?.lanes.find((l) => laneHandles(l, declarationFromInvite(invite)));
                return (
                  <div key={invite.id} className={CARD}>
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="text-[var(--text)]">{invite.label || "(unlabeled)"}</strong>
                      <Tag tone={INVITE_TONE[status] ?? "neutral"}>{STATUS_LABEL[status]}</Tag>
                      {invite.checkState === "open" && <Tag tone="warning">community check open</Tag>}
                      {invite.checkState === "declined" && <Tag tone="danger">not admitted after the community check</Tag>}
                    </div>
                    {status === "valid" && (
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[length:var(--text-body)] text-[var(--text)]">
                        <span className="break-all">
                          {appUrl}/invite/{invite.token}
                        </span>
                        <CopyLinkButton path={`/invite/${invite.token}`} />
                      </div>
                    )}
                    <p className="mt-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                      {invite.cycleId && cycleNames.has(invite.cycleId) && (
                        <span className="font-medium text-[var(--text)]">{cycleNames.get(invite.cycleId)} · </span>
                      )}
                      {laneRule ? (laneNames.get(laneRule.id ?? "") ?? laneRule.name) : "no open lane takes this — held"} · created {clock.date(invite.createdAt)}
                      {invite.expiresAt && ` · expires ${clock.date(invite.expiresAt)}`}
                    </p>
                    {status === "valid" && (
                      <div className="mt-3">
                        <ConfirmDialog
                          trigger="Revoke"
                          triggerClassName={BUTTON_SECONDARY}
                          title={`Revoke ${invite.label || "this invite"}?`}
                          confirmLabel="Revoke invite"
                          action={revokeCommunityInviteAction}
                          fields={{ inviteId: invite.id }}
                        >
                          The link stops working for whoever has it. This can&rsquo;t be undone, but you can create another.
                        </ConfirmDialog>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </Section>

          {isHolder && (
            <Section title="Inquiry inbox" description="Claim one so two people don't reach out to the same person.">
              {inquiries.length === 0 && <EmptyState>Nothing pending.</EmptyState>}
              <div className="flex flex-col gap-3">
                {inquiries.map((inq) => (
                  <div key={inq.id} className={CARD}>
                    <p className="text-[length:var(--text-body)] text-[var(--text)]">{inq.message}</p>
                    <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
                      Contact: {inq.contactInfo} · submitted {clock.dateTime(inq.submittedAt)}
                    </p>
                    <p className="mt-1">
                      <Tag tone={inq.resolvedAt ? "success" : inq.claimedBy ? "accent" : "warning"}>
                        {inq.resolvedAt
                          ? "Resolved"
                          : inq.claimedBy
                            ? `Claimed ${clock.dateTime(inq.claimedAt!)}`
                            : "Unclaimed"}
                      </Tag>
                    </p>
                    {!inq.resolvedAt && (
                      <div className="mt-2 flex gap-2">
                        {!inq.claimedBy && (
                          <form action={claimInquiryAction}>
                            <input type="hidden" name="inquiryId" value={inq.id} />
                            <button type="submit" className={BUTTON_SECONDARY}>
                              Claim
                            </button>
                          </form>
                        )}
                        <form action={resolveInquiryAction}>
                          <input type="hidden" name="inquiryId" value={inq.id} />
                          <button type="submit" className={BUTTON_SECONDARY}>
                            Mark resolved
                          </button>
                        </form>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </Section>
          )}
        </>
      )}
    </Page>
  );
}
