import { and, desc, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  branch,
  cycle,
  member,
  outboundMessage,
  participation,
  permissionGrant,
  task,
  taskAssignment,
} from "@/db/schema";
import type { member as memberTable, outboundMessage as outboundMessageTable } from "@/db/schema";
import { checkContent, parseContent, renderContentText } from "./content";
import { getField, type FieldKey } from "./content/fields";
import { defaultTerms } from "./content/placeholders";
import type { Block } from "./content/types";
import { resolvePrimaryEmail } from "./contact-methods";
import { ConflictError, ForbiddenError, NotFoundError } from "./errors";
import { isCoordinationHolder, listCoordinationScopeIds } from "./coordination";
import { requireCycleInitiationEligibility, resolveViewScopeCycleForMember } from "./cycles";
import { branchRosterMemberIds } from "./calendar-events";
import type { WrittenBody } from "./email/html";
import { sendOwedEmail } from "./email/delivery";
import { sendOutboundMessageEmail } from "./mailer";
import { notify } from "./notifications/dispatch";
import { isModuleOpenToEveryone, listGrantingTaskIdsForScope } from "./permissions";
import { holdsGrants } from "./grant-pause";
import { publicAppUrl } from "./public-url";
import { getLiveVoice } from "./voice";
import { membersOf } from "./members/current";

type Member = typeof memberTable.$inferSelect;
type OutboundMessageRow = typeof outboundMessageTable.$inferSelect;
type OutboundMessageScope = OutboundMessageRow["scope"];
// The sender-selectable Participation segments a cycle-roster
// announcement can target (D3) — the two groups may need different
// messages, so the sender picks any non-empty subset.
type CycleAnnouncementSegment = "coming" | "maybe";

// Does `actor` really (non-shadow) hold any of these granting tasks?
async function holdsAnyGrantingTask(actor: Member, grantingTaskIds: string[]): Promise<boolean> {
  if (grantingTaskIds.length === 0) return false;

  const [holding] = await db
    .select({ id: task.id })
    .from(task)
    .innerJoin(taskAssignment, eq(taskAssignment.taskId, task.id))
    .where(
      and(
        inArray(task.id, grantingTaskIds),
        eq(taskAssignment.memberId, actor.id),
        eq(taskAssignment.isShadow, false),
        holdsGrants,
      ),
    );
  return Boolean(holding);
}

// "Sending an announcement is itself a task on the board... whoever
// holds that task can send" — same "the task is the authority" check
// isEventSchedulingOwner/isBudgetOwner already establish, now against a
// real `announcements`-module PermissionGrant row (docs/development-
// plan.md's Phase 63 — previously Community.announcementTaskId).
//
// Scope follows the granted task's own placement (§2.1/D1): a
// *cycle-less* announcements task gates community-wide sends, and only
// those; a task placed in cycle C gates sends to cycle C's roster
// (§4.5/D3) and never community-wide. The two authorities never cross —
// with one deliberate exception. An **open** module opens both halves
// together (docs/plans/archive/open-permissions-plan.md D8): opening only one would give
// a Community that can post to its own event roster but not to everyone
// (or the reverse), which is a surprising half-state this module's whole
// two-authority shape exists to prevent. Open is checked in both
// resolvers rather than in the shared holdsAnyGrantingTask helper, so each
// one is independently readable at its call site — and because open is the
// community/evergreen scope and already a superset, it needs no cycleId
// variant, so listGrantingTaskIdsForScope stays task-only (D15).
export async function isAnnouncementTaskHolder(actor: Member): Promise<boolean> {
  if (await isModuleOpenToEveryone(actor.communityId, "announcements")) {
    return true;
  }
  const grantingTaskIds = await listGrantingTaskIdsForScope(actor.communityId, "announcements", null);
  return holdsAnyGrantingTask(actor, grantingTaskIds);
}

// The cycle's announcement authority — the holder of an
// `announcements`-granted task *placed in that cycle* (§4.5). Open answers
// true here too, so both halves move together (D8).
export async function isAnnouncementHolderForCycle(actor: Member, cycleId: string): Promise<boolean> {
  if (await isModuleOpenToEveryone(actor.communityId, "announcements")) {
    return true;
  }
  const grantingTaskIds = await listGrantingTaskIdsForScope(actor.communityId, "announcements", cycleId);
  return holdsAnyGrantingTask(actor, grantingTaskIds);
}

