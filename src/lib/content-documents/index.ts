import { and, desc, eq, inArray, max } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { contentDocument, contentVersion, member, task } from "@/db/schema";
import { AppError, ConflictError, ForbiddenError, NotFoundError } from "../errors";
import { isModuleOpenToEveryone, listGrantingTaskIdsForScope, listHoldersByTaskId } from "../permissions";
import { isAdmin } from "../settings/admins";
import { recordSettingChanges } from "../settings/history";
import { holdsAnyTask, isSharedByOpennessFor } from "./access";
import type { NeedsAction } from "../needs-action";
import {
  publishingProblems,
  sameContent,
  validateFields,
  type DocumentContent,
  type DocumentProblem,
  type DocumentSpec,
} from "./spec";
import { listRegisteredDocumentSpecs } from "./registry";

type Member = typeof member.$inferSelect;

// Drafting, publishing and versions for everything the community keeps and
// speaks with (docs/plans/community-voice-plan.md §3.10; public-site plan §4.4
// and §6). The rules, the same for the site, an email's wording and the voice:
//
// - Saving changes the draft only. Nothing a member drafts reaches a page or an
//   inbox until somebody who may publish publishes it.
// - A save names the draft revision it started from and the fields it changed,
//   and is refused only for a field somebody else changed meanwhile.
// - Each publish is a numbered, immutable version with the publisher's name.
//   Restoring one copies it into the draft; it goes out when that is published.
// - A resettable document (an email) can be reset to the code's default, which
//   publishes the default as a version, so the history shows it.
// - Every publish, restore and reset is in the settings history.

export type { DocumentSpec, DocumentContent, DocumentProblem } from "./spec";
export { defineDocument, documentSpecFor, textField, sameContent, validateFields } from "./spec";

/** Some fields were refused. Each problem names its field and, for text, its line. */
export class DocumentProblemsError extends AppError {
  problems: DocumentProblem[];
  constructor(problems: DocumentProblem[]) {
    super(
      problems
        .map((p) => (p.line > 0 ? `${p.label}, line ${p.line}: ${p.message}` : `${p.label}: ${p.message}`))
        .join(". ")
        .replace(/\.\.+/g, "."),
    );
    this.problems = problems;
  }
}

/** Somebody else changed a field this save also changed. Their version is here to compare. */
export class DraftConflictError extends ConflictError {
  conflicts: { field: string; label: string; theirs: unknown }[];
  changedBy: string | null;
  constructor(spec: DocumentSpec, conflicts: { field: string; theirs: unknown }[], changedBy: string | null) {
    const labels = conflicts.map((c) => spec.fields[c.field].label);
    super(
      `${changedBy ?? "Somebody"} changed ${listWords(labels)} while you were editing. ` +
        `Your changes to ${labels.length === 1 ? "it" : "them"} were not saved; compare with theirs and save again.`,
    );
    this.conflicts = conflicts.map((c) => ({ ...c, label: spec.fields[c.field].label }));
    this.changedBy = changedBy;
  }
}

export type DocumentView = {
  key: string;
  label: string;
  /** Every field the spec has, the draft's value or the default's. */
  draft: DocumentContent;
  revision: number;
  fieldRevisions: Record<string, number>;
  updatedBy: string | null;
  updatedAt: Date | null;
  live: VersionSummary | null;
  /** The draft differs from what goes out (the live version, or the default while there is none). */
  changesWaiting: boolean;
  /** What would stop the draft being published as it is. */
  problems: DocumentProblem[];
  mayDraft: boolean;
  mayPublish: boolean;
};

export type VersionSummary = {
  id: string;
  number: number;
  kind: "published" | "reset";
  publishedAt: Date;
  publishedBy: string;
  note: string | null;
};

// ───────────────────────────── who may do what ─────────────────────────────

/** Publish, restore and reset: holders of the spec's permission, everyone if it is open, administrators if the spec says so. */
export async function mayPublishDocument(actor: Member, spec: DocumentSpec): Promise<boolean> {
  if (spec.permission) {
    if (await isModuleOpenToEveryone(actor.communityId, spec.permission)) return true;
    const taskIds = await listGrantingTaskIdsForScope(actor.communityId, spec.permission, null);
    if (await holdsAnyTask(actor, taskIds)) return true;
  }
  return Boolean(spec.adminsMayPublish) && (await isAdmin(actor));
}

async function mayDraft(actor: Member, spec: DocumentSpec): Promise<boolean> {
  return spec.mayDraft ? spec.mayDraft(actor) : true;
}

