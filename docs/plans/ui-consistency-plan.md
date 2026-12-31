# UI consistency: page frame, action screens, budget and events

**State:** Built

**Status:** audit done and decisions taken 2026-12-18. **Slices A–D built 2026-12-18** on `feat/ui-frame`, **E built 2026-12-30**, **F and G built 2026-12-30** apart from shift dates (see "as built" at the end). Rules live in [`../ui-guidelines.md`](../ui-guidelines.md); this
doc is the inventory and the work. Not numbered phases — each slice is a standalone feature.

**What the product owner asked for (2026-12-18):** profile page is a different width from most pages; the budget
module doesn't look like its prototypes (back button top-right on a section's budget); event creation is awkward,
has redundant options, and previews as a separate step instead of during; create-event should be its own screen
reached from a header primary action; "move more toward separate screens for actions"; a complete, consistently
applied set of UI/UX guidelines.

**How the audit was done.** Five read-only code audits (Sonnet), each over the whole `(app)` tree or one module:
page frame, budget vs the five prototypes (artifact linked in `budget-overhaul-plan.md`), event creation,
inline-vs-own-screen actions, component/visual drift. Counts are greps, not renders; nothing was run in a browser.

---

## 1. Inventory

### 1.1 Already moving in the right direction
- **Own create/edit screens:** `/tasks/[id]/edit` (all task config), `/propose`, `/scheduling-polls/new`,
  `/assemblies/new`, `/documentation/new`, `/[cycleScope]/budget/edit` and `/import`, `/members/import`, the task-pack
  import review, `/profile/notifications`.
- **Modals for small input actions:** Kitchen (recipe box, add to meal plan, …) — the model for approve/decline,
  resolve, close-event elsewhere.
