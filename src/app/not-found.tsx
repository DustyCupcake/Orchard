import Link from "next/link";
import { BUTTON_SECONDARY } from "@/components/ui/kit";

// For a URL that matches no route at all. Rendered in the root layout, outside
// the signed-in shell (the visitor may not be signed in), so it is a small
// centred card like the login page rather than an app page.
export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-[70vh] w-full max-w-[480px] flex-col justify-center px-6 py-10">
      <h1 className="text-[length:var(--text-display)] font-semibold text-[var(--text)]">Page not found</h1>
      <p className="mt-3 text-[length:var(--text-body)] text-[var(--text-muted)]">
        There&apos;s no page at this address. Check the link, or start from the beginning.
      </p>
      <div className="mt-6">
        <Link href="/" className={BUTTON_SECONDARY}>
          Go to the start
        </Link>
      </div>
    </main>
  );
}
