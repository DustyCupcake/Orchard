"use client";

import Link from "next/link";
import { useEffect } from "react";
import { BUTTON_PRIMARY, BUTTON_SECONDARY } from "@/components/ui/kit";

// Shown in place of a page that threw while rendering, inside the shell so
// the sidebar still works (docs/ui-guidelines.md §7). In production a server
// error's message is withheld by Next.js; the digest is what matches the
// server log, so it is shown for someone reporting the problem.
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const digest = error instanceof Error && "digest" in error ? String((error as { digest?: unknown }).digest ?? "") : "";

  return (
    <main className="mx-auto w-full max-w-[720px] px-6 py-10 md:px-12 md:py-14">
      <h1 className="text-[length:var(--text-display)] font-semibold text-[var(--text)]">This page didn&apos;t load</h1>
      <p className="mt-3 text-[length:var(--text-body)] text-[var(--text-muted)]">
        Something went wrong on our side. Trying again often works; if it keeps happening, tell whoever looks after
        Orchard for your community.
      </p>
      {digest && (
        <p className="mt-2 text-[length:var(--text-meta)] text-[var(--text-muted)]">
          Reference: <code>{digest}</code>
        </p>
      )}
      <div className="mt-6 flex flex-wrap gap-2">
        <button type="button" onClick={() => retry()} className={BUTTON_PRIMARY}>
          Try again
        </button>
        <Link href="/dashboard" className={BUTTON_SECONDARY}>
          Go to the dashboard
        </Link>
      </div>
    </main>
  );
}