- **One primary + `⋯`:** `/board`, `/tasks/[id]`, `/members`, `/kitchen`.
- **Header primary that opens a create flow:** `/calendar` ("New calendar entry") — but it opens inline, see below.
- **Tokens:** colour/type drift is small (raw hex in 7 files, palette colours in 4, px font sizes in 1).
  `Icon.tsx` is fully retired (README's ⬜ line is stale).

### 1.2 Cross-cutting gaps
| Gap | Measure | Guideline |
|---|---|---|
| Page width | 14 distinct `max-w` values, 480–1180px; `/profile` 480, dashboard 820, members 760, settings 860, budget 720/860/1100 | §3 three widths |
| Header | `PageHeader` on 27 pages, hand-rolled h1 on ~33 | §3 |
| Back link | 4 patterns; budget family (3 pages + BudgetScreen) puts it in header actions top-right; 8 create/detail pages have none; no `back` slot in `PageHeader` | §3 |
| Query-mode forms | `?compose=` on calendar, schedule, shifts, budget (×2) | §2 |
| Forms in `<details>` | 84 `<details>` in 38 files, many per-row 5–9-field edit forms | §4 |
| Multiple primaries | `/profile` (7 Save buttons, 17 forms), `/tasks/[id]`, `[cycleScope]/settings`, kitchen, messages, conflict-reports, calendar | §1, §5 |
| Form controls | 97 bare `<select>` vs 70 `SelectField`; 76 native checkboxes vs 27 `CheckField`; 23 radios, no `RadioField` (some are legitimate auto-submit/bulk cases) | §5 |
| Feedback | `?error=`/`?saved=` with varying keys, ~28 ad-hoc success strings, `Banner` has no live region; field-level errors absent | §8 |
| Pending/loading/error | `SubmitButton` in 28 files vs 364 forms; no `loading.tsx`, `error.tsx`, `not-found.tsx` | §7 |
| Destructive | 46 delete/remove/archive forms; confirmation via Modal, `window.confirm` (PlotEditor ×2, DishRecipePanel), custom dialog, or nothing | §9 |
| Empty states | 4 dashed-pattern, 1 shared component (kitchen-only), ~28 bare `<p>` | §7 |
| Tables | 11 tables, 5 recipes | §6 |
| Section spacing | `mt-8` ×56 vs `mt-6` ×50; card titles h3 with no h2 | §6 |
| Unrestyled | `/applications` (95 `style=`, hex, system-ui), `/task-packs/import/[packId]` (34 `style=`), `ReassignmentBulkSelect` — README claims the styling pass is complete | — |
| Touch / focus | `BUTTON_*` ≈32px tall; no focus-visible ring on buttons | §12 |

### 1.3 Budget vs prototypes
Cause of the top-right back button: `PageHeader` has no back slot, so budget pages put a ghost "Back to …" in
`actions` (`sections/[sectionId]/page.tsx:113`, `edit/page.tsx:55`, `import/page.tsx:34`; Cancel likewise in
`BudgetScreen.tsx:499,530,580`). Other differences from the prototypes:
- Header holds up to five actions with **Propose a project** primary; prototype's one primary is **Add an expense**
  (and **Add an expense here** on a section, which is missing).
- Member's **Your money** card is missing from the overview (it lives on `/budget/contributions`); no collected
  progress bar; no "lines known" bar per section.
- Number hierarchy flattened: ask figure 32px vs 48px; tiers as a list, not three tiles; card titles h3/16px vs
  h2/22px.
- **Add an expense** is a `?compose=entry` mode of the overview with a multi-kind ledger form (contribution, income,
  opening balance, proposal link) — prototype is its own 6-field screen.
- Money / Projects / Overview are tabs; prototypes link out to separate screens from summary cards.
- Section page stacks 7 forms (add line, change line, settings, row actions); prototype is a read view with row
  actions in a menu and edit screens behind it.
- Shared mode is a swapped card with balances in `<details>` and no "what was spent"; prototype is its own layout.
- Widths 720/860/1100 vs prototype 1080 (720 for the expense form).

### 1.4 Event creation
"Event" = a cycle (`/manage-events`) and separately a calendar entry (`/calendar`).
- **Cycle create** is the last thing on `/manage-events`, below the event list and the whole Event-types CRUD; the
  header has no primary action.
- Three unrelated entry points to the same mechanism: Blank/clone on `/manage-events`, the (unstyled) pack import,
  the setup wizard — though spec.md:262–264 says cloning *is* the pack mechanism.
- **Preview is a separate GET form** ("Preview a clone") with its own hypothetical start/end dates that aren't shared
  with the real date fields; pack import's create form has no date fields at all, so the previewed dates are lost.
- Open-event warning is a banner + a checkbox + a server redirect that drops the form input.
- `cloneSpatialPlan` exists in the backend with no UI (spec-audit-remediation #10).
- After create you land back on the list.
- Event settings is one flat 10-field form with spec citations in its copy ("§4.3/8c"); no rename or change-type.
- **Calendar entry:** header primary exists but opens an inline `?compose=` form; Branch select always visible;
  create and edit forms duplicated; edit is a per-row `<details>`.

### 1.5 Action inventory — worst offenders (own screen or modal needed)
1. Event create — `/manage-events/page.tsx:406` → `/manage-events/new` (slice E).
2. `/profile` — 17 forms, 7 primaries, 480px → profile hub + `/profile/edit`, `/profile/contact`, `/profile/traits`,
   `/profile/privacy` (slice C).
3. Calendar entry create/edit (`calendar/page.tsx:318–462`) → `/calendar/new`, `/calendar/[id]/edit`.
4. Budget section page (7 forms) and the budget expense/proposal flows (slice D).
5. `[cycleScope]/settings` — lanes, phases, close event: sectioned, close-event as `ConfirmDialog`.
6. `/conflict-reports` "File a report" → `/conflict-reports/new`.
7. `/invites` "Create an invite link" → Modal (≤3 fields).
8. `/schedule`, `/shifts` compose modes → `/schedule/new`, `/shifts/new`.
9. Entity editors inside settings cards (questions, tiers, lanes, form builder) → per-entity edit routes.
10. Budget approve/decline, conflict resolve → Modals.

---

## 2. Slices

Order is by leverage; A is a prerequisite for everything visible.

**A. Frame primitives.** `Page` (width `form|content|wide`, owns padding), `PageHeader` gains `back`/`breadcrumb`,
`Section`, `Field` + `FormActions`, `FlashBanner` (live region, one `notice`/`error` key table), `EmptyState`
(promote kitchen's), `ConfirmDialog`, `RadioField`, focus ring on `BUTTON_*`, app `loading.tsx`/`error.tsx`/
`not-found.tsx`. No page changes yet beyond one pilot.

**B. Mechanical migration.** Every `(app)` page onto `Page`/`PageHeader` with the right width and back link;
budget's back-in-actions removed. Mostly one-line-per-page diffs plus header restructuring; screenshots before/after
of each page at desktop and 375px.

**C. Profile.** Hub at `content` width showing current values; edit sub-screens at `form` width, one Save each.

**D. Budget to the prototypes.** In order: single primary (Add an expense) + `⋯`; Add an expense as
`/[cycleScope]/budget/expenses/new` with the prototype's six fields (contribution / income / opening balance get
their own small forms); Your money card on overview; number hierarchy and tier tiles; section page as a read view
with Add an expense here, row `⋯`, and edit screens; Money/Projects as linked screens; shared mode layout.

**E. Event creation.** `/manage-events/new` (header primary on `/manage-events`), `wide` two-pane: Basics (name,
type) → When (start, end — the same fields drive the preview) → Start from (Blank | Copy of the most recent event, as today) → inline open-event notice → Create event. Live preview right (calendar/list toggle),
fed by the existing `previewClonePreviousCycle` / pack-date preview. Pack import becomes the step after Continue
when the source is a pack. Land on the new event's settings with a "finish setting up" notice. Event types move to
`/manage-events/types`. Settings grouped into Dates & place / Joining / Capacity; drop spec citations from copy.
**UI only (decision 2):** the same create options as today, rearranged; no new capabilities. Calendar entry gets `/calendar/new` and `/calendar/[id]/edit` sharing one form.

**F. Remaining action screens.** §1.5 items 5–10.

**G. Finish & enforce.** Restyle `/applications` and pack import; replace `window.confirm`; bare `<select>`/checkbox
pass; one table component; global tone map. Add grep-based checks to the test suite: no `max-w-[` on `<main>`, no
`style=`, no hex, no `window.confirm`, no `?compose=`. Update the README's Styling progress and point it at the
guidelines.

---

## 3. Decisions (2026-12-18, product owner)

1. **Widths:** `form` 720 / `content` 880 / `wide` 1180. Agreed.
2. **Event creation: UI only in this work.** What can be created stays as it is: the same sources, "copy" still
   means the most recent event, and no new fields or capabilities. Slice E reorganises the existing options onto
   their own screen with a live preview, and nothing else. Functional changes are a separate pass later: copying any
   past event, the spatial-plan checkbox, rename/change type in settings, and merging pack import into "Start from".
3. **Budget: separate screens, not tabs.** Follow the prototypes. Separate screens are the better pattern,
   particularly on mobile.
4. **Preview:** a client component calling a server action on debounced input is fine.
5. **Profile:** four sub-screens (edit, contact, traits, privacy) under a summary hub.

---

## A as built (2026-12-18)

Everything listed under slice A, in `src/components/ui/` (`Page`, `Section`, `Form.tsx`, `FlashBanner`, `EmptyState`,
`ConfirmDialog`, `RadioField` in `kit.tsx`, `PageHeader`'s `back`/`breadcrumbs`) plus `(app)/loading.tsx`,
`(app)/error.tsx`, `(app)/not-found.tsx`, root `not-found.tsx`, the `:focus-visible` ring and `--danger-fg`.
Unit tests in `tests/ui-frame.test.ts` (Field's aria wiring, FlashBanner's roles and key table, the three widths).

**Pilot:** the three budget sub-pages (`edit` → `form`, `import` → `wide`, `sections/[sectionId]` → `content`) moved
onto `Page`, with the way back in `PageHeader`'s `back` slot instead of a ghost button in `actions` — the top-right
back button the product owner reported. `BudgetScreen.tsx`'s own Cancel-in-actions is left for slice D.

**Not done in A, deliberately:**
- **Touch targets** (§12's 40px on coarse pointers) — done in B.
- **Pages that throw `NotFoundError` instead of calling `notFound()`.** `/tasks/[id]` with an unknown id lets the
  `AppError` escape `getTask`, so it lands on the new error page ("This page didn't load") rather than the not-found
  page. That was already the behaviour (it used to be Next's bare default error page) — fixed in B.

**Found while verifying:** `BUTTON_DESTRUCTIVE` set white text on `--danger`, which in the dark theme is a pale red
(#f08a80): 2.4:1. It now uses `--danger-fg` (white in light, the page background in dark, about 8:1).

## B as built (2026-12-18)

Every `(app)` page (62 files, plus `BudgetScreen.tsx` and `DocPageShell.tsx`) renders `<Page width=…>` and a
`PageHeader`; no page writes its own `<main>` or `max-w-[…]` frame any more. Done by four Sonnet workers on disjoint
page groups against one brief, then reviewed and checked centrally.

- **Widths.** `wide`: board, calendar, tasks/[id], members/data, spatial-planning, recruitment/availability,
  budget import. `form`: propose, tasks/[id]/edit, members/import, assemblies/new, scheduling-polls/new,
  documentation/new, documentation/[id], documentation/orchard (+ its pages), profile/notifications, feedback,
  task-pack import, budget edit. Everything else `content`. `/profile` went from 480px to 880 (it is split into
  sub-screens in slice C).
- **Back links** in the header slot on every child page (members/[id], members/import, members/data, assemblies/*,
  scheduling-polls/*, tasks/[id] → Board, tasks/[id]/edit → the task, propose → Board, contribution/[id],
  documentation/*, kitchen/recipes/*, recruitment/availability, recruitment/mediation, community-check,
  profile/notifications, budget/contributions, event settings → Manage events, task-pack import). The old hand-rolled
  `←` links and every "Back" button in header actions are gone, except `BudgetScreen`'s compose-mode Cancel buttons
  (slice D).
- **One `<main>`.** AppShell already renders the page's `<main>`; every page rendered a second one inside it. `Page`
  is a `<div>`, and so are the `(app)` loading/error/not-found pages.
- **Not found.** Detail pages map `NotFoundError` to `notFound()`: tasks/[id], tasks/[id]/edit, contribution/[id],
  scheduling-polls/[id], assemblies/[id], documentation/[id]; members/[id] now calls `notFound()` instead of an inline
  "Member not found." banner.
- **Messages under the header.** Error/success banners that rendered above the title (event settings, tasks/[id],
  tasks/[id]/edit, recipe detail, documentation/[id]) now sit below it, so the back link is always the first thing.
- **Touch targets.** `BUTTON_*` get `pointer-coarse:py-2.5` (≈42px) and `BUTTON_ICON` 44px on touch screens —
  padding, not min-height, so button-styled inline links lay out as before. The `⋯` `ActionMenu` trigger (28px)
  goes to 44px too.
- **Calendar** month grid scrolls in its own box on narrow screens.

Verified in the browser against a throwaway database: 44 routes loaded for real (one `<main>` each, the intended
width, the intended back link; unknown task/member/poll ids render "Not found"); screenshots of the task page and
`/profile` on desktop and `/board` at 375px (buttons 42.5px, no horizontal overflow); no server errors.

**Still open from B's scope:** pages whose header has more than one filled primary (profile, tasks/[id], event
settings, kitchen, messages) are unchanged — they become right as their forms move to their own screens (C, D, F).

## C as built (2026-12-18)

`/profile` was one 480px page with 17 forms and 7 filled Save buttons. It is now a hub and five screens:

| Route | Type | Width | Holds |
|---|---|---|---|
| `/profile` | Hub | content | A summary card per part with a link to its screen; the outstanding-questions pointer; tiers (ask/withdraw/leave stay here, each is one button); event-type progress |
| `/profile/edit` | Form | form | "Your details": name, tags, time zone, date display, one **Save changes** that returns to the hub with `?notice=saved`; theme below the form (it applies on pick) |
| `/profile/contact` | Settings | content | Contact methods (edit per row, Delete through `ConfirmDialog`), add form with labelled fields, the delivery address in the header description, the `?verify=` confirm step |
| `/profile/traits` | Settings | content | "About you": languages, how you like to work, answers already given |
| `/profile/privacy` | Settings | content | Pending audience extensions and the consent purposes |
| `/profile/agents` | Settings | content | Connected agents (was a section at the bottom); own-member only — `notFound()` in View-as. Revoke goes through `ConfirmDialog`; "Connect an agent" is a section, not a `<details>` |

The four sub-screens agreed in §3 are edit/contact/traits/privacy; agents became the fifth because it already had
its own folder and actions, and notifications already was one.

- **Errors land where they were made.** Every profile action names its screen in `redirectWithError(err, path)`;
  agent actions go to `/profile/agents`. Revalidation is `revalidatePath("/profile", "layout")` everywhere that
  touched `/profile` (settings, questions, getting-started too) so every sub-screen refreshes.
- **Old links keep working.** Confirmation emails now link `/profile/contact?verify=…`; `/profile?verify=…` (mails
  already sent) redirects there. "Lives on your profile" links on /questions and getting-started, and the
  calendar's birthday entry, point at `/profile/traits`.
- **Frame fixes found on the way.** `Page` wraps its body in its own `<div>` so a body's first `Section`/`Fieldset`
  is `:first-child` (the header was a sibling, so `first:mt-0` never applied); `FlashBanner` carries its own
  `mb-6`, so pages don't wrap it.

Verified in the browser against a throwaway database: all seven screens (one `<main>`, intended width, `← Profile`
on each sub-screen, no screen with more than one filled button of its own); an invalid time zone shows its error
on `/profile/edit`; a valid save returns to the hub with "Saved." and the new values; `/profile?verify=` lands on
the contact screen's confirm step; deleting a contact method through the dialog at 375px, no horizontal overflow.

**Not changed (functionality, not frame):** each answer and each work-style axis still saves on its own, as before;
contact rows still edit inline. Both are candidates for the Modal pattern in slice F.

## D as built (2026-12-18)

The budget's Overview / Projects / Money tabs and its two `?compose=` modes are screens now. Each screen loads
through one `load.ts` (`loadBudget(cycleScope)`, the former top half of `BudgetScreen.tsx`); `chrome.tsx` holds the
shared notice, the not-on / which-event / no-budget screens and the header `⋯` menu. Every route also exists under
`/budget/fund/…` for the community's own budget.

| Route (under `/[cycleScope]/budget`) | Width | Was |
|---|---|---|
| `` (overview) | wide | Overview tab: title is the budget's name, one primary (Add an expense; Record a contribution where a member can't add expenses), `⋯` for Propose, Record a contribution/income/opening balance, Edit title and deadline, Import, My money, Community/Event budgets. Needs you, the ask beside a new **Your money** card, sections, then Projects and Money summary cards linking out, kitchen card |
| `/money` | wide | Money tab (totals, contributions, owed, loans, funding, ledger, CSV links, settling) |
| `/projects` | content | Projects/Proposals tab |
| `/projects/new` | form | `?compose=proposal` (keeps `?from=kitchen`) |
| `/expenses/new` | form | `?compose=entry`, now only an expense: Expense.dc.html's questions, "Who paid?" as one radio group for members (me–pay me back / the account, in a managed section / me–take it off my contribution), `?section=` narrows to one section's lines, `?line=` preselects |
| `/entries/new?kind=` | form | the other kinds the old entry form's "What kind of entry?" select offered: contribution, income, opening balance; a kind the viewer may not record is not found |
| `/sections/new` | form | the overview's "Add a section" `<details>` |
| `/sections/[id]` | wide | read view per Section.dc.html: back top-left, "Add an expense here" primary, Add a line, `⋯` Section settings; stat tiles; row `⋯` (Change, Move) and Remove via ConfirmDialog |
| `/sections/[id]/lines/new`, `/lines/[lineId]/edit`, `/sections/[id]/edit` | form | the inline Add-a-line, Change-line (`?edit=`) and Section-settings cards |

- **Old URLs:** `?tab=money|proposals` and `?compose=entry|proposal` on the overview redirect to the screen they
  meant, keeping their other parameters.
- **Redirects:** a successful action lands on the screen its notice is about (`NOTICE_SCREEN` in actions.ts: entry
  and loan notices → Money, proposal notices → Projects, the rest → overview). A refused one returns to the screen
  its form was on (read from the Referer, kept to this budget's own paths, with its `section/line/kind/from`
  prefill); section/line actions name their screen explicitly. The only action change is that `recordEntryAction`
  also reads the member form's single `paidHow` radio and maps it onto the existing `paidBy`/`asContribution`.
- **Prototype visuals:** the ask is a 48px display figure with three tier tiles (base tinted, projects plain,
  everything dashed) and a collected bar with tier ticks; "Lines known" mini bars; card titles are h2 throughout;
  Needs you is a neutral card with count tags; shared-mode balances show by default and its three forms are Modals;
  a proposal's loan share is a Modal.
- **One primary per screen:** Publish the ask, Confirm (ledger rows) and Ask the community's budget are secondary.
- Dropped: "Budget authority is configured separately…" boilerplate; the tabs.

Verified in the browser against a throwaway database: 21 routes (event and community) for one `<main>`, width,
back link and a single filled button; legacy `?tab=`/`?compose=` redirects; a member adding an expense from a
section page (a bad amount returns to the same narrowed form with the error; a valid one, counted towards their
contribution, lands on Money with "Entry saved." and shows in the holder's Needs you); overview, Money and the
section page at 375px with no horizontal overflow (the section table scrolls in its own box).

**Left open:** ProposalCard's Edit is still a `<details>` (title, description, branch, line items: wants its own
`/projects/[id]/edit` screen) and the holder's approve/decline are inline forms — slice F. The shared-mode
"Record another payment" Modal has four fields, one over §4's guide. Ledger filters (Holder.dc.html) are not built.

## E as built (2026-12-30)

| Route | Width | Was |
|---|---|---|
| `/manage-events` | content | Now only the list; header has **New event** and Event types |
| `/manage-events/new` | wide | The form at the bottom of `/manage-events`, plus the separate "Preview a clone" form |
| `/manage-events/types` | content | The Event types section of `/manage-events` |
| `/[cycleScope]/settings` | content | The same fields, grouped: Dates and time zone / Joining / Capacity |
| `/calendar/new`, `/calendar/[id]/edit` | form | `?compose=1` and the per-row Edit `<details>`; one `CalendarEntryForm` |

- **Preview needs a start date.** `cloneMostRecentCycle` only resolves phases when it is given one, so a preview from
  an end date alone would show dates the new event doesn't get.
- **Packs stay a separate route** (decision 2). A type with a default pack offers it under "Start from"; the link
  carries the name, type and dates, but the import only uses the dates for its own preview.
- **`Dates and time zone`, not "Dates & place":** an event has no place field.
- **Refusals are form state, not `?error=`**, on the event and calendar entry forms, so the input survives.

**Left open:** lanes, phases, export and close on event settings still each have their own primary button, and phases
still edit in `<details>` (F). Event types still use the settings screen's disclosure cards (F, §1.5 item 9). Inviting
people to a calendar entry is still a `<details>` with three forms (F).

## G, first part, as built (2026-12-30)

`/applications` and `/task-packs/import/[packId]` are restyled. The pack import's preview is live too, through
`DatePreview`, the pane taken out of `NewEventForm`.

**Left in G:** `window.confirm` (PlotEditor ×2, DishRecipePanel), the bare `<select>`/checkbox pass, one table
component, the global tone map, and the grep-based checks, which can't pass until F is done.

## F, first part, as built (2026-12-30)

| Was | Now |
|---|---|
| Inline "File a report" on `/conflict-reports` | `/conflict-reports/new` |
| Inline resolve, pause and recuse inputs on each report | One dialog each; escalating and recusing yourself confirm |
| Inline "Create an invite link" on `/invites` | `/invites/new`, not the Modal of §1.5 item 7: it has up to six fields |
| "Close this event" form with an override checkbox | `ConfirmDialog` that states the unsettled budget |

- **A dialog has to be closed after its form's action.** Put `CloseDialogWhenDone` in the form; `ConfirmDialog` has it.
  Older dialogs that post back to their own page in permissions don't use it yet.

## F, second part, as built (2026-12-30)

| Was | Now |
|---|---|
| `/schedule?compose=1`, and Edit in a `<details>` | `/schedule/new`, `/schedule/[id]/edit`; one `ProposalForm` |
| `/shifts?compose=1` | `/shifts/new`, with `?fromTask=` |
| `/kitchen/recipes?compose=1` | `/kitchen/recipes/new` |
| `/kitchen?compose=request`, `=preference` | Two dialogs on the Suggestions tab: two fields each |

`/schedule` and `/shifts` use `FlashBanner`. The kitchen still has its own flags, and shift dates are still edited and
added in `<details>` in `MySeriesSection`.

## F, third part, as built (2026-12-30)

| Was | Now |
|---|---|
| Edit in a `<details>` on a budget proposal | `budget/projects/[id]/edit`, for events and the community fund; one `ProposalForm` |
| Approve and decline fields on every proposal card | Two dialogs; withdraw and close ask first |
| Change, reject, flag and correct in `<details>` on a budget entry | Dialogs |
| Lanes, and both phase forms, inline on event settings | `settings/lanes`, `settings/phases/new`, `settings/phases/[phaseId]` |
| Export fields on event settings | A dialog |
| Three invite forms in a `<details>` on a calendar entry | One dialog |

The budget still has its own success flags.

## F, last part, as built (2026-12-30)

| Was | Now |
|---|---|
| Questions, axes, purposes, forms: an editor inside every card | `/settings/questions`, `/trait-axes`, `/consent-purposes`, `/forms`: `new` and `[id]` screens (a purpose has no edit) |
| Lanes edited inside the Recruitment tab | `/settings/lanes`, the whole set at once |
| Tiers and branches as cards | `/settings/tiers/new`, `/settings/branches/[id]`; rename and add are dialogs |
| Event types as cards | Dialogs on `/manage-events/types` |

Settings that are one of a kind (`SettingsGroup`) stay on their tab. The branch-links cards do too: each is only a set of
ticks.

Shift dates came last: adding dates and editing one shift became dialogs, with date and time pickers, when tasks
started organising shifts. That finishes F.

## G, as built (2026-12-30)

- The survey for G found forms in `<details>` that F had not listed, mostly on the task page and its edit screen. They are
  screens or dialogs now.
- `window.confirm` and `prompt`, plain dropdowns with a saved value, tables, status colours and fixed inline styles are
  all on the shared pieces.
- `tests/ui-rules.test.ts` holds the rules that can be read off the source. Its exceptions: the
  site plan's drawing, month grids, two forms laid out as a matrix, and the cards on the settings page.
