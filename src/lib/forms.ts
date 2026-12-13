import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db, type DbOrTx } from "@/db";
import { community, cycle, form, formResponse, profileQuestion, task, taskAssignment } from "@/db/schema";
import { FORM_AUDIENCES, type FormAudience } from "@/db/schema/form";
import type { member as memberTable } from "@/db/schema";
import { AppError, ConflictError, ForbiddenError, NotFoundError } from "./errors";
import {
  RESPONSE_TYPES,
  TEXT_VALIDATIONS,
  isBlankValue,
  isChoiceType,
  choiceValuesFromFormData,
  toFieldShape,
  validateFieldValue,
  type FieldShape,
} from "./field-shape";
import { isModuleOpenToEveryone, listGrantingTaskIds } from "./permissions";
import { recordSettingChanges } from "./settings/history";
import { holdsGrants } from "./grant-pause";

type Member = typeof memberTable.$inferSelect;

// One definition of a question's answer shape, shared with
// ProfileQuestion — see src/lib/field-shape.ts. Forms get the full set
// of six (they previously had three, and no `date` at all, despite
// FormBuilder and ProfileQuestionEditor already sharing one editor).
const responseTypes = RESPONSE_TYPES;

// isNameField/isEmailField: a Form stays a generic, Recruitment-
// unaware primitive (docs/spec.md's Forms — "the mechanism doesn't
// care which [module uses it]"), but any consumer that eventually
// needs to turn a submission into a real person — Recruitment's own
// applicant→Member conversion (docs/plans/development-plan.md's Phase 48)
// is the first, not the only plausible one — needs the form itself to
// say which of its own opaque fields hold that person's name and
// email, since a Form's fields are otherwise opaque to the platform
// (spec's own test in this same section). At most one of each per
// Form, enforced below alongside the existing per-field checks.
//
// mapsToProfileQuestionId: the same "a Form field can name what it
// means to the rest of the platform" exception, generalized past just
// name/email. Spec's own ProfileQuestion section frames `surfaces` as
// open-ended ("application, onboarding, wherever") but notes
// "application" was never actually built as a surfaces consumer —
// Recruitment's application intake was built on Forms instead (a
// genuinely different mechanism, per spec's Forms/Question
// distinction: a Form's fields are submitted together as one opaque
// bundle, a Question is always independently answerable). Rather than
// retrofitting Forms into ProfileQuestion's own surfacing mechanism, a
// tagged field lets a submitted answer seed a real ProfileAnswer at
// whatever point the submission turns into a Member — see
// src/lib/recruitment/decisions.ts's maybeConvertApplicantToMember —
// so the same fact (pronouns, an emergency contact) doesn't have to be
// typed twice by someone who already gave it on their application.
// Restricted to once_ever-scope questions only: conversion happens
// before the new Member has any declared cycle to stamp a per_cycle/
// phase answer against, so there's no real cadence for those to mean
// anything here (see resolveLinkedFields below).
const formFieldInput = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  responseType: z.enum(responseTypes),
  options: z.array(z.string().min(1)).optional(),
  // The field-shape flags, same set and same meaning as
  // ProfileQuestion's columns — read through field-shape.ts's
  // toFieldShape wherever a field is rendered or validated.
  multiline: z.boolean().optional(),
  validation: z.enum(TEXT_VALIDATIONS).optional(),
  allowOther: z.boolean().optional(),
  min: z.number().int().nullable().optional(),
  max: z.number().int().nullable().optional(),
  step: z.number().int().nullable().optional(),
  required: z.boolean().optional(),
  // One optional line under the question. The form's own, even on a linked
  // field: the builder pre-fills it from the profile question when the link
  // is made, and the author can reword it from there.
  helpText: z.string().trim().max(500).optional(),
  isNameField: z.boolean().optional(),
  isEmailField: z.boolean().optional(),
  isLanguageField: z.boolean().optional(),
  mapsToProfileQuestionId: z.string().uuid().optional(),
});
export type FormField = z.infer<typeof formFieldInput>;

// A stored field — possibly one written before any of the above flags
// existed, and always missing the ones that don't apply to it — read
// into a complete shape. Every Form renderer and validator goes through
// this rather than reaching into the raw jsonb entry, which is what
// keeps a Form field and a ProfileQuestion row honestly the same thing.
export function formFieldShape(field: FormField): FieldShape {
  return toFieldShape(field);
}

