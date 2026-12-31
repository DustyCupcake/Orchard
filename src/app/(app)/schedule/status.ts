import { STATUS_TONE, type Tone } from "@/components/ui/kit";

// Split out of page.tsx — Next.js's page-export validator rejects any
// named export from a page.tsx beyond its own recognized set
// (default, generateMetadata, dynamic, ...), so a plain const shared
// with EventReviewSection.tsx has to live in its own module instead.
export const STATUS_LABEL: Record<string, string> = {
  proposed: "Proposed",
  conflict: "Conflict — needs a different slot or the owner's mediation",
  confirmed: "Confirmed",
  declined: "Declined",
};

export const PROPOSAL_TONE: Record<string, Tone> = {
  proposed: STATUS_TONE.waiting,
  conflict: STATUS_TONE.rejected,
  confirmed: STATUS_TONE.settled,
  declined: STATUS_TONE.rejected,
};

/** While its submitter can still change it: the rule updateEventProposal enforces. */
export function isProposalEditable(p: { status: string; publishedAt: Date | null }): boolean {
  return !p.publishedAt && (p.status === "proposed" || p.status === "conflict");
}