export async function requireAnnouncementTaskHolder(actor: Member) {
  if (!(await isAnnouncementTaskHolder(actor))) {
    throw new ForbiddenError("Only the current announcement-task holder can do this");
  }
}

// The cycles whose roster this actor may announce to — every cycle
// holding an `announcements`-granted task the actor currently really
// holds (mirrors listMyCoordinatedBranches below). Powers the
// /messages cycle-roster form's cycle picker.
export async function listMyAnnouncementCycles(actor: Member) {
  // DISTINCT: someone holding two announcements tasks in one event (or one
  // task through two grants) would otherwise list that event twice.
  return db
    .selectDistinct({ id: cycle.id, name: cycle.name })
    .from(permissionGrant)
    .innerJoin(task, eq(task.id, permissionGrant.taskId))
    .innerJoin(
      taskAssignment,
      and(eq(taskAssignment.taskId, task.id), eq(taskAssignment.isShadow, false)),
    )
    .innerJoin(cycle, eq(cycle.id, task.cycleId))
    .where(
      and(
        eq(permissionGrant.communityId, actor.communityId),
        eq(permissionGrant.moduleKey, "announcements"),
        eq(task.communityId, actor.communityId),
        eq(taskAssignment.memberId, actor.id),
        holdsGrants,
      ),
    )
    .orderBy(cycle.name);
}

// The live recipient-resolution this module's schema comment promises
// — "never a stored roster." Used both to actually deliver a send and,
// later, to decide whether a given viewer belongs in a targeted
// message's own read-visibility check. Deliberately takes no `actor`:
// this is a pure "who does this scope currently mean," the authority
// check for *sending* lives in resolveScopeForSend below.
export async function resolveRecipientMemberIds(
  communityId: string,
  scope: OutboundMessageScope,
  scopeRef: unknown,
): Promise<string[]> {
  switch (scope) {
    case "branch": {
      const { branchId } = scopeRef as { branchId: string };
      return branchRosterMemberIds(communityId, branchId);
    }
    case "task_holders": {
      const { taskId } = scopeRef as { taskId: string };
      const rows = await db
        .select({ memberId: taskAssignment.memberId })
        .from(taskAssignment)
        .where(and(eq(taskAssignment.taskId, taskId), eq(taskAssignment.isShadow, false)));
      return rows.map((r) => r.memberId);
    }
    case "arrival_window": {
      const { cycleId, start, end } = scopeRef as { cycleId: string; start: string; end: string };
      // "Arrival window" reads as being about the arrival event
      // itself, not full-stay overlap with departure too — a member
      // with no declared arrival date can't honestly be said to be
      // arriving in any particular window, and one who's declared
      // `not_coming` shouldn't get a "welcome" message regardless of
      // any leftover stale date, so both are excluded rather than only
      // gated by the date range.
      const rows = await db
        .select({ memberId: participation.memberId })
        .from(participation)
        .where(
          and(
            eq(participation.cycleId, cycleId),
            inArray(participation.status, ["coming", "maybe"]),
            isNotNull(participation.arrivalDate),
            gte(participation.arrivalDate, start),
            lte(participation.arrivalDate, end),
          ),
        );
      return rows.map((r) => r.memberId);
    }
    case "community": {
      const rows = await db.select({ id: member.id }).from(member).where(membersOf(communityId));
      return rows.map((r) => r.id);
    }
    case "cycle": {
      const { cycleId, segments } = scopeRef as {
        cycleId: string;
        segments: CycleAnnouncementSegment[];
      };
      // "recipients drawn from Participation in the target cycle, as
      // selectable segments the sender picks" (D3) — exactly the chosen
      // statuses, nothing else.
      const rows = await db
        .select({ memberId: participation.memberId })
        .from(participation)
        .where(
          and(
            eq(participation.cycleId, cycleId),
            inArray(participation.status, segments),
          ),
        );
      return rows.map((r) => r.memberId);
    }
  }
}

