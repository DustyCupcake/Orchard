"use server";

import { ZodError } from "zod";
import { eventInstantFromLocal } from "@/lib/cycles";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireMember as requireRealMember } from "@/lib/api";
import { assertNotViewingAs } from "@/lib/view-as";
import {
  claimInquiry,
  createCommunityInvite,
  createCommunityInviteInput,
  pokeForSupport,
  resolveInquiry,
  revokeCommunityInvite,
} from "@/lib/recruitment";
import { AppError } from "@/lib/errors";

function redirectWithError(err: unknown): never {
  if (err instanceof ZodError) {
    redirect(`/invites?error=${encodeURIComponent(err.issues[0]?.message ?? "Invalid input")}`);
  }
  if (err instanceof AppError) {
    redirect(`/invites?error=${encodeURIComponent(err.message)}`);
  }
  throw err;
}

// Phase 54 (View-as): every write in this file goes through
// requireMember() below rather than the raw @/lib/api import
// directly, so a session actively rendering as someone else can
// never perform one -- "disabled at the UI layer [...] and
// re-checked/rejected server-side regardless." See src/lib/view-as.ts.
async function requireMember() {
  const actor = await requireRealMember();
  await assertNotViewingAs();
  return actor;
}

export type InviteFormState = { error?: string };

// A refusal comes back as state, so what was typed stays in the form.
export async function createCommunityInviteAction(_prev: InviteFormState, formData: FormData): Promise<InviteFormState> {
  const actor = await requireMember();
  let created: Awaited<ReturnType<typeof createCommunityInvite>>;

  try {
    // Typed on the clock of the event the invite is for, else the
    // community's — not the server's.
    const inviteCycleId = String(formData.get("cycleId") ?? "").trim() || null;
    const expiresRaw = String(formData.get("expiresAt") ?? "").trim();
    const input = createCommunityInviteInput.parse({
      label: String(formData.get("label") ?? "").trim() || null,
      inviterThinksGoodFit: formData.get("inviterThinksGoodFit") === "on",
      inviterKnowsPersonally: formData.get("inviterKnowsPersonally") === "on",
      // §2.6/J10 — the inviter's own awareness tick, mandatory on a
      // consensus lane (createCommunityInvite refuses without it) and
      // simply absent anywhere else.
      awarenessConfirmed: formData.get("awarenessConfirmed") === "on",
      cycleId: String(formData.get("cycleId") ?? "").trim() || null,
      expiresAt: expiresRaw ? await eventInstantFromLocal(actor.communityId, inviteCycleId, expiresRaw) : null,
    });
    created = await createCommunityInvite(actor, input);
  } catch (err) {
    if (err instanceof ZodError) return { error: err.issues[0]?.message ?? "Invalid input" };
    if (err instanceof AppError) return { error: err.message };
    throw err;
  }

  revalidatePath("/invites");
  // The list shows the new link at the top, to copy straight away.
  redirect(`/invites?notice=created&invite=${created.id}`);
}

// The inviter asks named members to look at their invitee's support link: one
// email each, never a broadcast (docs/plans/admission-flow.md §2). Best-effort, so the
// message says who was reached, and the link is on the page to hand over by hand.
export async function askMembersToSupportAction(formData: FormData) {
  const actor = await requireMember();
  try {
    const memberIds = formData.getAll("memberId").map(String).filter(Boolean);
    const { poked } = await pokeForSupport(actor, String(formData.get("arrivalId") ?? ""), memberIds);
    if (poked.length === 0) {
      throw new AppError("Nobody was asked — pick at least one person, and check they can be reached (an email on file, or notifications turned on)");
    }
  } catch (err) {
    redirectWithError(err);
  }
  revalidatePath("/invites");
  redirect("/invites?notice=support_asked");
}

export async function revokeCommunityInviteAction(formData: FormData) {
  const actor = await requireMember();
  const inviteId = String(formData.get("inviteId"));

  try {
    await revokeCommunityInvite(actor, inviteId);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/invites");
  redirect("/invites?notice=link_revoked");
}

// Recruitment-task-holder-gated, enforced inside claimInquiry.
export async function claimInquiryAction(formData: FormData) {
  const actor = await requireMember();
  const inquiryId = String(formData.get("inquiryId"));

  try {
    await claimInquiry(actor, inquiryId);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/invites");
  redirect("/invites?notice=inquiry_claimed");
}

export async function resolveInquiryAction(formData: FormData) {
  const actor = await requireMember();
  const inquiryId = String(formData.get("inquiryId"));

  try {
    await resolveInquiry(actor, inquiryId);
  } catch (err) {
    redirectWithError(err);
  }

  revalidatePath("/invites");
  redirect("/invites?notice=inquiry_resolved");
}
