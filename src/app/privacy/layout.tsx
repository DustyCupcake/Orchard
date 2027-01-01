import type { ReactNode } from "react";
import { CommunityFrame } from "@/components/public-site/CommunityFrame";

// Read by anyone, member or not, so it wears the community's frame
// (community-voice plan §3.12).
export const dynamic = "force-dynamic";

export default function Layout({ children }: { children: ReactNode }) {
  return <CommunityFrame>{children}</CommunityFrame>;
}
