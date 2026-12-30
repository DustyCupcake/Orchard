import Link from "next/link";
import { redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { getViewingContext } from "@/lib/view-as";
import { getViewerClock } from "@/lib/view-clock";
import { isAdmin } from "@/lib/settings/admins";
import { isMailConfigured } from "@/lib/mailer";
import { getOrCreateCommunity } from "@/lib/community";
import { publicAppUrl } from "@/lib/public-url";
import {
  DEFAULT_MEMBER_INVITE_BODY,
  DEFAULT_MEMBER_INVITE_EXPIRY_DAYS,
  DEFAULT_MEMBER_INVITE_SUBJECT,
  MAX_MEMBER_INVITES_PER_SEND,
  MEMBER_INVITE_EXPIRY_DAYS,
  listMemberInvites,
  memberInviteUrl,
  type MemberInviteStatus,
} from "@/lib/member-invites";
import { Banner, BUTTON_SECONDARY, Tag, type Tone, STATUS_TONE } from "@/components/ui/kit";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import FlashBanner from "@/components/ui/FlashBanner";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import Section from "@/components/ui/Section";
import { SubmitButton } from "@/components/ui/SubmitButton";
import InviteFlow from "./InviteFlow";
import { getLiveVoice } from "@/lib/voice";
import { emailLook } from "@/lib/voice/theme";
import { resendInviteAction, revokeInviteAction } from "./actions";

export const dynamic = "force-dynamic";

// docs/plans/archive/existing-member-invites-plan.md §5. Where an administrator invites
// people the community already knows: each gets an email with their own link, and
// their account is made when they use it, never before. It replaces the roster
// import, which made every account at once and told nobody.
export default async function InviteExistingMembersPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const { real, viewing, viewAs } = await getViewingContext();
  if (!real || !viewing) {
    redirect(await loginUrl());
  }

  // Admin-only, and a redirect rather than a 403, for the reason the import's page
  // gave: the entry sits in a menu on the directory, so a member who guesses the
  // address should land back there. A session rendering as someone else never sees
  // it. This only decides whether to draw the page; every action is the gate.
  const allowed = viewAs ? false : await isAdmin(viewing);
  if (!allowed) {
    redirect("/members");
  }

  const { error, notice } = await searchParams;
  const clock = await getViewerClock();
  const [invites, community, voice] = await Promise.all([
    listMemberInvites(viewing),
    getOrCreateCommunity(),
    getLiveVoice(viewing.communityId),
  ]);
  const communityName = community.name;

  const count = (s: MemberInviteStatus) => invites.filter((i) => i.status === s).length;
  const rank: Record<MemberInviteStatus, number> = { pending: 0, expired: 1, redeemed: 2, revoked: 3 };
  // Waiting ones first, since those are the ones with something left to do. The sort
  // is stable and the list arrives newest first, so each group stays newest first.
  const ordered = [...invites].sort((a, b) => rank[a.status] - rank[b.status]);

  return (
    <Page width="content">
      <PageHeader
        title="Invite existing members"
        back={{ href: "/members", label: "Members" }}
        description="For people the community already knows. Each one gets an email with a link of their own, and their account is made when they use it — nothing is created before then."
      />

      <FlashBanner error={error} notice={notice} />

      {!isMailConfigured() && (
        <Banner tone="warning">
          Email isn&rsquo;t set up on this installation, so invitations can be recorded but not mailed. They will show
          below as not sent, and Resend will send them once mail works.
        </Banner>
      )}

      <Section title="Invite people">
        <InviteFlow
          subjectDefault={DEFAULT_MEMBER_INVITE_SUBJECT}
          bodyDefault={DEFAULT_MEMBER_INVITE_BODY}
          sampleValues={{ name: "Dana", writer: viewing.name, community: communityName, link: memberInviteUrl("their-own-link") }}
          baseUrl={publicAppUrl()}
          terms={voice.words}
          envelope={{
            sender: voice.sender,
            communityName: voice.communityName || communityName,
            signature: voice.signature,
            contactLine: voice.contactLine,
            look: emailLook(voice, publicAppUrl()),
          }}
          expiryChoices={MEMBER_INVITE_EXPIRY_DAYS.map((days) => ({ days, label: `${days} days` }))}
          expiryDefault={DEFAULT_MEMBER_INVITE_EXPIRY_DAYS}
          maxPerSend={MAX_MEMBER_INVITES_PER_SEND}
        />
      </Section>

      <Section
        title="Invitations"
        description={
          invites.length === 0
            ? undefined
            : `${count("pending")} waiting · ${count("redeemed")} joined · ${count("expired")} expired · ${count("revoked")} revoked`
        }
      >
        {invites.length === 0 ? (
          <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">Nobody has been invited yet.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-[var(--border)] rounded-[var(--radius-md)] border border-[var(--border)]">
            {ordered.map((i) => {
              const open = i.status === "pending" || i.status === "expired";
              return (
                <li key={i.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-3 py-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[length:var(--text-body)] font-medium text-[var(--text)]">
                        {i.name ?? i.email}
                      </span>
                      <Tag tone={INVITE_TONE[i.status]}>{STATUS_LABEL[i.status]}</Tag>
                    </div>
                    {i.name && (
                      <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">{i.email}</p>
                    )}
                    <p className="mt-0.5 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                      {i.status === "redeemed" && i.redeemedAt ? (
                        <>
                          Joined {clock.dateTime(i.redeemedAt)}
                          {i.redeemedByMemberId && i.joinedName && (
                            <>
                              {" "}
                              as{" "}
                              <Link href={`/members/${i.redeemedByMemberId}`} className="text-[var(--accent-1)] hover:underline">
                                {i.joinedName}
                              </Link>
                            </>
                          )}
                        </>
                      ) : i.status === "revoked" && i.revokedAt ? (
                        <>Revoked {clock.dateTime(i.revokedAt)}</>
                      ) : (
                        <>
                          {i.lastSentAt ? `Last sent ${clock.dateTime(i.lastSentAt)}` : "Not sent yet"}
                          {i.status === "expired" ? `; expired ${clock.dateTime(i.expiresAt)}` : `; link works until ${clock.dateTime(i.expiresAt)}`}
                        </>
                      )}
                      {i.createdByName && <> · invited by {i.createdByName}</>}
                    </p>
                    {open && i.lastSendError && (
                      <p className="mt-0.5 text-[length:var(--text-meta)] text-[var(--danger)]">
                        The last attempt didn&rsquo;t go: {i.lastSendError}
                      </p>
                    )}
                  </div>
                  {open && (
                    <div className="flex shrink-0 items-center gap-2">
                      <form action={resendInviteAction}>
                        <input type="hidden" name="inviteId" value={i.id} />
                        <SubmitButton className={BUTTON_SECONDARY} pendingLabel="Sending…">
                          {i.lastSentAt && !i.lastSendError ? "Resend" : "Send"}
                        </SubmitButton>
                      </form>
                      <ConfirmDialog
                        trigger="Revoke"
                        triggerClassName={BUTTON_SECONDARY}
                        title={`Revoke the invitation to ${i.name ?? i.email}?`}
                        confirmLabel="Revoke invitation"
                        action={revokeInviteAction}
                        fields={{ inviteId: i.id }}
                      >
                        Their link will stop working at once. You can invite them again later, which sends a new
                        one.
                      </ConfirmDialog>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {invites.some((i) => i.status === "pending" || i.status === "expired") && (
          <p className="mt-3 text-[length:var(--text-meta)] text-[var(--text-muted)]">
            Resend mails the standard message with a new link and a fresh {DEFAULT_MEMBER_INVITE_EXPIRY_DAYS} days; the old
            link stops working. To say something different, invite the address again above.
          </p>
        )}
      </Section>
    </Page>
  );
}

const STATUS_LABEL: Record<MemberInviteStatus, string> = {
  pending: "Waiting",
  redeemed: "Joined",
  expired: "Expired",
  revoked: "Revoked",
};

const INVITE_TONE: Record<MemberInviteStatus, Tone> = {
  pending: STATUS_TONE.active,
  redeemed: STATUS_TONE.settled,
  expired: STATUS_TONE.closed,
  revoked: STATUS_TONE.closed,
};