// What every message carries, whatever its audience: the subject and body as
// written, in the content format (community-voice plan §3.1), and whether
// replies should come to the writer rather than the community (§5.4).
const written = {
  subject: z.string().trim().min(1, "Write a subject"),
  body: z.string().trim().min(1, "Write a message"),
  repliesToWriter: z.boolean().optional(),
};

export const sendMessageInput = z.discriminatedUnion("scope", [
  z.object({ scope: z.literal("branch"), branchId: z.string().uuid(), ...written }),
  z.object({ scope: z.literal("task_holders"), taskId: z.string().uuid(), ...written }),
  z.object({ scope: z.literal("arrival_window"), start: z.string().min(1), end: z.string().min(1), ...written }),
  z.object({
    scope: z.literal("cycle"),
    cycleId: z.string().uuid(),
    // At least one segment — the sender picks coming and/or maybe (D3).
    segments: z.array(z.enum(["coming", "maybe"])).min(1, "Pick coming, maybe, or both"),
    ...written,
  }),
  z.object({ scope: z.literal("community"), ...written }),
]);
export type SendMessageInput = z.infer<typeof sendMessageInput>;

// Checks the sender's own authority for the requested scope (a real
// 403 if they lack it) and resolves the concrete scopeRef + recipient
// set together, since deriving one basically requires the other
// anyway (e.g. task_holders needs the task row regardless).
async function resolveScopeForSend(
  actor: Member,
  input: SendMessageInput,
): Promise<{ scopeRef: Record<string, unknown>; recipientIds: string[] }> {
  if (input.scope === "branch") {
    const [branchRow] = await db
      .select({ id: branch.id })
      .from(branch)
      .where(and(eq(branch.id, input.branchId), eq(branch.communityId, actor.communityId)));
    if (!branchRow) {
      throw new NotFoundError("Branch not found in your community");
    }
    if (!(await isCoordinationHolder(actor, input.branchId))) {
      throw new ForbiddenError("Only that branch's coordination holder can message it");
    }
    const scopeRef = { branchId: input.branchId };
    const recipientIds = await resolveRecipientMemberIds(actor.communityId, "branch", scopeRef);
    return { scopeRef, recipientIds: recipientIds.filter((id) => id !== actor.id) };
  }

  if (input.scope === "task_holders") {
    const [taskRow] = await db
      .select({ id: task.id, communityId: task.communityId })
      .from(task)
      .where(eq(task.id, input.taskId));
    if (!taskRow || taskRow.communityId !== actor.communityId) {
      throw new NotFoundError("Task not found in your community");
    }
    const [holding] = await db
      .select({ taskId: taskAssignment.taskId })
      .from(taskAssignment)
      .where(
        and(
          eq(taskAssignment.taskId, input.taskId),
          eq(taskAssignment.memberId, actor.id),
          eq(taskAssignment.isShadow, false),
        ),
      );
    if (!holding) {
      throw new ForbiddenError("Only a current holder of this task can message its co-holders");
    }
    const scopeRef = { taskId: input.taskId };
    const recipientIds = await resolveRecipientMemberIds(actor.communityId, "task_holders", scopeRef);
    return { scopeRef, recipientIds: recipientIds.filter((id) => id !== actor.id) };
  }

  if (input.scope === "arrival_window") {
    await requireCycleInitiationEligibility(actor);
    // "Composing that message is naturally done from the view of the
    // cycle it's about" — docs/plans/development-plan.md's Phase 65. Reads
    // the sender's own current view-scope cycle (Member.lastViewedCycleId,
    // falling back to the aggregate) rather than a bare community-wide
    // heuristic.
    const resolution = await resolveViewScopeCycleForMember(actor);
    if (resolution.kind !== "resolved") {
      throw new ConflictError(
        resolution.kind === "ambiguous"
          ? "Scoped to multiple active events — narrow the nav switcher to one event before declaring an arrival window"
          : "No current event to declare an arrival window against",
      );
    }
    const currentCycle = resolution.cycle;
    if (input.end < input.start) {
      throw new ConflictError("End date must be on or after the start date");
    }
    const scopeRef = { cycleId: currentCycle.id, start: input.start, end: input.end };
    const recipientIds = await resolveRecipientMemberIds(actor.communityId, "arrival_window", scopeRef);
    return { scopeRef, recipientIds: recipientIds.filter((id) => id !== actor.id) };
  }

  if (input.scope === "cycle") {
    const [cycleRow] = await db
      .select({ id: cycle.id, communityId: cycle.communityId })
      .from(cycle)
      .where(eq(cycle.id, input.cycleId));
    if (!cycleRow || cycleRow.communityId !== actor.communityId) {
      throw new NotFoundError("Event not found in your community");
    }
    if (!(await isAnnouncementHolderForCycle(actor, input.cycleId))) {
      throw new ForbiddenError("Only that event's announcement-task holder can message its roster");
    }
    const scopeRef = { cycleId: input.cycleId, segments: input.segments };
    const recipientIds = await resolveRecipientMemberIds(actor.communityId, "cycle", scopeRef);
    return { scopeRef, recipientIds: recipientIds.filter((id) => id !== actor.id) };
  }

  // "community"
  await requireAnnouncementTaskHolder(actor);
  const scopeRef = {};
  const recipientIds = await resolveRecipientMemberIds(actor.communityId, "community", scopeRef);
  return { scopeRef, recipientIds: recipientIds.filter((id) => id !== actor.id) };
}

