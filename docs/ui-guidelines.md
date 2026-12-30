# Orchard UI/UX guidelines

**Status:** agreed 2026-12-18 (widths and screen rules confirmed by the product owner); applied across the app 2026-12-30, except shifts. `tests/ui-rules.test.ts` checks the rules that can be read off the source. Written from a five-part audit of every `(app)` page
(see [plans/ui-consistency-plan.md](plans/ui-consistency-plan.md) for the findings and the work to get there).

**How this relates to the conventions README.** [`design_handoff_conventions/README.md`](design_handoff_conventions/README.md)
owns the *visual foundations*: tokens, type scale, colour, radius, icons, and the Task UI grammar. This document
owns *structure and behaviour*: what a screen is, where things sit on it, how actions are presented, how a form
behaves, what feedback looks like. Where they overlap (one primary action, copy), the rule is stated once in
the README and referenced here. Neither restates the other.

---

## 1. Principles

1. **One job per screen.** A screen either *shows* something (a hub, a list, a detail) or *changes* something
   (create, edit, configure, import). A show-screen never carries a multi-field form; it links to the screen
   that does.
2. **One primary action per screen**, in the same place every time (header, right). Everything else is
   secondary, in the `⋯` menu, or on another screen.
3. **Same thing, same place.** Back link top-left above the title. Primary action top-right. Tabs under the
   header. Form actions under the form. A user should never have to hunt for "back" or "save".
4. **Show state, not rationale.** Current values are visible without opening anything; reasons live in code
   comments or `/documentation/orchard` (README → *Copy*).
5. **Preview while you decide, not after.** If an action has consequences that can be shown (dates landing,
   an ask changing, a message being sent), show them next to the inputs and update them as the inputs change.
6. **Land on what you made.** After create, go to the new thing; after edit, go back to where you came from.

---

## 2. Screen types and routes

Every `(app)` route is one of five types. The type decides the width, the header shape and what may appear on it.

| Type | Purpose | URL shape | Width | Example |
|---|---|---|---|---|
| **Hub** | Entry to a domain: summary + links out | `/community`, `/budget` | `content` | `/community`, `/dashboard`, `/profile` |
| **Index** | A list/board/grid of one kind of thing | `/members`, `/board` | `content` or `wide` | `/members`, `/board`, `/calendar` |
| **Detail** | One thing, its state, its state-changing actions | `/x/[id]` | `content` | `/tasks/[id]` |
| **Form** | Create, edit, configure, import | `/x/new`, `/x/[id]/edit`, `/x/import` | `form` (or `wide` with preview) | `/tasks/[id]/edit`, `/scheduling-polls/new` |
| **Settings** | Many grouped options for one owner | `/settings?tab=` | `content` | `/settings`, `/profile/contact` |

Route rules:
- Create is `/<thing>/new`, edit is `/<thing>/[id]/edit`. Query-string modes that swap a page's body for a form
  (`?compose=`) are not used: they break back, refresh and deep links. Prefill a form with query params instead
  (`/budget/expenses/new?line=…`).
- A form screen knows where it was opened from (`?from=` or a fixed parent) and returns there on Cancel.

---

## 3. The page frame

Every `(app)` page renders `<Page width=… header=…>`; no page writes its own `<main className="mx-auto max-w-[…]">`.

**Widths** — three, named, nothing in between:

| Token | Max width | For |
|---|---|---|
| `form` | 720px | Form screens, single-column reading (docs, a question) |
| `content` | 880px | Hubs, detail pages, settings, most indexes |
| `wide` | 1180px | Boards, grids, the calendar, tables with many columns, two-pane form + preview |

Inside a page, do not add a second `max-w` cap on a form; a form screen is already `form` width. Padding is the
shell's (`px-6 py-10 md:px-12 md:py-14`), never repeated per page.

**`PageHeader` anatomy**, top to bottom:
1. **Back link** (`back={{ href, label }}`) — small accent text link, `← Budget`, above the title, left. Present on
   every page that is not a top-level nav destination. **Never in the actions slot.**