// The submitted form's fields read back out of a FormData into the
// values blob a FormResponse stores. Extracted here rather than in each
// page's action because the rules are field-shape rules, not page rules:
// a multi_choice needs getAll rather than get, and a choice field with
// an escape hatch has to reconcile its ticked options against the
// sibling text input. /apply and /feedback previously each had their own
// near-identical copy of a version that only knew the first of those two
// cases, so adding a type here would have meant remembering two places —
// and forgetting one is a silent data bug rather than a visible failure.
//
// The free text only counts when the option list doesn't already cover
// what was typed, so someone who ticks a real option *and* leaves text
// in the "other" box gets the option they actually chose.
export function formValuesFromFormData(
  fields: FormField[],
  formData: FormData,
  namePrefix = "field_",
): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const f of fields) {
    const name = `${namePrefix}${f.key}`;
    if (isChoiceType(f.responseType)) {
      const shape = formFieldShape(f);
      // The same reader the single-field path uses, so a Form response and a
      // ProfileQuestion answer cannot disagree about the escape hatch — and
      // in particular cannot disagree about whether the marker gates the
      // text. See field-shape.ts's choiceValuesFromFormData.
      const read = choiceValuesFromFormData(shape, formData, name);
      if (f.responseType === "multi_choice") {
        values[f.key] = read;
      } else {
        // A single choice is one value; a ticked option outranks any text.
        values[f.key] = read[0] ?? "";
      }
      continue;
    }
    values[f.key] = String(formData.get(name) ?? "");
  }
  return values;
}

// isLanguageField: the same "a Form field can name what it means to the
// rest of the platform" exception as isNameField/isEmailField, for the
// third thing an applicant→Member conversion can genuinely produce.
//
// Name and email already seed a Member row directly. Languages couldn't,
// because `member_language` is a *repeatable* table and a Form's one
// opaque field value isn't a typed list — so the only way an applicant's
// answer could reach it was through a ProfileQuestion, and the starter
// set's "Languages you speak" is a free-text blob that stays a blob. The
// tagged field is what makes the structured rows reachable at all: the
// value is split on commas/newlines, and each part becomes a
// MemberLanguage at `conversational` (the schema default, and the one
// level that claims nothing — a level the applicant didn't state is not
// one this should invent).
//
// At most one per Form, like the other two, and enforced by the same
// helper so a community can't end up with two fields racing to write the
// same table.
function tooManyTaggedFields(fields: FormField[], tag: "isNameField" | "isEmailField" | "isLanguageField") {
  return fields.filter((f) => f[tag]).length > 1;
}

function duplicateMappedProfileQuestion(fields: FormField[]) {
  const mapped = fields.map((f) => f.mapsToProfileQuestionId).filter((id): id is string => !!id);
  return new Set(mapped).size !== mapped.length;
}

// The fixed shape each person field is asked in. A person field is linked,
// like a profile question is, so its answer type is not the author's to
// choose: the admission code reads a name and an email as one line of text
// and splits languages on commas, and a long answer or a choice list would
// quietly break both.
const PERSON_FIELD_SHAPES = {
  isNameField: { responseType: "text", multiline: false, validation: "none" },
  isEmailField: { responseType: "text", multiline: false, validation: "email" },
  isLanguageField: { responseType: "text", multiline: false, validation: "none" },
} as const;
const PERSON_TAGS = ["isNameField", "isEmailField", "isLanguageField"] as const;

function linksOf(f: FormField): number {
  return PERSON_TAGS.filter((t) => f[t]).length + (f.mapsToProfileQuestionId ? 1 : 0);
}

const SHAPE_KEYS = ["options", "multiline", "validation", "allowOther", "min", "max", "step"] as const;

function stripShape(f: FormField): FormField {
  const rest = { ...f };
  for (const k of SHAPE_KEYS) delete rest[k];
  return rest;
}