async function requirePublisher(actor: Member, spec: DocumentSpec) {
  if (!(await mayPublishDocument(actor, spec))) {
    throw new ForbiddenError(`You can't publish ${lowerFirst(spec.label)}`);
  }
}

/**
 * Who can publish a document, for its editor to say (public-site plan §6):
 * everyone, or the tasks carrying its permission and who holds each. With no
 * task and the permission not open, nobody can (or, for the voice, only the
 * administrators), and the editor says so plainly.
 */
export async function describePublishers(communityId: string, spec: DocumentSpec) {
  if (!spec.permission) return { open: false as const, tasks: [] };
  if (await isModuleOpenToEveryone(communityId, spec.permission)) return { open: true as const, tasks: [] };
  const taskIds = await listGrantingTaskIdsForScope(communityId, spec.permission, null);
  if (taskIds.length === 0) return { open: false as const, tasks: [] };
  const [rows, holders] = await Promise.all([
    db.select({ id: task.id, title: task.title }).from(task).where(inArray(task.id, taskIds)),
    listHoldersByTaskId(taskIds),
  ]);
  return {
    open: false as const,
    tasks: rows.map((t) => ({ id: t.id, title: t.title, holders: (holders.get(t.id) ?? []).map((h) => h.name) })),
  };
}

// ───────────────────────────────── reading ─────────────────────────────────

/** What goes out: the live version's content, or null if nothing has been published (an email then uses its default). */
export async function getPublishedContent(communityId: string, spec: DocumentSpec): Promise<DocumentContent | null> {
  const [row] = await db
    .select({ content: contentVersion.content, kind: contentVersion.kind })
    .from(contentDocument)
    .innerJoin(contentVersion, eq(contentVersion.id, contentDocument.liveVersionId))
    .where(and(eq(contentDocument.communityId, communityId), eq(contentDocument.key, spec.key)));
  if (!row) return null;
  // A community that went back to the default follows it when it changes.
  return row.kind === "reset" ? spec.defaultContent() : complete(spec, row.content);
}

/** The draft for the editor, with what is live, whether changes are waiting, and what this member may do. */
export async function getDocument(actor: Member, spec: DocumentSpec): Promise<DocumentView> {
  const [row] = await db
    .select()
    .from(contentDocument)
    .where(and(eq(contentDocument.communityId, actor.communityId), eq(contentDocument.key, spec.key)));
  const [live, updatedBy, canDraft, canPublish] = await Promise.all([
    row?.liveVersionId ? versionSummary(row.liveVersionId) : null,
    row?.draftUpdatedBy ? memberName(row.draftUpdatedBy) : null,
    mayDraft(actor, spec),
    mayPublishDocument(actor, spec),
  ]);
  const baseline = await startingContent(spec, actor.communityId);
  const liveContent = live ? await versionContent(spec, live.id) : null;
  const stored = row ? complete(spec, row.draft) : baseline;
  const changesWaiting = !sameContent(stored, liveContent ?? baseline);
  // Back on the default with nothing drafted since: the draft is the default as
  // it is now, not as it was when they went back to it.
  const draft = live?.kind === "reset" && !changesWaiting ? spec.defaultContent() : stored;
  return {
    key: spec.key,
    label: spec.label,
    draft,
    revision: row?.draftRevision ?? 0,
    fieldRevisions: row?.fieldRevisions ?? {},
    updatedBy: row ? updatedBy : null,
    updatedAt: row?.draftUpdatedAt ?? null,
    live,
    changesWaiting,
    problems: publishingProblems(spec, draft),
    mayDraft: canDraft,
    mayPublish: canPublish,
  };
}

/** Every version, newest first, marking the live one. Readable by any member, like the history. */
export async function listVersions(actor: Member, spec: DocumentSpec): Promise<(VersionSummary & { isLive: boolean })[]> {
  const [doc] = await db
    .select({ id: contentDocument.id, liveVersionId: contentDocument.liveVersionId })
    .from(contentDocument)
    .where(and(eq(contentDocument.communityId, actor.communityId), eq(contentDocument.key, spec.key)));
  if (!doc) return [];
  const rows = await db
    .select({
      id: contentVersion.id,
      number: contentVersion.number,
      kind: contentVersion.kind,
      publishedAt: contentVersion.publishedAt,
      publishedBy: member.name,
      note: contentVersion.note,
    })
    .from(contentVersion)
    .innerJoin(member, eq(member.id, contentVersion.publishedBy))
    .where(eq(contentVersion.documentId, doc.id))
    .orderBy(desc(contentVersion.number));
  return rows.map((r) => ({ ...r, isLive: r.id === doc.liveVersionId }));
}