2. **Title** (h1) and an optional one-line **description** (state or scope, e.g. which event; not instructions).
3. **Actions**, right-aligned: at most **one primary** (filled), at most **one secondary**, then a `⋯` `ActionMenu`
   for everything else. Wraps under the title on narrow screens.
4. **Tabs** (`Tabs` component), if the page has views of the same data. Tabs switch *views*, never *tasks* — a tab
   is not a place to put a form.

Breadcrumbs instead of a single back link only when a page is three levels deep and the middle level is a
real place the user may want (`Budget › Kitchen › Line`). Same slot, same style.

---

## 4. Choosing where an action lives

Decide by what the action needs, not by how big the page is.

| The action is… | Present it as | Example |
|---|---|---|
| A single state change, no input | Button (primary/secondary/menu row) | Claim, Finish, Mark paid |
| A state change needing 1–3 inputs, no preview | `Modal` from a button or menu row | Park (date + note), Add to meal plan, Approve with note |
| Creating or editing something with >3 fields, a preview, or more than one step | **Its own route** (Form screen) | New event, Add an expense, Edit task |
| Many independent settings for one owner | Settings screen, grouped in sections, one Save per section | Community settings |
| Destructive | Menu row or destructive button → `ConfirmDialog` | Delete, Remove, Close event |

`<details>` disclosures are only for *revealing more to read* (history, an explanation, an advanced filter set).
They are not a container for forms — no per-row edit forms in `<details>`, which is the most common way a page
turns into a wall of controls. The one exception is a settings screen, where each group of settings may fold away.

A show-screen links to forms; it does not embed them. The one exception is a single inline control that changes
one value in place (a Coming/Maybe/Not coming segmented control, a checkbox in a list).

---

## 5. Form screens

**Layout.** Header with back link and title ("New event", "Edit *Kitchen*"); no actions in the header. The form
follows, one column at `form` width. Group fields in `<fieldset>`s with a `legend` heading in the order a person
thinks about the thing (what → when → who → how), not the order of database columns.

**With a preview.** Use `wide` width and two panes: form left (~420px), preview right, sticky on desktop; on mobile
the preview stacks under the form behind a "Preview" disclosure. The preview updates as the inputs change
(debounced); it is never a separate submit.

**Fields.** Use a `Field` wrapper: label above the control, optional hint directly under the label, error directly
under the control (in danger tone, with `aria-describedby`). Mark *optional* fields "(optional)"; required is the
default and unmarked. Use kit controls only: `INPUT`, `SelectField`, `CheckField`, `RadioField`, `SegmentedControl`
(2–4 exclusive options), `ChipTypeahead` (multi-pick). Show only the fields that apply: a field that depends on a
choice appears when that choice is made (e.g. Branch only when "Share with: A branch").

**Create asks for the minimum.** A create screen asks only what is needed to make the thing exist and be useful;
everything else is settable later on the edit screen and the create screen says nothing about it.

**Actions.** At the bottom, left-aligned with the fields: primary (`SubmitButton`, verb + object: "Create event",
"Save changes") then a Cancel text link back to the origin. Long forms (>1 screen) repeat nothing; the footer
becomes sticky on mobile instead. One submit per form screen.

**After submit.** Create → the new thing's detail page (or its next setup step). Edit → the origin, with a
success notice. Validation failure → back to the form with values kept and the error under the field.

---

## 6. Sections, cards, lists, tables

- **Section** (`Section` component): h2 at `--text-title`, optional one-line description, optional section action
  (secondary or ghost, right of the heading), content. Sections are separated by `space-8` (32px); content within a
  section by `space-4`. A page's outline is h1 → h2 → h3; never skip to h3 for a card title on a page with no h2.
- **Card** (`CARD`): a bounded object the user can act on or open. Do not wrap a whole section in a card just to
  give it a border.
- **List row** (`ListRow`): leading icon/status, title (link to the detail), one meta line, trailing
  value or one action + `⋯`. The whole title is the click target.
- **Table** (`DataTable`): use only for data compared across columns. Muted uppercase `--text-micro` header, row
  rule, numbers right-aligned in tabular figures, horizontal scroll inside its own box on narrow screens, an empty
  row when there is nothing.
