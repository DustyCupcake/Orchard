import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { contentDocument, contentVersion, type member } from "@/db/schema";
import { resolvePrimaryEmail } from "../contact-methods";
import { defaultChanges, DocumentProblemsError, getPublishedContent } from "../content-documents";
import { defineDocument, sameContent, textField, validateFields, type DocumentContent, type DocumentField, type DocumentSpec } from "../content-documents/spec";
import { getField, type FieldKey } from "../content/fields";
import { defaultEmailWording, EMAIL_KINDS, emailFieldKeys, getEmailKind, type EmailKindId, type EmailWording } from "../email/kinds";

import { sampleValues } from "../email/sample";
import { ConflictError, NotFoundError } from "../errors";
import { publicAppUrl } from "../public-url";
import { PLACEHOLDERS } from "../content/placeholders";

type Member = typeof member.$inferSelect;

// The community's own wording of the platform's emails
// (docs/plans/community-voice-plan.md §4.2, step E3): one content document,
// `email.<kind>`, for each kind a community may rewrite. Any member drafts; a
// holder of `email_wording` ("Wording") publishes. What goes out is the
// published wording while it still passes the kind's rules, else the default in
// src/lib/email/kinds.ts, so an email always goes out.

export const EMAILS_HREF = "/settings?tab=voice#emails";

export const EMAIL_LIMITS = { subject: 200, body: 5000, pushTitle: 120, pushBody: 300 } as const;

/** The kinds a member rewrites, in the groups the Settings list shows them in. */
export const EMAIL_GROUPS: readonly { label: string; kinds: readonly EmailKindId[] }[] = [
  {
    label: "Joining",
    kinds: ["admission_received", "asked_for_more", "interview_invited", "interview_confirmed", "admission_accepted", "support_request", "accompanier_named"],
  },
  { label: "Events", kinds: ["event_opened"] },
  {
    label: "Tasks",
    kinds: ["task_nomination", "nomination_reminder", "task_confirmation_upcoming", "task_confirmation_due", "duty_waiting", "held_task_flagged", "backstop_hard_flag"],
  },
  {
    label: "Concerns about someone holding a task",
    kinds: [
      "objection_round_opened",
      "objection_round_on_you",
      "objection_round_endorsed",
      "objection_round_not_endorsed",
      "objection_round_seated",
      "objection_grants_paused",
      "objection_grants_back_expired",
      "objection_grants_back_lifted",
      "objection_grants_back_settled",
      "objection_to_handle",
      "objection_pause_lifted",
      "objection_pause_expiring",
    ],
  },
];

function wordingField(key: FieldKey, label: string, max: number): DocumentField {
  const text = textField(getField(key), { label });
  return {
    label,
    validate(value) {
      if (typeof value === "string" && !value.trim()) return [{ line: 0, message: `${label} can't be empty` }];
      const problems = text.validate(value);
      if (typeof value === "string" && value.length > max) problems.push({ line: 0, message: `${label} is longer than ${max} characters` });
      return problems;
    },
  };
}

function defineEmail(id: EmailKindId): DocumentSpec {
  const kind = getEmailKind(id);
  const keys = emailFieldKeys(id);
  const label = `The “${kind.label}” email`;
  return defineDocument({
    key: `email.${id}`,
    label,
    permission: "email_wording",
    fields: {
      subject: wordingField(keys.subject, "Subject", EMAIL_LIMITS.subject),
      body: wordingField(keys.body, "Message", EMAIL_LIMITS.body),
      ...(typeof kind.push === "object"
        ? {
            pushTitle: wordingField(keys.pushTitle, "Notification title", EMAIL_LIMITS.pushTitle),
            pushBody: wordingField(keys.pushBody, "Notification text", EMAIL_LIMITS.pushBody),
          }
        : {}),
    },
    defaultContent: () => ({ ...defaultEmailWording(id) }),
    resettable: true,
    whenBroken: {
      title: `${label} is going out in the standard wording, because the community's own no longer works`,
      tag: "wording needs fixing",
    },
    href: `/voice/emails/${id}`,
  });
}

const DOCUMENTS = new Map<string, DocumentSpec>(EMAIL_KINDS.filter((k) => k.rewritable).map((k) => [k.id, defineEmail(k.id as EmailKindId)]));