// The answer shape of a linked field is never the builder's: it is copied
// from what the field is linked to, here, on every save — so a field linked
// to a single-choice "Diet" question is a single-choice field with the same
// options, and the answer can seed the member's profile at admission
// instead of being silently dropped for not fitting (which is what happened
// when the link was only an id and the field kept its own type). The
// builder copies the same shape client-side so the author sees it; this is
// the copy that counts, so a stale or hand-made fields list can't disagree.
//
// The referenced question has to be a real, non-archived, once-ever,
// non-sensitive ProfileQuestion in this community (see below for why each),
// and person fields only exist on a public form.
async function resolveLinkedFields(communityId: string, audience: FormAudience, fields: FormField[]): Promise<FormField[]> {
  for (const f of fields) {
    if (linksOf(f) > 1) {
      throw new AppError(`"${f.label}" can only be linked to one thing`);
    }
    if (audience === "members" && PERSON_TAGS.some((t) => f[t])) {
      throw new AppError(
        "Name, email and languages are only asked on public forms — a members form already knows who is answering",
      );
    }
  }

  const ids = [...new Set(fields.map((f) => f.mapsToProfileQuestionId).filter((id): id is string => !!id))];
  const rows = ids.length
    ? await db
        .select()
        .from(profileQuestion)
        .where(and(inArray(profileQuestion.id, ids), eq(profileQuestion.communityId, communityId)))
    : [];
  const byId = new Map(rows.map((r) => [r.id, r]));

  for (const id of ids) {
    const row = byId.get(id);
    const label = fields.find((f) => f.mapsToProfileQuestionId === id)?.label ?? "A question";
    if (!row) {
      throw new AppError(`"${label}" is linked to a profile question that no longer exists — unlink it to save`);
    }
    if (row.archivedAt) {
      throw new AppError(`"${label}" is linked to a profile question that was archived — unlink it to save`);
    }
    if (row.scope !== "once_ever") {
      throw new AppError("A field can only map to a once-ever profile question");
    }
    // A sensitive question is never asked on a form. Who may read an
    // application's responses is decided by the community and is not the
    // same group as the question's own audience, so mapping one would
    // present two different answers to "who sees this?" on one page — and
    // the applicant, who has no account yet to be shown the audience on,
    // would be consenting to a group they were never told about. Sensitive
    // questions are asked at onboarding instead, where the member is shown
    // who can read the answer before giving it.
    if (row.sensitive) {
      throw new AppError(
        "A sensitive question can't be asked on a form — it is asked when the person first joins, where they are shown who can read their answer",
      );
    }
  }

  return fields.map(withTidyHelpText).map((f) => {
    if (f.mapsToProfileQuestionId) {
      return { ...stripShape(f), ...linkedShapeFrom(byId.get(f.mapsToProfileQuestionId)!) };
    }
    const tag = PERSON_TAGS.find((t) => f[t]);
    if (tag) {
      return { ...stripShape(f), ...PERSON_FIELD_SHAPES[tag] };
    }
    return f;
  });
}

// Help text is stored trimmed, and not at all when blank, so a field the
// builder sent with an empty box reads the same as one it never had.
function withTidyHelpText(f: FormField): FormField {
  const { helpText, ...rest } = f;
  const tidy = helpText?.trim();
  return tidy ? { ...rest, helpText: tidy } : rest;
}

// A profile question's answer shape, as the subset of a FormField that
// carries it — the one place a question's columns become a form field's.
export function linkedShapeFrom(q: typeof profileQuestion.$inferSelect): Partial<FormField> {
  const shape = toFieldShape({
    responseType: q.responseType,
    options: q.options,
    multiline: q.multiline,
    validation: q.validation as FormField["validation"],
    allowOther: q.allowOther,
    min: q.min,
    max: q.max,
    step: q.step,
  });
  return {
    responseType: shape.responseType,
    options: isChoiceType(shape.responseType) ? shape.options : undefined,
    multiline: shape.multiline,
    validation: shape.validation,
    allowOther: shape.allowOther,
    min: shape.min,
    max: shape.max,
    step: shape.step,
  };
}

