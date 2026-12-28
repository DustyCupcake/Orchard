import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { admission, member } from "@/db/schema";
import type { member as memberTable } from "@/db/schema";
import { checkContent, renderContentText } from "../content";
import { resolvePrimaryEmail } from "../contact-methods";
import { ConflictError, NotFoundError } from "../errors";
import { sendEmailOfKind } from "../mailer";
import { requireModuleEnabled } from "../modules";
import { isSharedByOpenness, type NeedsAction } from "../needs-action";
import { listGrantingTaskIds } from "../permissions";
import { publicAppUrl } from "../public-url";
import { getLiveVoice } from "../voice";
import { getCommunityRow, requireRecruitmentTaskHolder } from "./access";
import { admissionLink } from "./admission";

// The decline message (docs/plans/community-voice-plan.md §5.2, step C1). Most
// declines settle by themselves (a decision rule, a window running out, a quiet
// community check), so nobody is at a keyboard when it happens. Instead every
// declined person is owed a word from the community, and that stays on the
// joining holders' to-do list until one of them sends it, starting from the
// rejection template, or says they told the person another way. Nothing is ever
// sent automatically.

type Member = typeof memberTable.$inferSelect;
type Arrival = typeof admission.$inferSelect;

export const DEFAULT_DECLINE_SUBJECT = "About your request to join {community}";
export const DEFAULT_DECLINE_BODY = [
  "Hello {name},",
  "",
  "Thank you for wanting to join {community}. We have decided not to go further this time.",
  "",
  "Your page still shows where things ended:",
  "",
  "[button: Open your page]({page_link})",
].join("\n");

export type DeclineToTell = { id: string; name: string; declinedAt: Date };

/** Declined people nobody has told yet, oldest first: the joining holders' to-do. */
export async function listDeclinesToTell(actor: Member): Promise<NeedsAction<DeclineToTell>> {
  await requireRecruitmentTaskHolder(actor);
  requireModuleEnabled(await getCommunityRow(actor.communityId), "recruitment");
  const items = await db
    .select({ id: admission.id, name: admission.name, declinedAt: admission.declinedAt })
    .from(admission)
    .where(and(eq(admission.communityId, actor.communityId), isNotNull(admission.declinedAt), isNull(admission.declineToldAt)))
    .orderBy(admission.declinedAt);
  const rows = items.map((r) => ({ ...r, declinedAt: r.declinedAt! }));
  // A holder is on the hook; a member reaching it only because the module is
  // open to everyone sees it as shared (as the recruitment candidates are).
  const grantingTaskIds = await listGrantingTaskIds(actor.communityId, "recruitment");
  const shared = await isSharedByOpenness(actor.communityId, "recruitment", actor.id, grantingTaskIds);
  return shared ? { personal: [], shared: rows } : { personal: rows, shared: [] };
}

async function getDeclined(actor: Member, arrivalId: string): Promise<Arrival> {
  await requireRecruitmentTaskHolder(actor);
  const [row] = await db
    .select()
    .from(admission)
    .where(and(eq(admission.id, arrivalId), eq(admission.communityId, actor.communityId)));
  if (!row) throw new NotFoundError("There is no such person in the joining list");
  if (!row.declinedAt) throw new ConflictError(`${row.name} hasn't been declined, so there is nothing to tell them`);
  return row;
}

export type DeclineView = {
  arrival: Pick<Arrival, "id" | "name" | "email" | "declinedAt">;
  // How it was told, if it was: who, when, and the text as written.
  told: {
    how: "sent" | "handled" | "before";
    at: Date;
    by: string | null;
    subject: string | null;
    body: string | null;
  } | null;
  // Where the composer starts: the community's rejection template, or a plain default.
  subjectDefault: string;
  bodyDefault: string;
};

export async function getDeclineView(actor: Member, arrivalId: string): Promise<DeclineView> {
  const arrival = await getDeclined(actor, arrivalId);
  const communityRow = await getCommunityRow(actor.communityId);
  let told: DeclineView["told"] = null;
  if (arrival.declineToldAt && arrival.declineTold) {
    const [by] = arrival.declineToldBy
      ? await db.select({ name: member.name }).from(member).where(eq(member.id, arrival.declineToldBy))
      : [];
    told = {
      how: arrival.declineTold,
      at: arrival.declineToldAt,
      by: by?.name ?? null,
      subject: arrival.declineSubject,
      body: arrival.declineBody,
    };
  }
  return {
    arrival: { id: arrival.id, name: arrival.name, email: arrival.email, declinedAt: arrival.declinedAt },
    told,
    subjectDefault: DEFAULT_DECLINE_SUBJECT,
    bodyDefault: communityRow.recruitmentRejectionTemplate?.trim() || DEFAULT_DECLINE_BODY,
  };
}

