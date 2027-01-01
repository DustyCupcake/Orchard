import type { Metadata } from "next";
import { getCommunityFace } from "@/lib/public-site/face";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "You have left" };

/** Where leaving ends. It needs no session, and doesn't lead to one. */
export default async function LeftPage({ searchParams }: { searchParams: Promise<{ signin?: string }> }) {
  const [{ name }, { signin }] = await Promise.all([getCommunityFace(), searchParams]);
  return (
    <main className="mx-auto max-w-[480px] px-6 py-16">
      <h1 className="text-[length:var(--text-display)] font-semibold leading-tight text-[var(--text)]">You have left {name}</h1>
      <div className="mt-4 flex flex-col gap-3 text-[length:var(--text-body)] text-[var(--text-muted)]">
        <p>Your details are deleted and you are signed out. Thank you for what you did here.</p>
        {signin === "open" && <p>Your account at the sign-in service couldn&rsquo;t be closed. Ask an administrator of the community to do it.</p>}
        <p>Backup copies are kept a little longer, as the privacy notice says.</p>
      </div>
    </main>
  );
}