// Keeps every form field linked to this question in step with it after the
// question's shape is edited — the other half of resolveLinkedFields' copy.
// Runs inside updateProfileQuestion's transaction, so a question and the
// forms that ask it never disagree. Archived forms are updated too: they
// carry no live responses, and un-archiving one should not bring back a
// shape the question no longer has. Responses already stored keep their
// values; a since-removed choice reads back as that person's own words, the
// same as on the question itself.
export async function syncFormsLinkedToProfileQuestion(
  tx: DbOrTx,
  q: typeof profileQuestion.$inferSelect,
) {
  const rows = await tx
    .select({ id: form.id, fields: form.fields })
    .from(form)
    .where(
      and(
        eq(form.communityId, q.communityId),
        sql`${form.fields} @> ${JSON.stringify([{ mapsToProfileQuestionId: q.id }])}::jsonb`,
      ),
    );
  const shape = linkedShapeFrom(q);
  for (const row of rows) {
    const next = (row.fields as FormField[]).map((f) =>
      f.mapsToProfileQuestionId === q.id ? { ...stripShape(f), ...shape } : f,
    );
    await tx.update(form).set({ fields: next }).where(eq(form.id, row.id));
  }
}

// The audience a form ends up with when a caller doesn't say: a form whose
// fields name a person (name, email, languages) is one a person who isn't a
// member yet fills in, so it is public; anything else is for members. The
// settings builder always says; this is for API and test callers that
// predate the choice.
function inferAudience(fields: FormField[]): FormAudience {
  return fields.some((f) => PERSON_TAGS.some((t) => f[t])) ? "public" : "members";
}

// A community-defined set of fields with a stated purpose — shared
// infrastructure, not a module. See docs/spec.md's "Forms". Gated the
// same way Sensitive data's access rules are (Phase 22): requireAdmins
// at the Server Action/API layer (not inside this module), since
// defining what data gets collected from members is a real
// configuration decision, not an open one.
// Shared cross-field checks for a fields array, used by both
// createFormInput and updateFormInput's own superRefine (docs/
// development-plan.md's Phase 58 makes fields editable post-creation
// too, so both need the identical check, not two drifting copies).
function addFieldShapeIssues(fields: FormField[], ctx: z.RefinementCtx) {
  fields.forEach((f, i) => {
    if (isChoiceType(f.responseType) && (!f.options || f.options.length === 0)) {
      ctx.addIssue({
        code: "custom",
        message: "options are required for a choice-based response type",
        path: ["fields", i, "options"],
      });
    }
  });
  const keys = fields.map((f) => f.key);
  if (new Set(keys).size !== keys.length) {
    ctx.addIssue({ code: "custom", message: "field keys must be unique", path: ["fields"] });
  }
  if (tooManyTaggedFields(fields, "isNameField")) {
    ctx.addIssue({ code: "custom", message: "at most one field can be tagged as the name field", path: ["fields"] });
  }
  if (tooManyTaggedFields(fields, "isEmailField")) {
    ctx.addIssue({ code: "custom", message: "at most one field can be tagged as the email field", path: ["fields"] });
  }
  if (tooManyTaggedFields(fields, "isLanguageField")) {
    ctx.addIssue({
      code: "custom",
      message: "at most one field can be tagged as the language field",
      path: ["fields"],
    });
  }
  if (duplicateMappedProfileQuestion(fields)) {
    ctx.addIssue({
      code: "custom",
      message: "at most one field can map to the same profile question",
      path: ["fields"],
    });
  }
}

export const createFormInput = z
  .object({
    title: z.string().min(1),
    description: z.string().nullable().optional(),
    fields: z.array(formFieldInput).min(1),
    audience: z.enum(FORM_AUDIENCES).optional(),
    allowAnonymous: z.boolean().optional(),
  })
  .superRefine((input, ctx) => addFieldShapeIssues(input.fields, ctx));
export type CreateFormInput = z.infer<typeof createFormInput>;

// Cross-field business rules, re-checked here (not just in the zod
// schema above) so a direct lib caller is protected the same way the
// settings action's parse() boundary is — same defense-in-depth
// precedent as profile-questions/questions.ts's requireValidShape.
function requireValidFields(fields: FormField[]) {
  for (const f of fields) {
    if (isChoiceType(f.responseType) && (!f.options || f.options.length === 0)) {
      throw new AppError("options are required for a choice-based response type");
    }
  }
  const keys = fields.map((f) => f.key);
  if (new Set(keys).size !== keys.length) {
    throw new AppError("field keys must be unique");
  }
  if (tooManyTaggedFields(fields, "isNameField")) {
    throw new AppError("at most one field can be tagged as the name field");
  }
  if (tooManyTaggedFields(fields, "isEmailField")) {
    throw new AppError("at most one field can be tagged as the email field");
  }
  if (tooManyTaggedFields(fields, "isLanguageField")) {
    throw new AppError("at most one field can be tagged as the language field");
  }
  if (duplicateMappedProfileQuestion(fields)) {
    throw new AppError("at most one field can map to the same profile question");
  }
}