// ── The text ───────────────────────────────────────────────────────────────────
//
// A message is written once, in the content format, and kept as written (§5.3):
// its placeholders are filled in for each person as it is sent and each time it
// is shown, never stored merged.

/** The fields a message to this audience is written in (src/lib/content/fields.ts). */
export function messageFieldKeys(scope: OutboundMessageScope): { subject: FieldKey; body: FieldKey } {
  return scope === "community"
    ? { subject: "announcement.subject", body: "announcement.body" }
    : { subject: "message.subject", body: "message.body" };
}

/** Refuse a subject or body the content format won't take for this audience, naming the line. */
export function checkMessageText(scope: OutboundMessageScope, message: { subject: string; body: string }) {
  const keys = messageFieldKeys(scope);
  checkContent(keys.subject, message.subject);
  checkContent(keys.body, message.body);
}

export type MessageValues = { writer: string; community: string; name?: string };

/** The message as one person reads it in an email: the subject and the text, merged. */
export function renderMessageText(
  scope: OutboundMessageScope,
  message: { subject: string; body: string },
  values: MessageValues,
  opts: { terms?: Readonly<Record<string, string>>; baseUrl?: string } = {},
): { subject: string; text: string; written: WrittenBody } {
  const keys = messageFieldKeys(scope);
  const merged: Record<string, string> = { writer: values.writer, community: values.community };
  if (scope !== "community") merged.name = values.name?.trim() || "there";
  return {
    subject: renderContentText(keys.subject, message.subject, merged, opts),
    text: renderContentText(keys.body, message.body, merged, opts),
    written: { blocks: checkContent(keys.body, message.body), values: merged },
  };
}

/** The community's name and words, as a message names them. */
async function messageVoice(communityId: string) {
  const voice = await getLiveVoice(communityId);
  return { community: voice.communityName, terms: voice.words };
}

/** How a logged message reads for this viewer: written ones rendered, older plain ones as typed. */
export type LoggedMessageText =
  | { format: "plain"; subject: string; body: string }
  | { format: "content"; subject: string; blocks: Block[]; values: Record<string, string>; terms: Record<string, string> };

export function loggedMessageText(
  row: Pick<OutboundMessageRow, "scope" | "subject" | "body" | "format" | "sentBy">,
  ctx: { writer: string; community: string; terms?: Readonly<Record<string, string>>; viewer: Pick<Member, "id" | "name"> },
): LoggedMessageText {
  if (row.format !== "content") return { format: "plain", subject: row.subject, body: row.body };
  const keys = messageFieldKeys(row.scope);
  // The writer sees where each person's name goes; a recipient sees their own.
  const values: Record<string, string> = {
    writer: ctx.writer,
    community: ctx.community,
    name: row.sentBy === ctx.viewer.id ? "(their name)" : ctx.viewer.name,
  };
  const terms = { ...defaultTerms(), ...ctx.terms };
  try {
    const subject = renderContentText(keys.subject, row.subject, values, { terms });
    const parsed = parseContent(row.body, getField(keys.body));
    if (parsed.problems.length > 0) throw new Error("stored text no longer parses");
    return { format: "content", subject, blocks: parsed.blocks, values, terms };
  } catch {
    // Checked when it was sent; if a later change to the field refuses it, show it as typed.
    return { format: "plain", subject: row.subject, body: row.body };
  }
}