- **Figures that matter** (an ask, a balance, a count to act on) are set large (`--text-display`) with their
  label small above — the number is the content, not the label.

---

## 7. States

- **Empty** (`EmptyState`): dashed-border container, icon, one line saying what will be here, and the action that
  fills it (ghost button) if the viewer can take it. A *filtered* empty says "No matches" and offers "Clear filters".
- **Loading**: a route-level `loading.tsx` skeleton for any page that queries more than trivially; `SubmitButton`
  shows a pending state on every submit.
- **Error / not found**: app-level `error.tsx` (what failed, Retry, link to support) and `not-found.tsx` (what
  wasn't found, link back to the parent index).

---

## 8. Feedback

- After a server action: redirect with one query contract — `?notice=<key>` for success, `?error=<key>` for
  failure — rendered by one `FlashBanner` at the top of the page content (under the header) with `role="status"`
  (success) or `role="alert"` (error). Keys map to copy in one table; no ad-hoc success strings per page.
- Field-level errors go under the field (§5), not only in a page banner.
- Don't announce what is already visible: if the saved value is on screen, a quiet "Saved" is enough.

---

## 9. Destructive actions

- Use `BUTTON_DESTRUCTIVE` only for the confirming button, never for the trigger on a busy page (trigger is a menu
  row or secondary button).
- Confirm with `ConfirmDialog`: title names the object ("Delete *Kitchen*?"), body states the consequence and
  whether it can be undone, confirming button is the verb ("Delete section"), Cancel is focused by default.
  `window.confirm` is not used.
- Prefer reversible actions (archive, withdraw) and say so; reserve confirmation for what can't be undone or
  affects other people.

---

## 10. Status and tone vocabulary

One global mapping from status meaning to `Tone`, `STATUS_TONE` in `kit.tsx`, used by every page:

| Meaning | `STATUS_TONE` | Tone |
|---|---|---|
| Waiting on someone / pending / proposed | `waiting` | `warning` |
| Settled, confirmed, done, paid | `settled` | `success` |
| Rejected, blocked, overdue, conflict | `rejected` | `danger` |
| Active, mine, in progress | `active` | `accent` |
| Personal / secondary category | `personal` | `accent2` |
| Archived, closed, neutral info | `closed` | `neutral` |

Per-page `STATUS_TONE` maps translate their statuses into these meanings; they don't pick colours.

---

## 11. Copy

The README's *Copy* and *Terminology* rules apply. In addition:
- **Button verbs:** *Create* makes a new top-level thing (event, task, poll); *Add* puts an item into something
  that exists (line, expense, member to a list); *Save changes* on edit screens; *Cancel* leaves a form without
  saving; *Back* is never a button label.
- Sentence case everywhere, including buttons and headings.
- Name things the same everywhere: one noun per concept ("event", "calendar entry"), matching the nav.

---

## 12. Responsive and accessibility

- Every page works at 375px: header actions wrap under the title, tables scroll in their box, two-pane screens
  stack, no fixed-width controls (`min-w-[…]` on inputs is a smell).
- Touch targets: buttons and row actions are at least 40px tall on coarse pointers.
- Every interactive element has a visible `:focus-visible` ring in accent-1.
- Banners that appear after an action are live regions (§8). Dialogs are labelled by their title and return focus
  to their trigger.
- Colour is never the only channel (README → status iconography).

---

## 13. Checklist for a new or changed screen

- [ ] Which screen type is it (§2)? Width matches.
- [ ] Uses `Page` + `PageHeader`; back link top-left if not a top-level destination.
- [ ] At most one primary action; the rest in secondary / `⋯`.
- [ ] No multi-field form on a show-screen; no form inside `<details>`; no `?compose=` mode.
- [ ] Form: fieldsets in thinking order, kit controls, errors under fields, primary + Cancel at the bottom.
- [ ] Preview (if any) beside the inputs and live.
- [ ] Empty, loading, error states handled.
- [ ] Success/error via `FlashBanner`; destructive via `ConfirmDialog`.
- [ ] Works at 375px; keyboard focus visible.
