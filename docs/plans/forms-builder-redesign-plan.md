# Forms builder redesign

**State:** Built

Status: built 2026-12-13 on `feat/forms-redesign` (migration 0137). The open question at the end is still open.

## What's wrong today

1. **A linked profile question keeps its own answer shape.** Choosing "Maps to
   profile question" only stores `mapsToProfileQuestionId`; the field keeps
   whatever type and options the builder row already had. At admission,
   `seedFromApplication` (src/lib/recruitment/admission.ts) passes the raw
   value to `answerProfileQuestion` and silently swallows the error when the
   shapes disagree. So a "Diet" question linked to a single-choice profile
   question, but left as free text in the form, never prefills anything,
   and nothing tells the form author.
2. **Name, email and languages are three role checkboxes** on every row, next
   to a separate profile-question dropdown, and they mean the same kind of
   thing: "this answer becomes part of the person".
3. **Short vs long text is a checkbox** ("long answer") under a "Text" type,
   not a choice in the type list.
4. **No help text.** A question is a label only; there is nowhere for the
   one line of clarification under it.
5. **"Allow anonymous submissions" doesn't say what it means.** It means "a
   signed-in member may choose to hide their name on this response". On an
   application form nobody is signed in, so it means nothing there, but the
   builder offers it anyway. It is also fixed after creation.
6. **Clunk.** The "New form" builder renders its own `<form>` inside
   SettingsCard's `<form>` (nested forms, two "Create form" buttons). Every
   row shows its internal `key: field_xxxx`. A paragraph of explanation
   about tagging sits above the questions.

## Design

### D1. Who the form is for: first thing set

A new `form.audience` column, `members | public`, chosen first when creating
a form and shown as a tag on the form card.

- **Members:** filled in by signed-in members (post-event feedback, anything
  future). Offers *"Members can choose to leave their name off"* (the old
  `allowAnonymous`, renamed, with one line saying the response is then stored
  with no member attached). Editable after creation: turning it off only
  affects future responses.
- **Public:** filled in by people who aren't members yet (applications). No
  anonymity option, because there is no identity to hide. Requires a Name and
  an Email question before it can be picked as an application form (today's
  `applications.ts:260` check, moved to the builder so the author sees it).

Pickers filter by audience: the application-form selects (community
Recruitment tab, per-event settings, participation) list only public forms;
the post-event feedback select lists only member forms. `updateCommunity` and
`updateCycle` refuse the wrong audience.

Migration: every form currently set as any community's or cycle's
`recruitmentApplicationFormId` becomes `public`; everything else `members`.
`allowAnonymous` is cleared on public forms.

Audience is changeable after creation only while the form isn't in use by a
picker of the other kind (simplest honest rule; otherwise the form would
silently stop working where it's wired up).

### D2. A question is either your own, or linked to the profile

Each question card:

```
Question  [ What do you eat?                          ]
Help text [ optional — one line shown under the question ]
Linked to [ 🔍 Search profile questions…   ]   ← combobox
--- if not linked ---
Answer    [ Short answer ▾ ]   [ ] Required
(type-specific options as today)
--- if linked ---
Answered as: Single choice · Omnivore, Vegetarian, Vegan   (from the profile)
[ ] Required
```

The "Linked to" combobox is one searchable list containing:

- **Name**, **Email**, **Languages** — the three built-in person fields
  (replacing the three role checkboxes). Only offered on public forms; a
  member form already knows who the member is.
- Every once-ever, non-sensitive, non-archived profile question.

Each entry can be linked at most once per form; already-linked entries are
shown disabled in the list rather than silently unlinking another row (today's
behaviour).

Linking hides the answer-type controls and **copies the shape** (type,
options, multiline, validation, allow-other, min/max/step) into the field,
and also the help text if the profile question has one. The question text
defaults to the profile question's label but stays editable, since a form
often asks the same thing in different words.

- Name → short answer. Email → short answer with email validation.
  Languages → short answer with fixed help text "Separate languages with
  commas" (the admission split is unchanged).
- The copy is re-synced whenever the profile question is edited
  (`updateProfileQuestion` rewrites the matching fields of every non-archived
  form in the community), and validated server-side on every form save
  (`requireValidMappedProfileQuestions` overwrites the submitted shape with
  the question's, so a stale or tampered builder can't disagree).
- Archiving a linked profile question: the form field keeps its last copied
  shape and stops seeding; the builder shows "this profile question was
  archived" with an Unlink button.

Storage stays the jsonb field list: `isNameField/isEmailField/isLanguageField`
and `mapsToProfileQuestionId` keep their names, so admission code and stored
responses need no change. The UI just projects them as one "linked to" value.

### D3. Short answer / Long answer as types

The answer-type select lists **Short answer, Long answer, Single choice,
Multiple choice, Yes/no, Date, Number**. Short and long both persist as
`responseType: "text"` with `multiline` false/true, so no data migration.
Same change in the profile-question editor, which shares `FieldShapeEditor`.

### D4. Help text

Optional `helpText` on a form field and a new `help_text` column on
`profile_question` (shared editor, and lets D2 copy it). Rendered as small
muted text under the label in FieldPreview, /apply, /feedback, onboarding and
the profile page.

### D5. Builder clean-up

- Create flow no longer nests forms: "New form" becomes a plain button that
  opens the builder (its own form, one submit).
- Drop the `key:` line and the tagging paragraph; the combobox explains itself.
- Audience + anonymity sit at the top, above the questions, as a small
  segmented control.

## Slices

- **A. Data:** migration for `form.audience`, `profile_question.help_text`;
  zod inputs; audience rules in forms.ts, community.ts, cycles/crud.ts; shape
  copy + re-sync on profile-question edit; tests against real Postgres.
- **B. Builder UI:** audience choice, question card with combobox and help
  text, short/long types, nested-form fix; picker filtering.
- **C. Renderers:** help text on /apply, /feedback, onboarding, profile.
- Verify in the browser against a separate dev DB.

## Open questions

- Should a **member** form be able to link profile questions too (prefilled
  from, and writing back to, the member's profile)? Not proposed for now:
  today linking only means something at applicant→member conversion.