/** One version's content, for looking at it. Any member may, like the versions list. */
export async function getVersionContent(actor: Member, spec: DocumentSpec, versionId: string): Promise<(VersionSummary & { content: DocumentContent }) | null> {
  const [row] = await db
    .select({ id: contentVersion.id })
    .from(contentVersion)
    .innerJoin(contentDocument, eq(contentDocument.id, contentVersion.documentId))
    .where(and(eq(contentVersion.id, versionId), eq(contentDocument.communityId, actor.communityId), eq(contentDocument.key, spec.key)));
  if (!row) return null;
  const [summary, content] = await Promise.all([versionSummary(row.id), versionContent(spec, row.id)]);
  return summary && content ? { ...summary, content } : null;
}

/**
 * How the code's default (or what it suggests for this community) has changed
 * since the community published its own version over it: each field that differs, as it was then and as it is now.
 * Empty when it hasn't, when the default is what goes out, and when the version
 * is from before the default was recorded.
 */
export async function defaultChangesSincePublished(
  communityId: string,
  spec: DocumentSpec,
): Promise<{ field: string; label: string; was: unknown; is: unknown }[]> {
  if (!spec.resettable && !spec.suggested) return [];
  const [row] = await db
    .select({ kind: contentVersion.kind, was: contentVersion.defaultContent })
    .from(contentDocument)
    .innerJoin(contentVersion, eq(contentVersion.id, contentDocument.liveVersionId))
    .where(and(eq(contentDocument.communityId, communityId), eq(contentDocument.key, spec.key)));
  if (!row?.was || row.kind === "reset") return [];
  return defaultChanges(spec, row.was, (await codeContent(spec, communityId)) ?? undefined);
}

export function defaultChanges(spec: DocumentSpec, was: DocumentContent, now: DocumentContent = spec.defaultContent()) {
  return Object.entries(spec.fields)
    .filter(([field]) => field in was && !sameContent(was[field], now[field]))
    .map(([field, f]) => ({ field, label: f.label, was: was[field], is: now[field] }));
}

// ───────────────────────────────── writing ─────────────────────────────────

/**
 * Change fields of the draft. `baseRevision` is the revision the editor
 * started from (0 for a document nobody has saved). A field somebody else
 * changed since then is a conflict, unless they changed it to exactly this.
 * Nothing is saved if any field is refused or in conflict.
 */
export async function saveDraft(
  actor: Member,
  spec: DocumentSpec,
  input: { baseRevision: number; changes: DocumentContent },
): Promise<{ revision: number; changed: string[] }> {
  if (!(await mayDraft(actor, spec))) throw new ForbiddenError(`You can't change ${lowerFirst(spec.label)}`);
  const problems = validateFields(spec, input.changes);
  if (problems.length > 0) throw new DocumentProblemsError(problems);
  if (!Number.isInteger(input.baseRevision) || input.baseRevision < 0) throw new AppError("That isn't a draft revision");

  return db.transaction(async (tx) => {
    const doc = await lockDocument(tx, actor, spec);
    if (input.baseRevision > doc.draftRevision) throw new AppError("That isn't a draft revision");
    const current = complete(spec, doc.draft);

    const conflicts = Object.entries(input.changes)
      .filter(([field, value]) => (doc.fieldRevisions[field] ?? 0) > input.baseRevision && !sameContent(current[field], value))
      .map(([field]) => ({ field, theirs: current[field] }));
    if (conflicts.length > 0) {
      const who = doc.draftUpdatedBy && doc.draftUpdatedBy !== actor.id ? await memberName(doc.draftUpdatedBy, tx) : null;
      throw new DraftConflictError(spec, conflicts, who);
    }

    return applyToDraft(tx, actor, doc, current, input.changes);
  });
}

/**
 * Publish the draft as the next version. `revision` is the draft revision the
 * publisher looked at: if it has changed since, they are publishing something
 * they haven't seen, and are refused. The whole draft is checked again, since
 * the rules can have changed since it was saved. Publishing what is already
 * live is refused, except to keep it after the code's default changed: the new
 * version is then the community's answer to the new default.
 */
