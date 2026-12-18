import Link from "next/link";
import { BUTTON_SECONDARY } from "@/components/ui/kit";

// Shown when a page in the signed-in app calls notFound(): a task, member or
// page that doesn't exist or that this member can't see. Inside the shell, so
// the way on is the sidebar or the one link here (docs/ui-guidelines.md §7).
export default function NotFound() {
  return (
    <main className="mx-auto w-full max-w-[720px] px-6 py-10 md:px-12 md:py-14">
      <h1 className="text-[length:var(--text-display)] font-semibold text-[var(--text)]">Not found</h1>
      <p className="mt-3 text-[length:var(--text-body)] text-[var(--text-muted)]">
        There&apos;s nothing here — it may have been removed, or the link may be wrong.
      </p>
      <div className="mt-6">
        <Link href="/dashboard" className={BUTTON_SECONDARY}>
          Go to the dashboard
        </Link>
      </div>
    </main>
  );
}
