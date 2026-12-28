import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { admission, emailDelivery } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { NotFoundError } from "../errors";
import { isSharedByOpenness, type NeedsAction } from "../needs-action";
import { listGrantingTaskIds } from "../permissions";
import { describeRecruitmentAuthority, isRecruitmentTaskHolder } from "../recruitment/access";
import { isAdmin } from "../settings/admins";
import { resendFailed, type AttemptOutcome, type EmailDeliveryRow } from "./delivery";
import { getEmailKind, isEmailKindId } from "./kinds";

// Who hears that an email didn't arrive (docs/plans/community-voice-plan.md §4.4,
// step E4), and only that it didn't: which email it was, never what it said.
//
// - A member's own: that member, and nobody else. Which emails a member was owed
//   (a concern about them, say) is not an administrator's to read.
// - A person still joining: whoever looks after joining, and the administrators
//   while nobody does.

type Member = typeof memberTable.$inferSelect;

/** One email that didn't arrive. `label` is the kind's name, as Settings lists it. */
export type FailedEmail = { id: string; label: string; since: Date };
export type FailedArrivalEmails = { arrivalId: string; name: string; email: string; failed: FailedEmail[] };

const stillFailed = (communityId: string) =>
  and(eq(emailDelivery.communityId, communityId), eq(emailDelivery.status, "failed"), isNull(emailDelivery.dealtWithAt));

const describe = (row: Pick<EmailDeliveryRow, "id" | "kind" | "createdAt">): FailedEmail => ({
  id: row.id,
  label: isEmailKindId(row.kind) ? getEmailKind(row.kind).label : "An email",
  since: row.createdAt,
});

export async function listMyFailedEmails(actor: Member): Promise<FailedEmail[]> {
  const rows = await db
    .select()
    .from(emailDelivery)
    .where(and(stillFailed(actor.communityId), eq(emailDelivery.memberId, actor.id)))
    .orderBy(asc(emailDelivery.createdAt));
  return rows.map(describe);
}

/** Whether applicants' failed emails are this member's to deal with: their own duty, open to everyone, or not at all. */
async function standingOnArrivals(actor: Member): Promise<"personal" | "shared" | null> {
  if (await isRecruitmentTaskHolder(actor)) {
    const granting = await listGrantingTaskIds(actor.communityId, "recruitment");
    return (await isSharedByOpenness(actor.communityId, "recruitment", actor.id, granting)) ? "shared" : "personal";
  }
  if (!(await isAdmin(actor))) return null;
  const { open, holders } = await describeRecruitmentAuthority(actor.communityId);
  return !open && holders.length === 0 ? "personal" : null;
}

export async function mayDealWithArrivalEmails(actor: Member): Promise<boolean> {
  return (await standingOnArrivals(actor)) !== null;
}

/** People joining whose emails didn't arrive, each once with every email they missed. */
export async function listFailedArrivalEmails(actor: Member): Promise<NeedsAction<FailedArrivalEmails>> {
  const rows = await db
    .select({ row: emailDelivery, name: admission.name, email: admission.email })
    .from(emailDelivery)
    .innerJoin(admission, eq(admission.id, emailDelivery.arrivalId))
    .where(and(stillFailed(actor.communityId), isNotNull(emailDelivery.arrivalId)))
    .orderBy(asc(emailDelivery.createdAt));
  // Almost always, so the authority is only worked out when there is something to say.
  if (rows.length === 0) return { personal: [], shared: [] };
  const standing = await standingOnArrivals(actor);
  if (!standing) return { personal: [], shared: [] };

  const people = new Map<string, FailedArrivalEmails>();
  for (const { row, name, email } of rows) {
    const arrivalId = row.arrivalId!;
    const person = people.get(arrivalId) ?? { arrivalId, name, email, failed: [] };
    person.failed.push(describe(row));
    people.set(arrivalId, person);
  }
  const list = [...people.values()];
  return standing === "shared" ? { personal: [], shared: list } : { personal: list, shared: [] };
}

async function requireMine(actor: Member, ids: string[]): Promise<string[]> {
  // They come from a form; anything that isn't an id matches nothing.
  ids = ids.filter((id) => z.uuid().safeParse(id).success);
  if (ids.length === 0) return [];
  const rows = await db
    .select({ id: emailDelivery.id, memberId: emailDelivery.memberId })
    .from(emailDelivery)
    .where(and(stillFailed(actor.communityId), inArray(emailDelivery.id, ids)));
  const arrivals = rows.some((r) => !r.memberId) && (await mayDealWithArrivalEmails(actor));
  return rows.filter((r) => (r.memberId ? r.memberId === actor.id : arrivals)).map((r) => r.id);
}

/** Try one again now. If it still doesn't go, it is retried like the first time, and comes back here if that fails too. */
export async function sendFailedEmailAgain(actor: Member, id: string): Promise<AttemptOutcome> {
  const [mine] = await requireMine(actor, [id]);
  const outcome = mine ? await resendFailed(mine) : null;
  if (!outcome) throw new NotFoundError("That email is no longer waiting to be dealt with");
  return outcome;
}

/** They know, or have been told another way: it stops asking. Nothing is sent. */
export async function dealWithFailedEmails(actor: Member, ids: string[]): Promise<void> {
  const mine = await requireMine(actor, ids);
  if (mine.length === 0) return;
  await db.update(emailDelivery).set({ dealtWithAt: new Date() }).where(inArray(emailDelivery.id, mine));
}
