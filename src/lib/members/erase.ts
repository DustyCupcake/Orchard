import { and, eq, isNull, notExists, notLike, or, sql } from "drizzle-orm";
import { db, type Tx } from "@/db";
import * as s from "@/db/schema";
import { AppError, ForbiddenError } from "../errors";
import { deleteApplication, deleteArrival } from "../retention/applicants";
import { isAdminHolder } from "../settings/admins";
import { recordSettingChanges } from "../settings/history";
import type { FormField } from "../forms";
import { addressesOf, mentionsAddress, removePersonIn, scrubAddresses, type Removed } from "./leave";

type Member = typeof s.member.$inferSelect;

/** Holders only, as for a copy of somebody's data: while nobody holds the task, requireAdmins lets every member through. */
export const mayErase = isAdminHolder;

export type WhoToErase = { email: string } | { memberId: string };
export type FoundKind = "member" | "applicant" | "application" | "invitation" | "inquiry" | "sign_in";
export type Found = { key: string; kind: FoundKind; id: string; title: string; at: Date;
  /** False when the address is only mentioned, or noted as a contact by somebody else too: shown, and not ticked. */
  theirs: boolean;
};

async function requireMayErase(actor: Member) {
  if (!(await mayErase(actor))) throw new ForbiddenError("Only someone who holds the Admins task can erase a person's data");
}

/**
 * Everything kept under an email address, or a member who can't be found by
 * one. Shown before anything is deleted: an address can be typed wrong, and a
 * member can have put somebody else's among their contact details.
 */
export async function findPerson(actor: Member, who: WhoToErase): Promise<Found[]> {
  await requireMayErase(actor);
  const here = actor.communityId;
  if ("memberId" in who) {
    const [target] = await db.select(AS_FOUND).from(s.member).where(and(eq(s.member.id, who.memberId), eq(s.member.communityId, here)));
    if (!target) return [];
    // What else is kept under their addresses: once the member is gone, nobody knows which those were. Not other members.
    const signIns = await db.select({ email: s.memberIdentity.loginEmail }).from(s.memberIdentity).where(eq(s.memberIdentity.memberId, target.id));
    const proven = new Set(signIns.map((r) => r.email.trim().toLowerCase()));
    const found = new Map([toFound("member", target, true)].map((f) => [f.key, f]));
    for (const address of await addressesOf(db, target.id)) {
      for (const f of await recordsUnder(here, address)) {
        const before = found.get(f.key);
        found.set(f.key, { ...f, theirs: Boolean(before?.theirs) || (f.theirs && proven.has(address)) });
      }
    }
    return [...found.values()];
  }

  const email = who.email.trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new AppError("Enter a full email address");
  const members = await db
    .select({ ...AS_FOUND, proven: sql<boolean>`bool_or(coalesce(${is(s.memberIdentity.loginEmail, email)}, false) or coalesce(${is(s.admission.email, email)}, false))` })
    .from(s.member)
    .leftJoin(s.memberIdentity, eq(s.memberIdentity.memberId, s.member.id))
    .leftJoin(s.contactMethod, and(eq(s.contactMethod.memberId, s.member.id), eq(s.contactMethod.type, "email")))
    .leftJoin(s.admission, eq(s.admission.admittedMemberId, s.member.id))
    .where(and(eq(s.member.communityId, here), or(is(s.memberIdentity.loginEmail, email), is(s.contactMethod.value, email), is(s.admission.email, email))))
    .groupBy(s.member.id);
  // Two members with one address: whoever signs in with it, and not whoever noted it as a contact.
  const clear = members.length === 1 || members.some((m) => m.proven);
  return [...members.map((m) => toFound("member", m, clear && (members.length === 1 || m.proven))), ...(await recordsUnder(here, email))];
}

const AS_FOUND = { id: s.member.id, title: s.member.name, at: s.member.joinedAt };
const is = (column: Parameters<typeof sql>[1], email: string) => sql`lower(trim(${column})) = ${email}`;
const toFound = (kind: FoundKind, r: { id: string; title: string | null; at: Date }, theirs: boolean): Found => ({
  key: `${kind}:${r.id}`, kind, id: r.id, title: r.title?.trim() || "No name", at: r.at, theirs,
});

