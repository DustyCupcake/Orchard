import { ContentView } from "@/components/content/ContentView";
import { getField } from "@/lib/content/fields";
import { parseContent } from "@/lib/content/parse";
import { getCommunityFace } from "@/lib/public-site/face";
import { getPagesWording, type PiecesKey } from "@/lib/voice/pages";

// One piece of the community's own wording on a page a person sees before
// they join (community-voice plan §3.12): the published text, or the
// platform's default. Empty draws nothing.

/** A piece as written, drawn from text already fetched (for the editor's preview and tests). */
export function WordingText({ source, community, terms }: { source: string; community: string; terms: Record<string, string> }) {
  if (!source.trim()) return null;
  const { blocks, problems } = parseContent(source, getField("page.text"));
  // Published text was checked when it was published; only a draft can fail.
  if (problems.length > 0) return null;
  return <ContentView blocks={blocks} values={{ community }} terms={terms} />;
}

export async function OwnWords({ piece, className }: { piece: PiecesKey; className?: string }) {
  const face = await getCommunityFace();
  const wording = await getPagesWording(face.communityId);
  if (!wording[piece].trim()) return null;
  return (
    <div className={className}>
      <WordingText source={wording[piece]} community={face.name} terms={face.terms} />
    </div>
  );
}