export async function createForm(actor: Member, input: CreateFormInput) {
  requireValidFields(input.fields);
  const audience = input.audience ?? inferAudience(input.fields);
  const fields = await resolveLinkedFields(actor.communityId, audience, input.fields);

  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(form)
      .values({
        communityId: actor.communityId,
        title: input.title,
        description: input.description ?? null,
        fields,
        audience,
        allowAnonymous: audience === "members" ? (input.allowAnonymous ?? false) : false,
        createdBy: actor.id,
      })
      .returning();
    await recordSettingChanges(tx, {
      actor,
      entity: "form",
      action: "created",
      entityId: created.id,
      entityLabel: created.title,
      current: {},
      changes: {
        title: created.title,
        description: created.description,
        questions: summarizeFields(created.fields),
        audience: created.audience,
        allowAnonymous: created.allowAnonymous,
      },
    });
    return created;
  });
}

// fields is now editable too (docs/plans/development-plan.md's Phase 58 —
// "editable the same as a freshly-created one"), a real loosening of
// this table's previous "fields stay fixed after creation" posture. A
// FormResponse.values already keyed on a since-removed or renamed
// field's key just stops matching anything the current field list
// reads back — an honest, visible consequence rather than a data-
// integrity break, the same "past answers survive a since-changed
// definition" reasoning ProfileQuestion's own archivedAt already
// relies on. allowAnonymous is editable too: turning it off only stops
// future responses from leaving the name off, and every response already
// stored keeps whatever it was submitted as. Audience is editable while
// nothing wires the form to a use of the other kind (see
// requireAudienceChangeAllowed).
export const updateFormInput = z
  .object({
    title: z.string().min(1).optional(),
    description: z.string().nullable().optional(),
    fields: z.array(formFieldInput).min(1).optional(),
    audience: z.enum(FORM_AUDIENCES).optional(),
    allowAnonymous: z.boolean().optional(),
  })
  .superRefine((input, ctx) => {
    if (input.fields) addFieldShapeIssues(input.fields, ctx);
  });
export type UpdateFormInput = z.infer<typeof updateFormInput>;

export async function updateForm(actor: Member, formId: string, input: UpdateFormInput) {
  if (input.fields) {
    requireValidFields(input.fields);
  }

  return db.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(form)
      .where(and(eq(form.id, formId), eq(form.communityId, actor.communityId)));
    if (!before) {
      throw new NotFoundError("Form not found");
    }

    const audience = input.audience ?? before.audience;
    if (audience !== before.audience) {
      await requireAudienceChangeAllowed(actor.communityId, formId, audience);
    }
    // Re-resolved whenever the fields or the audience change, since a
    // members form can't keep a person field it had while public.
    const fields =
      input.fields || audience !== before.audience
        ? await resolveLinkedFields(actor.communityId, audience, input.fields ?? (before.fields as FormField[]))
        : undefined;
    const allowAnonymous =
      audience === "public" ? false : (input.allowAnonymous ?? before.allowAnonymous);

    const [row] = await tx
      .update(form)
      .set({
        ...(input.title !== undefined && { title: input.title }),
        ...(input.description !== undefined && { description: input.description }),
        ...(fields !== undefined && { fields }),
        audience,
        allowAnonymous,
      })
      .where(and(eq(form.id, formId), eq(form.communityId, actor.communityId)))
      .returning();

    await recordSettingChanges(tx, {
      actor,
      entity: "form",
      action: "updated",
      entityId: formId,
      entityLabel: row.title,
      current: { ...before, questions: summarizeFields(before.fields) },
      // `fields` is replaced by `questions` on both sides, because the raw
      // jsonb is a list of objects that describesChange would truncate to
      // "[object Object]" — the log needs the labels, not the shape.
      changes: {
        ...input,
        fields: undefined,
        questions: summarizeFields(row.fields),
        audience: row.audience,
        allowAnonymous: row.allowAnonymous,
      },
    });
    return row;
  });
}

