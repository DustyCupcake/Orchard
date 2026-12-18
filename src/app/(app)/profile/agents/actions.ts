"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { getCurrentMember } from "@/lib/session";
import { assertNotViewingAs } from "@/lib/view-as";
import { AppError } from "@/lib/errors";
import { AGENT_AREAS } from "@/lib/agents/areas";
import { acknowledgeAgentNotice, createAgentToken, revokeOwnAgentToken } from "@/lib/agents/tokens";

// Connected agents, from the member's own profile (docs/plans/mcp-interface-plan.md D2).
// Every action here acts on the signed-in member and nobody else, and a View-as
// session cannot make or change a token: it is the one place a credential could
// be minted in somebody else's name.

async function requireMember() {
  const actor = await getCurrentMember();
  if (!actor) redirect("/login");
  await assertNotViewingAs();
  return actor;
}

export type CreateAgentTokenResult = {
  ok?: boolean;
  error?: string;
  /** The raw token. Returned once, here, and kept nowhere else. */
  token?: string;
  label?: string;
  expiresOn?: string;
};

export async function createAgentTokenAction(_previous: CreateAgentTokenResult, formData: FormData): Promise<CreateAgentTokenResult> {
  const actor = await requireMember();
  try {
    const areas = formData.getAll("areas").map(String).filter((a) => (AGENT_AREAS as readonly string[]).includes(a));
    const writeAreas = formData.getAll("writeAreas").map(String).filter((a) => (AGENT_AREAS as readonly string[]).includes(a));
    const { token, raw } = await createAgentToken(actor, {
      label: String(formData.get("label") ?? ""),
      areas: areas as (typeof AGENT_AREAS)[number][],
      writeAreas: writeAreas as (typeof AGENT_AREAS)[number][],
      expiresInDays: Number(formData.get("expiresInDays") ?? 30),
      acknowledgedNoticeVersion: Number(formData.get("noticeVersion") ?? 0),
      acknowledged: formData.get("acknowledged") === "on",
    } as Parameters<typeof createAgentToken>[1]);
    revalidatePath("/profile", "layout");
    return {
      ok: true,
      token: raw,
      label: token.label,
      expiresOn: token.expiresAt.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }),
    };
  } catch (err) {
    if (err instanceof ZodError) return { error: err.issues[0]?.message ?? "Invalid input" };
    if (err instanceof AppError) return { error: err.message };
    throw err;
  }
}

function backWithError(err: unknown): never {
  if (err instanceof ZodError) redirect(`/profile/agents?error=${encodeURIComponent(err.issues[0]?.message ?? "Invalid input")}`);
  if (err instanceof AppError) redirect(`/profile/agents?error=${encodeURIComponent(err.message)}`);
  throw err;
}

export async function revokeAgentTokenAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await revokeOwnAgentToken(actor, String(formData.get("tokenId") ?? ""));
  } catch (err) {
    backWithError(err);
  }
  revalidatePath("/profile", "layout");
}

export async function acknowledgeAgentNoticeAction(formData: FormData) {
  const actor = await requireMember();
  try {
    if (formData.get("acknowledged") !== "on") throw new AppError("Tick the box to confirm you have read the notice");
    await acknowledgeAgentNotice(actor, Number(formData.get("noticeVersion") ?? 0));
  } catch (err) {
    backWithError(err);
  }
  revalidatePath("/profile", "layout");
}