// ── Sending ────────────────────────────────────────────────────────────────────
//
// Best-effort, per-recipient — a member with no reachable address, an
// opted-out member, or one failed send never blocks the others, since this
// is a genuine many-recipient batch. The OutboundMessage row itself already
// stands by the time this runs regardless of how delivery goes.
//
// Who is told, and how, is `notify`'s to decide from each member's own choices
// (email on by default, push opt-in): this only says what the message is.
// An announcement and a targeted message are different categories because a
// member may want one and not the other.
//
// One address per member, resolved there by `resolvePrimaryEmail` — never one
// per identity row: a member with two identities used to be mailed twice.
//
// Each email is the text merged for its own recipient: their name where the
// writer put {name}. The push is one text for everyone, the merged subject,
// which is why a subject offers no {name}.
async function deliverToRecipients(
  message: Pick<OutboundMessageRow, "id" | "scope" | "subject" | "body">,
  recipientIds: string[],
  writer: Pick<Member, "id" | "name" | "communityId">,
  repliesToWriter: boolean,
) {
  if (recipientIds.length === 0) return;
  const voice = await messageVoice(writer.communityId);
  const values = { writer: writer.name, community: voice.community };
  const { subject } = renderMessageText(message.scope, message, values, { terms: voice.terms, baseUrl: publicAppUrl() });

  await notify({
    category: messageCategory(message.scope),
    recipientIds,
    push: {
      title: message.scope === "community" ? `Announcement from ${writer.name}` : `Message from ${writer.name}`,
      body: subject,
      // Where the full text is: every recipient can read it in the log there.
      url: "/messages",
      tag: `message:${message.id}`,
    },
    email: ({ address, memberId }) =>
      sendOwedEmail({
        communityId: writer.communityId,
        kind: "member_message",
        memberId,
        address,
        params: { messageId: message.id, repliesToWriter },
      }),
  });
}

const messageCategory = (scope: OutboundMessageScope) => (scope === "community" ? "community_announcement" : "targeted_message");

/** A sent message as one recipient's email, made from the log (src/lib/email/rebuild.ts). */
export async function messageEmailFor(message: OutboundMessageRow, memberId: string, repliesToWriter: boolean) {
  const [voice, people] = await Promise.all([
    messageVoice(message.communityId),
    db.select({ id: member.id, name: member.name }).from(member).where(inArray(member.id, [memberId, message.sentBy])),
  ]);
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name;
  const senderName = nameOf(message.sentBy) ?? voice.community;
  const mine = renderMessageText(
    message.scope,
    message,
    { writer: senderName, community: voice.community, name: nameOf(memberId) },
    { terms: voice.terms, baseUrl: publicAppUrl() },
  );
  return {
    senderName,
    subject: mine.subject,
    body: mine.text,
    written: mine.written,
    category: messageCategory(message.scope),
    replyTo: repliesToWriter ? ((await resolvePrimaryEmail(message.sentBy)) ?? undefined) : undefined,
  } as const;
}

// "Every send resolves its recipient set live at send time... and
// logs itself, per spec's 'all outbound messages get logged either
// way'" — see docs/plans/development-plan.md's Phase 53. The log keeps
// the text as written, never a merge (community-voice plan §5.3).
export async function sendOutboundMessage(actor: Member, rawInput: SendMessageInput) {
  const input = sendMessageInput.parse(rawInput);
  checkMessageText(input.scope, input);
  const { scopeRef, recipientIds } = await resolveScopeForSend(actor, input);

  const [created] = await db
    .insert(outboundMessage)
    .values({
      communityId: actor.communityId,
      sentBy: actor.id,
      scope: input.scope,
      scopeRef,
      subject: input.subject,
      body: input.body,
      format: "content",
    })
    .returning();

  await deliverToRecipients(created, recipientIds, actor, input.repliesToWriter ?? false);

  return created;
}