export type DeclineText = { subject: string; body: string };

function check(message: DeclineText) {
  checkContent("decline.subject", message.subject);
  checkContent("decline.body", message.body);
}

/** The message as this person reads it. */
async function render(arrival: Pick<Arrival, "name" | "communityId">, message: DeclineText, pageLink: string) {
  const voice = await getLiveVoice(arrival.communityId);
  const values = { name: arrival.name, community: voice.communityName, page_link: pageLink };
  const opts = { terms: voice.words, baseUrl: publicAppUrl() };
  return {
    values: {
      subject: renderContentText("decline.subject", message.subject, values, opts),
      message: renderContentText("decline.body", message.body, values, opts),
    },
    written: { blocks: checkContent("decline.body", message.body), values },
  };
}

/**
 * Tell a declined person, as the community. Claims the decline first, so two
 * holders can't both send one; if the mail then fails, the claim is undone and
 * the decline stays on the to-do list. Keeps the text as written (§5.3).
 */
export async function sendDeclineMessage(actor: Member, arrivalId: string, message: DeclineText) {
  check(message);
  const arrival = await getDeclined(actor, arrivalId);
  const [claimed] = await db
    .update(admission)
    .set({
      declineToldAt: new Date(),
      declineToldBy: actor.id,
      declineTold: "sent",
      declineSubject: message.subject,
      declineBody: message.body,
    })
    .where(and(eq(admission.id, arrival.id), isNull(admission.declineToldAt)))
    .returning({ id: admission.id });
  if (!claimed) throw new ConflictError(`${arrival.name} has already been told`);

  const undo = () =>
    db
      .update(admission)
      .set({ declineToldAt: null, declineToldBy: null, declineTold: null, declineSubject: null, declineBody: null })
      .where(eq(admission.id, arrival.id));
  try {
    const rendered = await render(arrival, message, admissionLink(arrival.token));
    const outcome = await sendEmailOfKind(arrival.email, "admission_declined", rendered.values, {
      written: rendered.written,
      logFallback: `decline message for ${arrival.email}`,
    });
    if (outcome === "logged") {
      await undo();
      throw new ConflictError("Mail isn't set up on this installation, so nothing was sent. They are still waiting to be told.");
    }
  } catch (err) {
    if (!(err instanceof ConflictError)) await undo();
    throw err;
  }
}

/** Someone told them another way (in person, a call): off the to-do list, with no message sent. */
export async function markDeclineHandled(actor: Member, arrivalId: string) {
  const arrival = await getDeclined(actor, arrivalId);
  const [done] = await db
    .update(admission)
    .set({ declineToldAt: new Date(), declineToldBy: actor.id, declineTold: "handled" })
    .where(and(eq(admission.id, arrival.id), isNull(admission.declineToldAt)))
    .returning({ id: admission.id });
  if (!done) throw new ConflictError(`${arrival.name} has already been told`);
}

/**
 * The message as the person would get it, sent only to the holder's own
 * address. Their page link is a sample: the real one is the person's own
 * credential and has no business in someone else's inbox.
 */
export async function sendTestDeclineMessage(actor: Member, arrivalId: string, message: DeclineText) {
  check(message);
  const arrival = await getDeclined(actor, arrivalId);
  const to = await resolvePrimaryEmail(actor.id);
  if (!to) throw new ConflictError("You have no email address to send a test to. Add one under Profile → Contact.");
  const rendered = await render(arrival, message, `${publicAppUrl()}/admission/test-only`);
  const outcome = await sendEmailOfKind(to, "admission_declined", rendered.values, {
    written: rendered.written,
    logFallback: `test decline message for ${to}`,
  });
  return { to, outcome };
}

/** The declined people on the Recruitment page: the untold first, then the latest told. */
export async function listDeclined(actor: Member, limit = 20) {
  await requireRecruitmentTaskHolder(actor);
  return db
    .select({
      id: admission.id,
      name: admission.name,
      declinedAt: admission.declinedAt,
      declineTold: admission.declineTold,
      declineToldAt: admission.declineToldAt,
    })
    .from(admission)
    .where(and(eq(admission.communityId, actor.communityId), isNotNull(admission.declinedAt)))
    .orderBy(sql`${admission.declineToldAt} desc nulls first`, sql`${admission.declinedAt} desc`)
    .limit(limit);
}
