import type { Metadata } from "next";
import { NoticeView } from "@/components/privacy/NoticeView";
import { Banner } from "@/components/ui/kit";
import { getPublicNotice } from "@/lib/privacy";
import { getCommunityFace } from "@/lib/public-site/face";
import { getViewerClock } from "@/lib/view-clock";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const face = await getCommunityFace();
  const { published } = await getPublicNotice(face.communityId);
  return {
    title: `Privacy notice · ${face.name}`,
    robots: published ? undefined : { index: false, follow: false },
  };
}

// The community's privacy notice (docs/plans/data-privacy-plan.md §4), at one
// address whether or not there is a public site and whoever is reading.
export default async function PrivacyPage() {
  const face = await getCommunityFace();
  const [{ notice, published }, clock] = await Promise.all([getPublicNotice(face.communityId), getViewerClock()]);

  return (
    <main className="mx-auto max-w-[720px] px-6 py-16">
      <h1 className="text-[length:var(--text-display)] font-semibold leading-tight text-[var(--text)]">Privacy notice</h1>
      <p className="mb-8 mt-2 text-[length:var(--text-body)] text-[var(--text-muted)]">
        What {face.name} does with your data
        {published ? `. In effect since ${clock.date(published.at)}, version ${published.number}.` : "."}
      </p>
      {!published && (
        <div className="mb-8">
          <Banner tone="warning">
            {face.name} hasn&rsquo;t published its privacy notice yet. This is the text Orchard, the software it uses,
            suggests from how it is set up. The parts in brackets are still to be filled in.
          </Banner>
        </div>
      )}
      <NoticeView notice={notice} community={face.name} terms={face.terms} />
    </main>
  );
}