export type TestSendResult = { outcome: "sent" | "logged"; to: string };

/**
 * The message as it would arrive, sent only to the writer's own address, with
 * their own name merged in (§5.1). Checks the same text and the same authority
 * a real send does, so a test can't be used to mail anything the writer
 * couldn't send. Nothing is logged and nobody else is told.
 */
export async function sendTestMessage(actor: Member, rawInput: SendMessageInput): Promise<TestSendResult> {
  const input = sendMessageInput.parse(rawInput);
  checkMessageText(input.scope, input);
  await resolveScopeForSend(actor, input);
  const to = await resolvePrimaryEmail(actor.id);
  if (!to) throw new ConflictError("You have no email address to send a test to. Add one under Profile → Contact.");
  const voice = await messageVoice(actor.communityId);
  const mine = renderMessageText(
    input.scope,
    input,
    { writer: actor.name, community: voice.community, name: actor.name },
    { terms: voice.terms, baseUrl: publicAppUrl() },
  );
  const outcome = await sendOutboundMessageEmail(to, {
    senderName: actor.name,
    subject: mine.subject,
    body: mine.text,
    written: mine.written,
    category: input.scope === "community" ? "community_announcement" : "targeted_message",
    replyTo: input.repliesToWriter ? to : undefined,
  });
  return { outcome, to };
}

// "An announcement's log visible to everyone... a targeted message's
// log visible only to its sender and recipients" — recomputes each
// targeted row's live audience the same way sending itself does,
// rather than trusting anything stored, since this module never
// stores a roster.
export type LoggedMessage = OutboundMessageRow & { senderName: string };

export async function listOutboundMessagesVisibleTo(actor: Member): Promise<LoggedMessage[]> {
  const rows = (
    await db
      .select({ message: outboundMessage, senderName: member.name })
      .from(outboundMessage)
      .innerJoin(member, eq(member.id, outboundMessage.sentBy))
      .where(eq(outboundMessage.communityId, actor.communityId))
      .orderBy(desc(outboundMessage.sentAt))
  ).map((r) => ({ ...r.message, senderName: r.senderName }));

  const visible: LoggedMessage[] = [];
  for (const row of rows) {
    if (row.sentBy === actor.id || row.scope === "community") {
      visible.push(row);
      continue;
    }
    const recipientIds = await resolveRecipientMemberIds(actor.communityId, row.scope, row.scopeRef);
    if (recipientIds.includes(actor.id)) {
      visible.push(row);
    }
  }
  return visible;
}

/** The log as this viewer reads it: each message rendered for them. */
export async function listMessagesForReading(actor: Member) {
  const [rows, voice] = await Promise.all([listOutboundMessagesVisibleTo(actor), messageVoice(actor.communityId)]);
  return rows.map((row) => ({
    row,
    text: loggedMessageText(row, { writer: row.senderName, community: voice.community, terms: voice.terms, viewer: actor }),
  }));
}

// UI-gating helpers — which scope-specific forms /messages should even
// offer this actor, without duplicating resolveScopeForSend's own
// authority checks.
export async function listMyCoordinatedBranches(actor: Member) {
  const { communityWide, branchIds } = await listCoordinationScopeIds(actor);
  // A community_coordination holder can message any branch, so offer
  // them all rather than none (or, worse, only the one their own
  // community_coordination task happens to sit in — that module has no
  // branch, so there is no single branch to read off).
  if (communityWide) {
    return db
      .select({ id: branch.id, name: branch.name })
      .from(branch)
      .where(eq(branch.communityId, actor.communityId));
  }
  if (branchIds.size === 0) return [];
  return db
    .select({ id: branch.id, name: branch.name })
    .from(branch)
    .where(inArray(branch.id, [...branchIds]));
}

export async function listMyHeldTasksForMessaging(actor: Member) {
  return db
    .select({ id: task.id, title: task.title })
    .from(taskAssignment)
    .innerJoin(task, eq(taskAssignment.taskId, task.id))
    .where(
      and(
        eq(taskAssignment.memberId, actor.id),
        eq(taskAssignment.isShadow, false),
        eq(task.communityId, actor.communityId),
      ),
    )
    .orderBy(task.title);
}
