import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { cache } from "react";
import { desc } from "drizzle-orm";
import { db } from "@/db";
import { healthCheck } from "@/db/schema";
import { getCurrentMember } from "@/lib/session";
import { getOrCreateCommunity } from "@/lib/community";
import { getLiveSite } from "@/lib/public-site/live";
import { siteDescription, siteTitle } from "@/lib/public-site/metadata";
import { BUTTON_PRIMARY } from "@/components/ui/kit";
import CommunityLogo from "@/components/CommunityLogo";
import { LiveSiteHome } from "@/components/public-site/LiveSite";

// DB access must happen per-request, not be baked in at build time. The
// public site is rendered per request too (public-site plan §8): its header
// button depends on who is looking, and its lanes open and close from many
// places, so there is nothing a cache could hold that wouldn't need
// invalidating from all of them. The reads are a handful of small queries,
// and its images are served with a year-long cache.
export const dynamic = "force-dynamic";

const liveSite = cache(async () => {
  const community = await getOrCreateCommunity();
  return { community, live: await getLiveSite(community.id) };
});

// The site's own title, description and cover image when it is live (§8).
// Otherwise the root layout's metadata stands.
export async function generateMetadata(): Promise<Metadata> {
  const { live } = await liveSite();
  if (!live) return {};
  const title = siteTitle(live);
  const description = siteDescription(live);
  const cover = live.site.intro.coverImageId ? live.images.get(live.site.intro.coverImageId) : null;
  return {
    title,
    description,
    alternates: { canonical: "/" },
    openGraph: {
      type: "website",
      title,
      description,
      siteName: live.communityName,
      images: cover ? [{ url: cover.src }] : undefined,
    },
  };
}

async function getStatus() {
  try {
    await db.insert(healthCheck).values({});
    const rows = await db
      .select()
      .from(healthCheck)
      .orderBy(desc(healthCheck.checkedAt))
      .limit(5);
    return { ok: true as const, rows };
  } catch (err) {
    return { ok: false as const, message: (err as Error).message };
  }
}

// The actual front door — was a bare Phase 0 DB-connectivity smoke
// test ("a working HTTPS site showing a health-check page reading real
// data from Postgres," docs/plans/archive/development-plan.full-archive.md). Now a
// real branded landing screen (the community's own name/logo, same
// BrandMark data AppShell.tsx's sidebar reads), with that original
// check kept but demoted to a collapsed diagnostic at the bottom
// rather than deleted — still genuinely useful for confirming a fresh
// deploy is actually talking to Postgres.
//
// Someone who is already logged in never sees it: the front door is for
// people who aren't in yet, and a "Continue as …" button in front of
// the dashboard was a click that asked them nothing.
//
// Once the community's public site is live (public-site plan §3.1), `/` is
// that site instead, for everyone: a signed-in member sees it too, with a
// Dashboard button where a visitor sees Log in.
export default async function Home() {
  const [{ community, live }, currentMember] = await Promise.all([liveSite(), getCurrentMember()]);
  if (live) return <LiveSiteHome live={live} signedIn={Boolean(currentMember)} />;
  if (currentMember) {
    redirect("/dashboard");
  }

  const status = await getStatus();

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col items-center justify-center px-6 py-16">
      <div className="flex flex-col items-center gap-3 text-center">
        <CommunityLogo
          name={community.name}
          logoUrl={community.logoUrl}
          logoUrlDark={community.logoUrlDark}
          className="h-16 w-auto max-w-[320px] rounded-[var(--radius-md)] object-contain"
        />
        {/* The app's front door, so the community's name is set as a name
            — display face, tight tracking — rather than as another
            32px-semibold heading. The tagline below it stays in the body
            face at body size, which is the whole contrast: this is a
            title, that is a caption. */}
        <h1 className="font-[family-name:var(--font-display)] text-[length:var(--text-hero)] font-semibold leading-[1.1] tracking-[var(--tracking-display)] text-[var(--text)]">
          {community.name}
        </h1>
        <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">Task-based, distributed-effort coordination.</p>
      </div>

      <div className="mt-8 flex items-center gap-3">
        <Link href="/login" className={BUTTON_PRIMARY}>
          Log in
        </Link>
      </div>

      <details className="mt-16 w-full max-w-sm">
        <summary className="cursor-pointer text-center text-[length:var(--text-meta)] text-[var(--text-muted)]">System status</summary>
        <div className="mt-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-3 font-mono text-[length:var(--text-meta)]">
          {status.ok ? (
            <>
              <p className="text-[var(--success)]">Database connection: OK.</p>
              <ul className="mt-2 flex flex-col gap-1 text-[var(--text-muted)]">
                {status.rows.map((row) => (
                  <li key={row.id}>
                    {row.id} — {row.checkedAt.toISOString()}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-[var(--danger)]">Database connection failed: {status.message}</p>
          )}
        </div>
      </details>
    </main>
  );
}
