import type { ReactNode } from "react";
import { CommunityFrame } from "@/components/public-site/CommunityFrame";

// A page a person sees before they are a member, so it wears the community's
// frame (community-voice plan §3.12).
export const dynamic = "force-dynamic";

export default function Layout({ children }: { children: ReactNode }) {
  return <CommunityFrame>{children}</CommunityFrame>;
}