export async function publishDocument(
  actor: Member,
  spec: DocumentSpec,
  input: { revision: number; note?: string | null },
): Promise<VersionSummary> {
  await requirePublisher(actor, spec);
  const note = cleanNote(input.note);
  const standard = await codeContent(spec, actor.communityId);
  return db.transaction(async (tx) => {
    const doc = await lockDocument(tx, actor, spec);
    if (input.revision !== doc.draftRevision) {
      const who = doc.draftUpdatedBy ? await memberName(doc.draftUpdatedBy, tx) : null;
      throw new ConflictError(
        `${who ?? "Somebody"} changed the draft since you looked at it. Look at it again before publishing.`,
      );
    }
    const content = complete(spec, doc.draft);
    const problems = publishingProblems(spec, content);
    if (problems.length > 0) throw new DocumentProblemsError(problems);

    const live = doc.liveVersionId ? await lockedVersion(tx, doc.liveVersionId) : null;
    const defaultMoved = Boolean(live?.defaultContent) && defaultChanges(spec, live!.defaultContent!, standard ?? undefined).length > 0;
    if (live && sameContent(complete(spec, live.content), content) && !(defaultMoved && live.kind === "published")) {
      throw new ConflictError(`Nothing has changed since version ${live.number}, which is what is published`);
    }
    return insertVersion(tx, actor, spec, doc, { content, kind: "published", note, previous: live?.number ?? null, standard });
  });
}

/**
 * Copy an earlier version into the draft. It doesn't go out until the draft
 * is published. Anything drafted since is replaced, field by field, and an
 * editor still open on a replaced field gets a conflict when they save.
 */
export async function restoreVersion(actor: Member, spec: DocumentSpec, versionId: string): Promise<{ revision: number }> {
  await requirePublisher(actor, spec);
  return db.transaction(async (tx) => {
    const doc = await lockDocument(tx, actor, spec);
    const [version] = await tx
      .select()
      .from(contentVersion)
      .where(and(eq(contentVersion.id, versionId), eq(contentVersion.documentId, doc.id)));
    if (!version) throw new NotFoundError("There is no such version");
    const current = complete(spec, doc.draft);
    const { revision } = await applyToDraft(tx, actor, doc, current, complete(spec, version.content));
    await recordSettingChanges(tx, {
      actor,
      entity: "content_document",
      action: "restored",
      entityId: doc.id,
      entityLabel: spec.label,
      current: { restoredVersion: null },
      changes: { restoredVersion: version.number },
    });
    return { revision };
  });
}

/**
 * Publish the code's default as a new version, and make it the draft too,
 * replacing whatever was drafted. For a document whose default is meant to go
 * out (an email), never the site.
 */
export async function resetToDefault(
  actor: Member,
  spec: DocumentSpec,
  input: { note?: string | null } = {},
): Promise<VersionSummary> {
  if (!spec.resettable) throw new AppError(`${spec.label} has no default to go back to`);
  await requirePublisher(actor, spec);
  const note = cleanNote(input.note);
  return db.transaction(async (tx) => {
    const doc = await lockDocument(tx, actor, spec);
    const content = spec.defaultContent();
    const live = doc.liveVersionId ? await lockedVersion(tx, doc.liveVersionId) : null;
    if (!live || live.kind === "reset" || sameContent(complete(spec, live.content), content)) {
      throw new ConflictError(`${spec.label} already goes out as the default`);
    }
    const fresh = await applyToDraft(tx, actor, doc, complete(spec, doc.draft), content);
    return insertVersion(tx, actor, spec, { ...doc, draftRevision: fresh.revision }, {
      content,
      kind: "reset",
      note,
      previous: live.number,
      standard: content,
    });
  });
}

/**
 * Take something out of a document everywhere it has ever been: the draft and
 * every version, the live one included. This is the one exception to
 * versions never changing, and it is for removing what must not stay, such as
 * a photo whose subject withdrew consent (public-site plan §5.4). `transform`
 * returns the content without it; a version it leaves the same is untouched.
 * The history records that it happened and `reason`, never what was removed.
 */
export async function redactDocument(
  actor: Member,
  spec: DocumentSpec,
  input: { transform: (content: DocumentContent) => DocumentContent; reason: string },
): Promise<{ draftChanged: boolean; versionsChanged: number }> {
  await requirePublisher(actor, spec);
  return db.transaction(async (tx) => {
    const doc = await lockDocument(tx, actor, spec);
    const current = complete(spec, doc.draft);
    const { changed } = await applyToDraft(tx, actor, doc, current, complete(spec, input.transform(current)));
    const versions = await tx.select().from(contentVersion).where(eq(contentVersion.documentId, doc.id));
    let versionsChanged = 0;
    for (const v of versions) {
      const next = input.transform(v.content);
      if (sameContent(next, v.content)) continue;
      await tx.update(contentVersion).set({ content: next }).where(eq(contentVersion.id, v.id));
      versionsChanged++;
    }
    if (changed.length > 0 || versionsChanged > 0) {
      await recordSettingChanges(tx, {
        actor,
        entity: "content_document",
        action: "redacted",
        entityId: doc.id,
        entityLabel: spec.label,
        current: { redaction: null },
        changes: { redaction: input.reason },
      });
    }
    return { draftChanged: changed.length > 0, versionsChanged };
  });
}