/** The document holding a kind's own wording, or null for a kind no community may rewrite. */
export function emailDocument(id: string): DocumentSpec | null {
  return DOCUMENTS.get(id) ?? null;
}

/**
 * The community's published wording of a kind, or null when the default goes
 * out: nothing is published, or what is no longer passes the kind's rules (a
 * placeholder that has gone, a section that is new). The publishers and the
 * administrators are told about the second (`whenBroken` above).
 */
export async function getOwnEmailWording(communityId: string, id: EmailKindId): Promise<EmailWording | null> {
  const spec = emailDocument(id);
  if (!spec) return null;
  const content = await getPublishedContent(communityId, spec);
  if (!content || validateFields(spec, content).length > 0) return null;
  return content as unknown as EmailWording;
}

export type EmailWordingRow = {
  id: EmailKindId;
  label: string;
  /** The community's own wording is published. */
  own: boolean;
  /** …but it no longer works, so the standard goes out. */
  broken: boolean;
  /** …and the standard wording has changed since. */
  standardChanged: boolean;
  /** The draft differs from what goes out. */
  waiting: boolean;
};

/** Where each email stands, for the Settings list: one query for all of them. */
export async function listEmailWordings(actor: Member): Promise<Map<EmailKindId, EmailWordingRow>> {
  const keys = [...DOCUMENTS.values()].map((d) => d.key);
  const rows = await db
    .select({
      key: contentDocument.key,
      draft: contentDocument.draft,
      live: contentVersion.content,
      kind: contentVersion.kind,
      was: contentVersion.defaultContent,
    })
    .from(contentDocument)
    .leftJoin(contentVersion, eq(contentVersion.id, contentDocument.liveVersionId))
    .where(and(eq(contentDocument.communityId, actor.communityId), inArray(contentDocument.key, keys)));
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const out = new Map<EmailKindId, EmailWordingRow>();
  for (const [id, spec] of DOCUMENTS) {
    const row = byKey.get(spec.key);
    const standard = spec.defaultContent();
    const whole = (c: DocumentContent) => ({ ...standard, ...c });
    const own = row?.live && row.kind === "published" && !sameContent(whole(row.live), standard) ? whole(row.live) : null;
    out.set(id as EmailKindId, {
      id: id as EmailKindId,
      label: getEmailKind(id as EmailKindId).label,
      own: own !== null,
      broken: own !== null && validateFields(spec, own).length > 0,
      standardChanged: own !== null && Boolean(row?.was) && defaultChanges(spec, row!.was!).length > 0,
      waiting: row ? !sameContent(whole(row.draft), row.live ? whole(row.live) : standard) : false,
    });
  }
  return out;
}

/**
 * Send what is typed to the person typing it, at their own address and nobody
 * else's, with sample details. Its links go to their dashboard: a sample of
 * somebody's private link has nowhere to lead.
 */
export async function sendTestEmailWording(actor: Member, id: string, content: DocumentContent, sections: readonly string[]) {
  const spec = emailDocument(id);
  if (!spec) throw new NotFoundError("The wording of that email can't be changed");
  const problems = validateFields(spec, content);
  if (problems.length > 0) throw new DocumentProblemsError(problems);
  const to = await resolvePrimaryEmail(actor.id);
  if (!to) throw new ConflictError("You have no email address to send a test to. Add one under Profile → Contact.");
  const kind = id as EmailKindId;
  const baseUrl = publicAppUrl();
  // Without the community's name, which the mailer fills in.
  const samples = Object.entries(sampleValues(kind, { communityName: "", baseUrl })).filter(([key]) => key !== "community");
  const values = Object.fromEntries(
    samples.map(([key, value]) => [key, PLACEHOLDERS.get(key)?.type === "link" ? `${baseUrl}/dashboard` : value]),
  );
  // Loaded here because the mailer reads the wording above when it sends.
  const { sendEmailOfKind } = await import("../mailer");
  const outcome = await sendEmailOfKind(to, kind, values, {
    wording: content as unknown as EmailWording,
    sections: (getEmailKind(kind).sections ?? []).map((s) => s.name).filter((n) => sections.includes(n)),
    name: actor.name,
    logFallback: `test of the ${kind} wording for ${to}`,
  });
  return { to, outcome };
}
