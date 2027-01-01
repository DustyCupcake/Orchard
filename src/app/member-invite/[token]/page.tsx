import type { Metadata } from "next";
import Link from "next/link";
import { getMemberInvitePageView } from "@/lib/member-invites";
import { Banner, BUTTON_PRIMARY, BUTTON_SECONDARY, CARD, INPUT, LABEL } from "@/components/ui/kit";
import { PrivacyLine } from "@/components/privacy/PrivacyLine";
import { redeemMemberInviteAction } from "./actions";

export const dynamic = "force-dynamic";

// The link is a credential, so nothing about this page belongs in a search index.
export const metadata: Metadata = { robots: { index: false, follow: false } };

// docs/plans/archive/existing-member-invites-plan.md, slice B. Public, no login: the link
// was mailed to the address it is bound to, so holding it is holding that inbox.
// The page asks for a name and nothing else (D8) — contact visibility and
// languages are what the walkthrough they land in next already asks — and it
// creates nothing until the button is pressed (D2).
export default async function MemberInvitePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { token } = await params;
  const { error } = await searchParams;
  const view = await getMemberInvitePageView(token);

  return (
    <main className="mx-auto max-w-[520px] px-6 py-16">
      {view.kind === "invalid" && (
        <>
          <h1 className="text-[length:var(--text-display)] font-semibold leading-tight text-[var(--text)]">Invitation</h1>
          <div className="mt-4">
            <Banner tone="danger">This invitation link isn&rsquo;t valid.</Banner>
          </div>
        </>
      )}

      {view.kind === "refused" && (
        <>
          <h1 className="text-[length:var(--text-display)] font-semibold leading-tight text-[var(--text)]">Invitation</h1>
          <div className="mt-4">
            <Banner tone="danger">{view.message}</Banner>
          </div>
          {view.canLogIn && (
            <p className="mt-6">
              <Link href="/login" className={BUTTON_SECONDARY}>
                Log in
              </Link>
            </p>
          )}
        </>
      )}

      {view.kind === "ready" && (
        <>
          <h1 className="text-[length:var(--text-display)] font-semibold leading-tight text-[var(--text)]">
            Create your account
          </h1>
          <p className="mt-2 text-[length:var(--text-body)] text-[var(--text-muted)]">
            You&rsquo;ve been invited to join {view.communityName} on this platform as the member you already are.
            Nothing is set up until you press the button below.
          </p>

          {error && (
            <div className="mt-4">
              <Banner tone="danger">{error}</Banner>
            </div>
          )}

          <form action={redeemMemberInviteAction} className="mt-6 flex max-w-[360px] flex-col gap-4">
            <input type="hidden" name="token" value={token} />

            <label className="flex flex-col gap-1">
              <span className={LABEL}>Your email</span>
              <input type="email" value={view.email} readOnly disabled className={INPUT} />
              <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
                Your invitation was sent to this address, and your account will use it.
              </span>
            </label>

            <label className="flex flex-col gap-1">
              <span className={LABEL}>What should we call you?</span>
              <input
                type="text"
                name="name"
                required
                autoComplete="name"
                defaultValue={view.name ?? ""}
                className={INPUT}
              />
              <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
                This is the name other members see. You can change it later on your profile.
              </span>
            </label>

            {view.providerEmailExpected && (
              <div className={CARD}>
                <p className="text-[length:var(--text-meta)] font-medium text-[var(--text)]">
                  Expect a second email
                </p>
                <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
                  {view.communityName} signs people in through a separate service. Once your account is created
                  here, that service will email you a link to set up how you sign in &mdash; it comes from the
                  service, not from this site, so look for it in your inbox. If you already have an account with
                  it, you won&rsquo;t get one and can sign in as usual.
                </p>
              </div>
            )}

            <PrivacyLine />
            <button type="submit" className={`${BUTTON_PRIMARY} w-fit`}>
              Create my account
            </button>
          </form>

          <p className="mt-6 text-[length:var(--text-meta)] text-[var(--text-muted)]">
            This link is only for you and works once, so please don&rsquo;t forward it.
          </p>
        </>
      )}
    </main>
  );
}