// A form wired to a use can't move to the audience that use doesn't
// take: the application pickers only take public forms and the feedback
// picker only members ones, and a form that changed kind under its picker
// would stop working where it's wired up without anyone being told.
async function requireAudienceChangeAllowed(communityId: string, formId: string, next: FormAudience) {
  const [c] = await db
    .select({ app: community.recruitmentApplicationFormId, feedback: community.postCycleFeedbackFormId })
    .from(community)
    .where(eq(community.id, communityId));
  if (next === "public" && c?.feedback === formId) {
    throw new ConflictError(
      "This form is the post-event feedback form, which members fill in. Pick another feedback form first.",
    );
  }
  if (next === "members") {
    const [usedByCycle] = await db
      .select({ id: cycle.id })
      .from(cycle)
      .where(and(eq(cycle.communityId, communityId), eq(cycle.recruitmentApplicationFormId, formId)))
      .limit(1);
    if (c?.app === formId || usedByCycle) {
      throw new ConflictError(
        "This form is an application form, which people who aren't members yet fill in. Pick another application form first.",
      );
    }
  }
}

/**
 * Refuses a form that can't serve the use it's being wired to. Called by the
 * community and event settings when a picker is saved.
 */
export async function requireFormAudience(
  communityId: string,
  formId: string,
  audience: FormAudience,
) {
  const [row] = await db
    .select({ audience: form.audience })
    .from(form)
    .where(and(eq(form.id, formId), eq(form.communityId, communityId)));
  if (!row) throw new NotFoundError("Form not found in your community");
  if (row.audience !== audience) {
    throw new AppError(
      audience === "public"
        ? "An application form has to be a public form — people applying aren't members yet"
        : "The feedback form has to be a members form",
    );
  }
}

/** A form's questions as one readable line, for the change log. */
function summarizeFields(fields: unknown): string {
  if (!Array.isArray(fields)) return "—";
  const labels = fields.map((f) => {
    const o = f as { label?: unknown; key?: unknown };
    return typeof o.label === "string" ? o.label : String(o.key ?? "?");
  });
  if (labels.length === 0) return "no questions";
  return `${labels.length} question${labels.length === 1 ? "" : "s"}: ${labels.join(", ")}`;
}

// Archive, not delete — past responses stay attached to a real form.
// One helper for both directions, as with trait axes above.
async function setFormArchived(actor: Member, formId: string, archived: boolean, action: "archived" | "unarchived") {
  return db.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(form)
      .where(and(eq(form.id, formId), eq(form.communityId, actor.communityId)));
    if (!before) {
      throw new NotFoundError("Form not found");
    }

    const [row] = await tx
      .update(form)
      .set({ archivedAt: archived ? new Date() : null })
      .where(and(eq(form.id, formId), eq(form.communityId, actor.communityId)))
      .returning();

    await recordSettingChanges(tx, {
      actor,
      entity: "form",
      action,
      entityId: formId,
      entityLabel: row.title,
      current: before,
      changes: { archivedAt: row.archivedAt },
    });
    return row;
  });
}

export async function archiveForm(actor: Member, formId: string) {
  return setFormArchived(actor, formId, true, "archived");
}

export async function unarchiveForm(actor: Member, formId: string) {
  return setFormArchived(actor, formId, false, "unarchived");
}

export async function listForms(actor: Member, options: { includeArchived?: boolean } = {}) {
  const conditions = [eq(form.communityId, actor.communityId)];
  if (!options.includeArchived) {
    conditions.push(isNull(form.archivedAt));
  }
  return db
    .select()
    .from(form)
    .where(and(...conditions));
}

export async function getForm(actor: Member, formId: string) {
  const [row] = await db
    .select()
    .from(form)
    .where(and(eq(form.id, formId), eq(form.communityId, actor.communityId)));
  if (!row) {
    throw new NotFoundError("Form not found");
  }
  return row;
}

// Submission is all-or-nothing against the form's field definitions —
// required fields block the whole submission — the real behavioral
// line spec draws between a Form and a Question (always independently
// optional to answer). cycleId is the cycle the response is about
// (docs/spec.md's response.cycle_id; §4.3's feedback_review pass) —
// null for general/untagged feedback; validated against the community
// in submitFormResponse, not here.
export const submitFormResponseInput = z.object({
  values: z.record(z.string(), z.unknown()),
  anonymous: z.boolean().optional(),
  cycleId: z.string().uuid().nullable().optional(),
});
export type SubmitFormResponseInput = z.infer<typeof submitFormResponseInput>;

