"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requireMember as requireRealMember } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { assertNotViewingAs } from "@/lib/view-as";
import {
  previewMemberInvites,
  resendMemberInvite,
  revokeMemberInvite,
  sendMemberInvites,
  sendTestMemberInvite,
  type InviteOutcome,
  type MemberInvitePreview,
} from "@/lib/member-invites";

// docs/plans/archive/existing-member-invites-plan.md, slice C. The two steps of sending
// (review, then send) hand their answer back to the form that asked rather than
// redirecting (D10): what travels between them is a pasted list and a message,
// which doesn't survive a URL. Resend and Revoke act on one row and redirect
// back with a notice, like every other row action on a list.

export type ReviewResult =
  | { error: string }
  | {
      stage: "review";
      // What the send step will be handed. The review's answer is never trusted
      // by the send: sendMemberInvites reads the list afresh (D10).
      raw: string;
      subject: string;
      body: string;
      expiresInDays: number;
      preview: MemberInvitePreview;
    };

export type TestResult = { error: string } | { tested: string; logged: boolean } | null;

export type SendResult =
  | { error: string }
  | { stage: "sent"; outcomes: InviteOutcome[]; malformed: string[]; repeated: string[] };

// View-as is read-only (Phase 54): a session rendering as someone else must not
// send mail in the name of the person they are looking at. The page hides the
// route from one; this is what makes that more than a courtesy.
async function requireActor() {
  const actor = await requireRealMember();
  await assertNotViewingAs();
  return actor;
}

function messageFor(err: unknown): string {
  if (err instanceof ZodError) return err.issues[0]?.message ?? "Invalid input";
  if (err instanceof AppError) return err.message;
  throw err;
}

const text = (formData: FormData, key: string) => String(formData.get(key) ?? "");

export async function reviewInvitesAction(_previous: ReviewResult | null, formData: FormData): Promise<ReviewResult> {
  const actor = await requireActor();
  try {
    // A pasted list and an uploaded file are both welcome, and are read as one
    // list: the file is read here and travels on as text.
    const file = formData.get("file");
    const fromFile = file instanceof File && file.size > 0 ? await file.text() : "";
    const raw = [text(formData, "pastedText"), fromFile].filter((part) => part.trim()).join("\n");
    const subject = text(formData, "subject");
    const body = text(formData, "body");
    const expiresInDays = Number(text(formData, "expiresInDays"));
    const preview = await previewMemberInvites(actor, { raw, subject, body, expiresInDays });
    return { stage: "review", raw, subject, body, expiresInDays, preview };
  } catch (err) {
    return { error: messageFor(err) };
  }
}

export async function sendInvitesAction(_previous: SendResult | null, formData: FormData): Promise<SendResult> {
  const actor = await requireActor();
  try {
    const result = await sendMemberInvites(actor, {
      raw: text(formData, "raw"),
      subject: text(formData, "subject"),
      body: text(formData, "body"),
      expiresInDays: Number(text(formData, "expiresInDays")),
    });
    revalidatePath("/members/invite");
    return { stage: "sent", ...result };
  } catch (err) {
    return { error: messageFor(err) };
  }
}

function back(params: Record<string, string>): never {
  redirect(`/members/invite?${new URLSearchParams(params)}`);
}

// Resend uses the standard message and the default expiry: it is the answer to
// "they didn't get it", not a second chance to write one. Whoever wants to say
// something different invites the address again from the form.
// The invitation as it would arrive, to the administrator's own address, with a
// sample link (docs/plans/community-voice-plan.md §5.1). Nothing is recorded.
export async function testInviteAction(_previous: TestResult, formData: FormData): Promise<TestResult> {
  const actor = await requireActor();
  try {
    const { to, outcome } = await sendTestMemberInvite(actor, { subject: text(formData, "subject"), body: text(formData, "body") });
    return { tested: to, logged: outcome === "logged" };
  } catch (err) {
    return { error: messageFor(err) };
  }
}

export async function resendInviteAction(formData: FormData) {
  const actor = await requireActor();
  let outcome: InviteOutcome;
  try {
    outcome = await resendMemberInvite(actor, text(formData, "inviteId"));
  } catch (err) {
    back({ error: messageFor(err) });
  }
  revalidatePath("/members/invite");
  if (outcome.outcome === "not_sent") back({ error: `It could not be sent: ${outcome.error}` });
  back({ notice: "invite_resent" });
}

export async function revokeInviteAction(formData: FormData) {
  const actor = await requireActor();
  try {
    await revokeMemberInvite(actor, text(formData, "inviteId"));
  } catch (err) {
    back({ error: messageFor(err) });
  }
  revalidatePath("/members/invite");
  back({ notice: "invite_revoked" });
}
