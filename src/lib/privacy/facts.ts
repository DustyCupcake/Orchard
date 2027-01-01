import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { community, consentPurpose, profileQuestion } from "@/db/schema";
import { emailProviderName } from "../mailer";
import { getPushConfig } from "../notifications/push-config";
import { isOidcConfigured } from "../oidc";
import { isModuleOpenToEveryone } from "../permissions";
import { feedbackRecipient } from "../site-feedback";
import { getLiveVoice } from "../voice";
import type { PrivacyNotice } from "./document";
import { suggestedNotice, type PrivacyFacts } from "./template";

// What this install does with people's data, read from its settings, so the
// suggested privacy notice describes it rather than a generic one
// (docs/plans/data-privacy-plan.md §4.2, P2).

function hostOf(url: string | null): string | null {
  try {
    return url ? new URL(url).hostname : null;
  } catch {
    return null;
  }
}

export async function readPrivacyFacts(communityId: string): Promise<PrivacyFacts> {
  const [[row], purposes, sensitive, voice, [support, conflicts, recruitment]] = await Promise.all([
    db.select().from(community).where(eq(community.id, communityId)),
    db
      .select({ label: consentPurpose.label, notice: consentPurpose.noticeText })
      .from(consentPurpose)
      .where(eq(consentPurpose.communityId, communityId))
      .orderBy(consentPurpose.label, consentPurpose.id),
    db
      .select({ id: profileQuestion.id })
      .from(profileQuestion)
      .where(and(eq(profileQuestion.communityId, communityId), eq(profileQuestion.sensitive, true), isNull(profileQuestion.archivedAt)))
      .limit(1),
    getLiveVoice(communityId),
    Promise.all((["support", "conflict_team", "recruitment"] as const).map((m) => isModuleOpenToEveryone(communityId, m))),
  ]);
  return {
    contactAddress: voice.contactAddress.trim() || null,
    modules: row.modulesEnabled,
    sensitiveQuestions: sensitive.length > 0,
    consentPurposes: purposes,
    emailProvider: emailProviderName(),
    signInHost: isOidcConfigured(row) ? hostOf(row.oidcIssuerUrl) : null,
    signInAccounts: isOidcConfigured(row) && row.ssoCreateOnAdmit,
    open: { support, conflicts, recruitment },
    push: getPushConfig() !== null,
    agents: row.agentAccess !== "off",
    feedback: feedbackRecipient() !== null,
  };
}

export async function suggestedNoticeFor(communityId: string): Promise<PrivacyNotice> {
  return suggestedNotice(await readPrivacyFacts(communityId));
}

/**
 * The suggestion as strangers see it while nothing is published: without the
 * community's own consent texts, which so far only its members have read.
 */
export async function publicSuggestionFor(communityId: string): Promise<PrivacyNotice> {
  return suggestedNotice({ ...(await readPrivacyFacts(communityId)), consentPurposes: [] });
}
