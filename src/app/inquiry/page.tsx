import type { Metadata } from "next";
import { getCommunityFace } from "@/lib/public-site/face";
import { OwnWords } from "@/components/public-site/OwnWords";
import { Banner, BUTTON_PRIMARY, INPUT, LABEL } from "@/components/ui/kit";
import { PrivacyLine } from "@/components/privacy/PrivacyLine";
import { submitInquiryAction } from "./actions";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: `Get in touch with ${(await getCommunityFace()).name}` };
}

// Public, no login required — "a simple 'message us' box, no
// application structure, just a question or an expression of
// interest" (docs/spec.md's Recruitment). Not the evaluated
// application form itself — that's docs/plans/development-plan.md's
// Phase 33.
export default async function InquiryPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; submitted?: string }>;
}) {
  const { error, submitted } = await searchParams;
  const { name } = await getCommunityFace();

  return (
    <main className="mx-auto max-w-[480px] px-6 py-16">
      <h1 className="text-[length:var(--text-display)] font-semibold leading-tight text-[var(--text)]">Get in touch with {name}</h1>
      <OwnWords piece="inquiryIntro" className="mt-3" />

      {submitted ? (
        <div className="mt-4">
          <Banner tone="success">
            <OwnWords piece="inquiryThanks" />
          </Banner>
        </div>
      ) : (
        <>
          {error && (
            <div className="mt-4">
              <Banner tone="danger">{error}</Banner>
            </div>
          )}
          <form action={submitInquiryAction} className="mt-6 flex max-w-[400px] flex-col gap-3">
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Your message</span>
              <textarea name="message" required rows={4} className={INPUT} />
            </label>
            <label className="flex flex-col gap-1">
              <span className={LABEL}>How can we reach you?</span>
              <input type="text" name="contactInfo" required placeholder="email or phone" className={INPUT} />
            </label>
            <PrivacyLine />
            <button type="submit" className={`${BUTTON_PRIMARY} w-fit`}>
              Send
            </button>
          </form>
        </>
      )}
    </main>
  );
}