/** Everything that isn't a member, by address. */
async function recordsUnder(here: string, email: string): Promise<Found[]> {
  const applicants = await db
    .select({ id: s.admission.id, title: s.admission.name, at: s.admission.createdAt })
    .from(s.admission)
    .where(and(eq(s.admission.communityId, here), isNull(s.admission.admittedMemberId), is(s.admission.email, email)));
  const forms = await db
    .select({ id: s.formResponse.id, title: s.form.title, at: s.formResponse.submittedAt, values: s.formResponse.values, fields: s.form.fields })
    .from(s.formResponse)
    .innerJoin(s.form, eq(s.form.id, s.formResponse.formId))
    .where(
      and(
        eq(s.form.communityId, here),
        isNull(s.formResponse.submittedBy),
        mentionsAddress(s.formResponse.values, email),
        notExists(db.select({ id: s.admission.id }).from(s.admission).where(eq(s.admission.formResponseId, s.formResponse.id))),
      ),
    );
  // The question that asks for the sender's own address; any other answer can name somebody else.
  const sentBy = (r: (typeof forms)[number]) => {
    const own = (r.fields as FormField[]).find((f) => f.isEmailField);
    return Boolean(own) && String((r.values as Record<string, unknown>)[own!.key] ?? "").trim().toLowerCase() === email;
  };
  const invitations = await db
    .select({ id: s.existingMemberInvite.id, title: s.existingMemberInvite.name, at: s.existingMemberInvite.createdAt })
    .from(s.existingMemberInvite)
    .where(and(eq(s.existingMemberInvite.communityId, here), isNull(s.existingMemberInvite.redeemedByMemberId), is(s.existingMemberInvite.email, email)));
  const inquiries = await db
    // Not what it says: whoever erases it may not be somebody who reads these.
    .select({ id: s.inquiry.id, title: sql<string>`'sent to the community'`, at: s.inquiry.submittedAt, theirs: sql<boolean>`coalesce(${mentionsAddress(s.inquiry.contactInfo, email)}, false)` })
    .from(s.inquiry)
    .where(and(eq(s.inquiry.communityId, here), or(mentionsAddress(s.inquiry.contactInfo, email), mentionsAddress(s.inquiry.message, email))));
  const signIns = await db
    .select({ id: s.unmatchedSignIn.id, title: s.unmatchedSignIn.givenName, at: s.unmatchedSignIn.firstSeenAt })
    .from(s.unmatchedSignIn)
    .where(and(eq(s.unmatchedSignIn.communityId, here), isNull(s.unmatchedSignIn.linkedMemberId), is(s.unmatchedSignIn.loginEmail, email)));
  return [
    ...applicants.map((r) => toFound("applicant", r, true)),
    ...forms.map((r) => toFound("application", r, sentBy(r))),
    ...invitations.map((r) => toFound("invitation", r, true)),
    ...inquiries.map((r) => toFound("inquiry", r, r.theirs)),
    ...signIns.map((r) => toFound("sign_in", r, true)),
  ];
}

/** Members who can be picked when there is no address to go by, among them who left but kept their name. */
export async function listErasableMembers(actor: Member) {
  await requireMayErase(actor);
  return db
    .select({ id: s.member.id, name: s.member.name, leftAt: s.member.leftAt })
    .from(s.member)
    .where(and(eq(s.member.communityId, actor.communityId), sql`${s.member.id} <> ${actor.id}`, or(isNull(s.member.leftAt), notLike(s.member.name, "Former member %"))))
    .orderBy(s.member.name);
}

/**
 * Erase what was chosen from what findPerson shows. It is looked up again, so
 * nothing outside that list can be named. The settings history says that it was
 * done and by whom, and not about whom: it must not become a list of the people
 * who asked to be forgotten.
 */
export async function erasePerson(actor: Member, who: WhoToErase, keys: readonly string[]): Promise<{ erased: number; signInRevoked: boolean }> {
  const chosen = (await findPerson(actor, who)).filter((f) => keys.includes(f.key));
  if (chosen.length === 0) throw new AppError("Choose what to erase");
  const members = chosen.filter((f) => f.kind === "member");
  if (members.some((f) => f.id === actor.id)) throw new AppError("That's you. Leave from your own profile, under Privacy and consent");

  const address = "email" in who ? who.email.trim().toLowerCase() : null;

  // All of it or nothing: half an erasure, and an error, would leave nobody knowing what is gone.
  const removed = await db.transaction(async (tx) => {
    // Before the members: erasing one deletes other things of theirs by address too.
    for (const f of chosen) if (f.kind !== "member") await eraseRecord(tx, f);
    const out: Removed[] = [];
    for (const f of members) out.push(await removePersonIn(tx, f.id, { keepName: false }));
    if (address && chosen.some((f) => f.theirs)) {
      await tx.delete(s.magicLinkToken).where(sql`lower(${s.magicLinkToken.email}) = ${address}`);
      await scrubAddresses(tx, actor.communityId, [address]);
    }
    await recordSettingChanges(tx, { actor, entity: "member_data", action: "erased", current: { dataErased: null }, changes: { dataErased: true } });
    return out;
  });
  let signInRevoked = true;
  for (const r of removed) if ((await r.revokeSignIn()) === false) signInRevoked = false;
  return { erased: chosen.length, signInRevoked };
}

async function eraseRecord(tx: Tx, { kind, id }: Found) {
  switch (kind) {
    case "applicant": {
      // Admitted since it was shown: then they are a member, and that is another decision.
      const [arrival] = await tx.select().from(s.admission).where(and(eq(s.admission.id, id), isNull(s.admission.admittedMemberId))).for("update");
      if (!arrival) throw new AppError("This person has become a member in the meantime. Search again");
      return deleteArrival(tx, arrival);
    }
    case "application":
      return deleteApplication(tx, id);
    case "invitation":
      return void (await tx.delete(s.existingMemberInvite).where(eq(s.existingMemberInvite.id, id)));
    case "inquiry":
      return void (await tx.delete(s.inquiry).where(eq(s.inquiry.id, id)));
    case "sign_in":
      // Turned away, they stay turned away: only the number the service knows them by is kept (src/lib/retention/sweep.ts).
      await tx.update(s.unmatchedSignIn).set({ loginEmail: "", nickname: null, givenName: null }).where(and(eq(s.unmatchedSignIn.id, id), eq(s.unmatchedSignIn.resolution, "turned_away")));
      return void (await tx.delete(s.unmatchedSignIn).where(and(eq(s.unmatchedSignIn.id, id), sql`${s.unmatchedSignIn.resolution} is distinct from 'turned_away'`)));
  }
}