// ─────────────────────────── changes waiting ───────────────────────────

export type ContentDocumentNeedsAction = {
  key: string;
  label: string;
  href: string;
  /** For an item that isn't a waiting draft (the site's pages' address): its own line and tag. */
  title?: string;
  tag?: string;
};

/**
 * "The public site has changes waiting": one item per document whose draft
 * differs from what goes out, for whoever may publish it. Split like every
 * other list (src/lib/needs-action.ts): it is the member's own chore when they
 * hold the permission or are an administrator the spec names, and shared when
 * they only may because the permission is open to everyone.
 */
export async function listContentDocumentNeedsAction(actor: Member): Promise<NeedsAction<ContentDocumentNeedsAction>> {
  const specs = listRegisteredDocumentSpecs();
  const result: NeedsAction<ContentDocumentNeedsAction> = { personal: [], shared: [] };
  if (specs.length === 0) return result;

  const rows = await db
    .select()
    .from(contentDocument)
    .where(and(eq(contentDocument.communityId, actor.communityId), inArray(contentDocument.key, specs.map((s) => s.key))));
  if (rows.length === 0) return result;
  const liveIds = rows.map((r) => r.liveVersionId).filter((id): id is string => id !== null);
  const liveRows = liveIds.length
    ? await db
        .select({ id: contentVersion.id, content: contentVersion.content, kind: contentVersion.kind })
        .from(contentVersion)
        .where(inArray(contentVersion.id, liveIds))
    : [];
  const liveById = new Map(liveRows.map((v) => [v.id, v]));

  for (const row of rows) {
    const spec = specs.find((s) => s.key === row.key)!;
    const live = row.liveVersionId ? liveById.get(row.liveVersionId) : undefined;
    const waiting = !sameContent(
      complete(spec, row.draft),
      live ? complete(spec, live.content) : await startingContent(spec, actor.communityId),
    );
    const broken =
      spec.whenBroken && live?.kind === "published" && validateFields(spec, complete(spec, live.content)).length > 0 ? spec.whenBroken : null;
    if (!waiting && !broken) continue;
    if (!(await mayPublishDocument(actor, spec))) {
      // Nobody may hold the permission, and then nobody would hear that the
      // community's own words have stopped going out: an administrator does.
      if (broken && (await isAdmin(actor))) result.personal.push({ key: spec.key, label: spec.label, href: spec.href, ...broken });
      continue;
    }
    const item = { key: spec.key, label: spec.label, href: spec.href, ...(broken ?? {}) };
    if (await isSharedByOpennessFor(actor, spec)) result.shared.push(item);
    else result.personal.push(item);
  }
  return result;
}

// ─────────────────────────────── internals ───────────────────────────────

type DocumentRow = typeof contentDocument.$inferSelect;

/** What a document is before it is first published: the spec's `inEffect` for this community, or its default. */
async function startingContent(spec: DocumentSpec, communityId: string): Promise<DocumentContent> {
  return spec.inEffect ? complete(spec, await spec.inEffect(communityId)) : spec.defaultContent();
}

/** The code's own text to record with a version and compare later: what it suggests, or a resettable document's default. */
async function codeContent(spec: DocumentSpec, communityId: string): Promise<DocumentContent | null> {
  if (spec.suggested) return complete(spec, await spec.suggested(communityId));
  return spec.resettable ? spec.defaultContent() : null;
}

/** Every field of the spec, from the stored content where it has one and the default where not. Unknown stored fields are dropped. */
function complete(spec: DocumentSpec, stored: DocumentContent): DocumentContent {
  const defaults = spec.defaultContent();
  const out: DocumentContent = {};
  for (const field of Object.keys(spec.fields)) {
    out[field] = field in stored ? stored[field] : defaults[field];
  }
  return out;
}

