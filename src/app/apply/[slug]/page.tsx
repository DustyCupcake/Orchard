import type { Metadata } from "next";
import { getCommunityFace } from "@/lib/public-site/face";
import ApplyView from "../ApplyView";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: `Apply to join ${(await getCommunityFace()).name}` };
}

// A public lane with its own address (docs/plans/admission-flow.md §2a): another
// starting point with its own process, served at /apply/<slug>.
export default async function ApplyLanePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Parameters<typeof ApplyView>[0]["searchParams"];
}) {
  const { slug } = await params;
  return <ApplyView searchParams={searchParams} slug={slug} />;
}