function isBlank(value: unknown) {
  return isBlankValue(value);
}

// Every submitted value, checked against its own field's shape, and
// normalised for storage. This used to be a required-fields-and-blank
// check only, which was fine when a field could only be text or a choice
// and was not fine the moment a Form could hold a number with bounds or
// an email — the form would have accepted "banana" for a number and
// "not-an-email" for an email and stored both. Routed through
// field-shape.ts's validateFieldValue, the same function a ProfileQuestion
// answer goes through, so the two can't disagree about what a legal
// answer is. All-or-nothing, like the required check it replaces: one bad
// value rejects the whole submission, since a partially-validated form
// response is worse than a rejected one.
function validateSubmission(fields: FormField[], values: Record<string, unknown>): Record<string, unknown> {
  const checked: Record<string, unknown> = { ...values };
  for (const f of fields) {
    const shape = formFieldShape(f);
    // Required-ness is the Form's own rule and is enforced here, so
    // validateFieldValue can be told "blank is fine" for the optional
    // fields and handle the required ones itself.
    checked[f.key] = validateFieldValue(shape, values[f.key], { allowBlank: !f.required });
  }
  return checked;
}

// A response can name the cycle it's about — the cycle must be this
// community's own, so a member can't tag a response with a foreign or
// nonexistent cycle id.
async function requireCycleInCommunity(communityId: string, cycleId: string) {
  const [row] = await db
    .select({ id: cycle.id })
    .from(cycle)
    .where(and(eq(cycle.id, cycleId), eq(cycle.communityId, communityId)));
  if (!row) {
    throw new NotFoundError("Event not found in your community");
  }
}

export async function submitFormResponse(actor: Member, formId: string, input: SubmitFormResponseInput) {
  const formRow = await getForm(actor, formId);
  if (formRow.archivedAt) {
    throw new ConflictError("This form is no longer accepting responses");
  }
  if (input.cycleId) {
    await requireCycleInCommunity(actor.communityId, input.cycleId);
  }

  const fields = formRow.fields as FormField[];
  // Required-and-blank first, so a missing required field is reported as
  // missing rather than as whatever validateFieldValue would say about
  // an empty value for its type.
  for (const f of fields) {
    if (f.required && isBlank(input.values[f.key])) {
      throw new AppError(`"${f.label}" is required`);
    }
  }
  const checkedValues = validateSubmission(fields, input.values);

  const submittedBy = input.anonymous && formRow.allowAnonymous ? null : actor.id;

  const [created] = await db
    .insert(formResponse)
    .values({ formId, submittedBy, values: checkedValues, cycleId: input.cycleId ?? null })
    .returning();
  return created;
}

// Public — no actor, since "applying is the one Form use case that
// has to work before someone's a Member at all" (docs/development-
// plan.md's Phase 33). Deliberately not just submitFormResponse with a
// looser gate: there's no actor to attribute the response to at all,
// not even optionally (submittedBy is always null here, regardless of
// the form's allowAnonymous setting — that flag governs an
// *authenticated* member's choice to hide their identity, a different
// question from "there was never a Member session to begin with").
// Callers are responsible for restricting which formId this can ever
// be invoked against — see src/lib/recruitment/applications.ts's
// submitRecruitmentApplication, the only intended caller, which always
// resolves the id itself from Community.recruitmentApplicationFormId
// rather than accepting one from request input.
export async function submitPublicFormResponse(formId: string, input: SubmitFormResponseInput) {
  const [formRow] = await db.select().from(form).where(eq(form.id, formId));
  if (!formRow) {
    throw new NotFoundError("Form not found");
  }
  if (formRow.archivedAt) {
    throw new ConflictError("This form is no longer accepting responses");
  }

  const fields = formRow.fields as FormField[];
  for (const f of fields) {
    if (f.required && isBlank(input.values[f.key])) {
      throw new AppError(`"${f.label}" is required`);
    }
  }
  const checkedValues = validateSubmission(fields, input.values);

  const [created] = await db
    .insert(formResponse)
    .values({ formId, submittedBy: null, values: checkedValues })
    .returning();
  return created;
}

