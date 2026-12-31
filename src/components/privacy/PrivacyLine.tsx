import { getCommunityFace } from "@/lib/public-site/face";

// The one line beside every form that takes a person's data before they are
// settled in (docs/plans/data-privacy-plan.md §4.3). It informs, so there is
// nothing to tick. A new tab, so a half-written application isn't lost.
export async function PrivacyLine() {
  const { name } = await getCommunityFace();
  return (
    <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
      How {name} uses what you send:{" "}
      <a href="/privacy" target="_blank" className="text-[var(--accent-1)] underline">
        privacy notice
      </a>{" "}
      (opens in a new tab).
    </p>
  );
}