/** The document's row, locked for this transaction, made from the default if this is its first change. */
async function lockDocument(tx: Tx, actor: Member, spec: DocumentSpec): Promise<DocumentRow> {
  await tx
    .insert(contentDocument)
    .values({
      communityId: actor.communityId,
      key: spec.key,
      draft: await startingContent(spec, actor.communityId),
      draftUpdatedBy: actor.id,
    })
    .onConflictDoNothing();
  const [row] = await tx
    .select()
    .from(contentDocument)
    .where(and(eq(contentDocument.communityId, actor.communityId), eq(contentDocument.key, spec.key)))
    .for("update");
  return row;
}

/** Write the fields that actually differ, each with the new revision. Nothing differing changes nothing. */
async function applyToDraft(
  tx: Tx,
  actor: Member,
  doc: DocumentRow,
  current: DocumentContent,
  changes: DocumentContent,
): Promise<{ revision: number; changed: string[] }> {
  const changed = Object.keys(changes).filter((f) => !sameContent(current[f], changes[f]));
  if (changed.length === 0) return { revision: doc.draftRevision, changed };
  const revision = doc.draftRevision + 1;
  const fieldRevisions = { ...doc.fieldRevisions };
  const draft = { ...current };
  for (const f of changed) {
    draft[f] = changes[f];
    fieldRevisions[f] = revision;
  }
  await tx
    .update(contentDocument)
    .set({ draft, draftRevision: revision, fieldRevisions, draftUpdatedBy: actor.id, draftUpdatedAt: new Date() })
    .where(eq(contentDocument.id, doc.id));
  return { revision, changed };
}

async function insertVersion(
  tx: Tx,
  actor: Member,
  spec: DocumentSpec,
  doc: DocumentRow,
  v: { content: DocumentContent; kind: "published" | "reset"; note: string | null; previous: number | null; standard: DocumentContent | null },
): Promise<VersionSummary> {
  const [{ last }] = await tx
    .select({ last: max(contentVersion.number) })
    .from(contentVersion)
    .where(eq(contentVersion.documentId, doc.id));
  const number = (last ?? 0) + 1;
  const [version] = await tx
    .insert(contentVersion)
    .values({
      documentId: doc.id,
      communityId: actor.communityId,
      content: v.content,
      number,
      kind: v.kind,
      publishedBy: actor.id,
      note: v.note,
      defaultContent: v.standard,
    })
    .returning();
  await tx.update(contentDocument).set({ liveVersionId: version.id }).where(eq(contentDocument.id, doc.id));
  if (spec.onPublished) await spec.onPublished(tx, actor.communityId, v.content);
  await recordSettingChanges(tx, {
    actor,
    entity: "content_document",
    action: v.kind,
    entityId: doc.id,
    entityLabel: spec.label,
    current: { publishedVersion: v.previous, publishNote: null },
    changes: { publishedVersion: number, publishNote: v.note ?? undefined },
  });
  return {
    id: version.id,
    number,
    kind: v.kind,
    publishedAt: version.publishedAt,
    publishedBy: actor.name,
    note: v.note,
  };
}

async function lockedVersion(tx: Tx, id: string) {
  const [v] = await tx.select().from(contentVersion).where(eq(contentVersion.id, id));
  return v;
}

async function versionSummary(id: string): Promise<VersionSummary | null> {
  const [v] = await db
    .select({
      id: contentVersion.id,
      number: contentVersion.number,
      kind: contentVersion.kind,
      publishedAt: contentVersion.publishedAt,
      publishedBy: member.name,
      note: contentVersion.note,
    })
    .from(contentVersion)
    .innerJoin(member, eq(member.id, contentVersion.publishedBy))
    .where(eq(contentVersion.id, id));
  return v ?? null;
}

async function versionContent(spec: DocumentSpec, id: string): Promise<DocumentContent | null> {
  const [v] = await db.select({ content: contentVersion.content }).from(contentVersion).where(eq(contentVersion.id, id));
  return v ? complete(spec, v.content) : null;
}

async function memberName(id: string, executor: typeof db | Tx = db): Promise<string | null> {
  const [m] = await executor.select({ name: member.name }).from(member).where(eq(member.id, id));
  return m?.name ?? null;
}

const NOTE_MAX = 500;

function cleanNote(note: string | null | undefined): string | null {
  const trimmed = (note ?? "").trim();
  if (!trimmed) return null;
  if (trimmed.length > NOTE_MAX) throw new AppError(`Keep the note under ${NOTE_MAX} characters`);
  return trimmed;
}

function listWords(words: string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

function lowerFirst(s: string): string {
  return s.charAt(0).toLowerCase() + s.slice(1);
}