// Community-scoped only — Forms itself stays unopinionated about who
// may read responses; that's a policy each consumer defines for
// itself (see the post-cycle feedback functions below, which layer
// feedbackReviewTaskId gating on top of this).
export async function listFormResponses(actor: Member, formId: string) {
  await getForm(actor, formId);
  return db.select().from(formResponse).where(eq(formResponse.formId, formId));
}

// --- Post-cycle feedback: Forms' first real, non-Recruitment consumer ---
// See docs/spec.md's "Forms" ("a post-cycle feedback survey is a
// Form") and docs/plans/development-plan.md's Phase 25.

async function getCommunityRow(communityId: string) {
  const [row] = await db.select().from(community).where(eq(community.id, communityId));
  if (!row) {
    throw new NotFoundError("Community not found");
  }
  return row;
}

// The set of scopes the actor currently holds feedback review for —
// the placement cycleIds (`task.cycleId`) of the feedback_review-
// granted tasks they hold. A `null` member of the set means they hold
// a cycle-less (community/evergreen) review task, which covers every
// response — cycle-tagged or not, mirroring how spatial-planning's
// cycle-less task is the community-wide owner.
//
// An open module answers `{null}` — the community/evergreen scope, which is
// already the superset (docs/plans/archive/open-permissions-plan.md D3), so the
// `heldScopes.size === 0` throw below and the `has(null)` /
// `inArray(cycleId, heldScopes)` narrowing further down both behave as
// though the reviewer held a cycle-less task, with no event knowledge here.
async function listHeldFeedbackReviewScopes(actor: Member): Promise<Set<string | null>> {
  if (await isModuleOpenToEveryone(actor.communityId, "feedback_review")) {
    return new Set([null]);
  }

  const grantingTaskIds = await listGrantingTaskIds(actor.communityId, "feedback_review");
  if (grantingTaskIds.length === 0) return new Set();

  const rows = await db
    .select({ cycleId: task.cycleId })
    .from(task)
    .innerJoin(taskAssignment, eq(taskAssignment.taskId, task.id))
    .where(
      and(
        inArray(task.id, grantingTaskIds),
        eq(task.communityId, actor.communityId),
        eq(taskAssignment.memberId, actor.id),
        eq(taskAssignment.isShadow, false),
        holdsGrants,
      ),
    );
  return new Set(rows.map((r) => r.cycleId));
}

export async function getPostCycleFeedbackForm(actor: Member) {
  const communityRow = await getCommunityRow(actor.communityId);
  if (!communityRow.postCycleFeedbackFormId) return null;
  return getForm(actor, communityRow.postCycleFeedbackFormId);
}

export async function submitPostCycleFeedback(actor: Member, input: SubmitFormResponseInput) {
  const communityRow = await getCommunityRow(actor.communityId);
  if (!communityRow.postCycleFeedbackFormId) {
    throw new AppError("No post-event feedback form is configured for this Community yet");
  }
  return submitFormResponse(actor, communityRow.postCycleFeedbackFormId, input);
}

// Only the feedback-review task's current holder sees responses —
// same "the task is the authority" gate Conflict management's own
// pointer field established — and then only as far as the scope they
// hold reaches (docs/plans/archive/cycle-scope-remediation-plan.md §4.3): a reviewer
// holding the cycle-less task sees every response; one holding a task
// placed in cycle C sees only responses tagged with that cycle — not
// untagged "general" ones, which belong to the community/evergreen
// scope.
export async function listPostCycleFeedbackResponses(actor: Member) {
  const communityRow = await getCommunityRow(actor.communityId);
  if (!communityRow.postCycleFeedbackFormId) {
    return [];
  }
  const heldScopes = await listHeldFeedbackReviewScopes(actor);
  if (heldScopes.size === 0) {
    throw new ForbiddenError("Only the current feedback-review task holder can see responses");
  }
  const conditions = [eq(formResponse.formId, communityRow.postCycleFeedbackFormId)];
  if (!heldScopes.has(null)) {
    conditions.push(
      inArray(
        formResponse.cycleId,
        [...heldScopes].filter((c): c is string => c !== null),
      ),
    );
  }
  return db.select().from(formResponse).where(and(...conditions));
}
