# Handoff: Orchard design conventions

## Overview
Global visual conventions for Orchard (the Next.js app in the attached `Orchard/` codebase) — colors, type, spacing, radius, elevation, icons, and core component patterns — plus the mechanism for per-community branding (two accent colors + logo) and a personal light/dark preference. This is foundations only: no specific page layouts beyond the existing sidebar (`AppShell.tsx`) were redesigned.

## About the design file
`Orchard Design Conventions (reference).dc.html` is an **HTML design reference**, not code to copy verbatim. It's a Design-Components-runtime file (custom `{{ }}` templating, a `DCLogic` class) that won't run as-is in Next.js. Recreate the patterns it shows using React + Tailwind CSS, matching the codebase's existing conventions (see `src/components/nav/AppShell.tsx`, `src/app/globals.css`).

## Fidelity
High-fidelity for tokens (exact hex/formulas below) and component patterns (buttons, tags, forms, cards, table, banners, tabs, empty state). The rest of the app's pages (dashboard, board, settings, etc.) are currently unstyled server-rendered forms with inline styles — apply these conventions to them as a separate pass; they weren't individually redesigned here.

## Design system note
The original handoff bound Anthropic's **Nocturne** design system (dark, soft-8px-radius, Inter, mono-accent, outline-only buttons) and overrode some of its defaults: sharp radii, filled primary buttons, two independent accent hues, both themes.

**Those overrides were kept; Nocturne's *typography* and *palette* were not, and neither is its framing.** `globals.css` shipped all eight of Nocturne's hexes verbatim and the Tailwind `neutral` scale, on Inter at 13px — which is to say the app carried a specific, recognisable house style rather than a neutral starting point. That has been replaced wholesale: IBM Plex Sans and Fraunces for a warm grey ramp, a real type scale, and three distinct surfaces per theme.

**Treat this file as the authority on what the app looks like now, not as a record of what it looked like.** Where the two disagree, `src/app/globals.css` is right and this file is stale — fix this file in the same commit. The specific trap worth knowing: Tailwind's arbitrary `text-[var(--x)]` is ambiguous (it emitted `color` for a size token and silently reset 1,436 sites to the 16px browser default). Size tokens are always written `text-[length:var(--text-body)]`.

## Design tokens

All values below are CSS custom properties in the reference file. Recommended integration: compute them server-side from the `community` row and the signed-in member's theme preference, and either (a) render them as inline CSS custom properties on `<body>`/a root wrapper so Tailwind's arbitrary-value syntax (`bg-[var(--accent-1)]`) and plain `style` props can consume them, or (b) generate a `<style>` block with the resolved values. Static/neutral values can stay as plain Tailwind classes (`bg-neutral-50`, etc.) — only the two accents and the light/dark switch need to be dynamic.

### Surfaces and neutrals
Three distinct surfaces per theme, not one. The old ramp had `--bg` and `--surface` both `#ffffff`, so every card was separated from the page by a hairline alone and the layout read as a wireframe. The new ramp is a warm grey (a few points of yellow), not Tailwind's `neutral` — `#fafafa`/`#e5e5e5`/`#737373` is the single most recognisable "unstyled AI app" surface there is.

Light: `bg #f7f5f0` · `surface #ffffff` · `surface-sunken #f1eee7` · `border #ddd8cd` · `border-strong #c4bdae` · `text #1c1a15` · `text-muted #6b6659`
Steps 50–800: `#faf8f4 #f2efe8 #e4e0d6 #d2ccbe #a39c8c #7b7466 #5c564b #443f37 #2a2721`

Dark: `bg #14130f` · `surface #1e1d18` · `surface-sunken #26241e` · `border #38352c` · `border-strong #4d4940` · `text #ece9e1` · `text-muted #98948a`
Steps 50–800: `#1e1d18 #26241e #302d26 #403c33 #5c574b #7d7768 #98948a #c0bcb1 #e0dcd3`

All text/background pairs clear WCAG AA: `--text` on `--surface` is 17.4:1 light / 14.1:1 dark, `--text-muted` 5.4:1 / 5.6:1, and each status colour on its own soft background is 5.6:1 or better.

### Accent 1 & Accent 2 (community-set, any hex)
Each accent derives a small ramp at runtime via CSS `color-mix()` — no need to store a full ramp per community, just the two base hex values:
- `soft`: `color-mix(in oklch, {accent} 10%, {surface-base})` (10% light theme, 20% dark theme)
- `softer`: same at 6% / 12%
- `border`: `color-mix(in oklch, {accent} 45%, {surface-base})`
- `hover`: `color-mix(in oklch, {accent} 88%, black)` light theme, `color-mix(in oklch, {accent} 85%, white)` dark theme
- `active`: same pattern at 78% / 72%
- `fg` (text on filled accent): `#ffffff` — **validate the picked accent is dark/saturated enough for white text** when building the Settings picker (reject or warn on very light/pale picks)

Defaults if a community hasn't set one yet: Accent 1 `#3a6cd9` (cobalt), Accent 2 `#8a3fa8` (plum).

### Status colors — fixed, never themed by community accent
Light: danger `#a8322a` / soft `#fdf1f0` / border `#f2cdca` — warning `#8a5a00` / soft `#fdf8ec` / border `#f0dcae` — success `#2c6b45` / soft `#eff8f1` / border `#bfe3cd`
Dark: danger `#f08a80` — warning `#e0a63f` — success `#6fc48c` (soft/border: the same accent-style `color-mix` pattern against the dark surface at 20%/40%)

These were Tailwind's `red-600`/`amber-700`/`green-700` verbatim. Every pair is now darker and slightly desaturated at the same role, so a status colour on its own soft background clears 5.6:1 rather than sitting at the edge.

### Typography

**Two families and a mono, each with exactly one job.**

- **`--font-body` — IBM Plex Sans** (variable) for the interface. Every control, every label, every line of body copy.
- **`--font-display` — Fraunces** (variable) for anything that is a *heading*: `h1`–`h4`, the community wordmark, the landing hero. Applied as a base rule, not per call site — opt one out with `font-[family-name:var(--font-body)]` where a serif genuinely doesn't fit (a figure in a stat tile).
- **`--font-mono` — IBM Plex Mono** (400/500 only) for figures that are *identifiers* rather than prose: ids, paths, counts, anything someone may have to read aloud or type back.

Fraunces rather than Newsreader because its optical-size axis lets one family set a 32px page title and a 16px card title without one being a shrunken copy of the other. Its `WONK` axis is pinned off — that's the character, and also what makes it read as a display face, and this is an all-day tool.

**The scale.** Named tokens in `globals.css`, consumed as `text-[length:var(--text-body)]`:

| Token | px | For |
|---|---|---|
| `--text-hero` | 40 | the landing page only |
| `--text-display` | 32 | page title (`h1`) |
| `--text-title` | 22 | section heading (`h2`) |
| `--text-heading` | 16 | card/subsection heading (`h3`) |
| `--text-body` | 15 | **body copy — the default** |
| `--text-meta` | 13 | caption, hint, secondary line |
| `--text-micro` | 12 | table header, chip, disclosure |
| `--text-nano` | 11 | badge numerals |

**Body is 15px.** The old scale had **689 uses of `text-[13px]`** and 350 of `text-[12px]` — 13px wasn't a decision, it was what fits. The tail of the new scale is kept deliberately: small is correct for a caption, and it was wrong for everything else. Every page is one token change away from a different body size now; that is the point of doing this at the token layer.

`--tracking-display` (`-0.02em`) and `--tracking-title` (`-0.015em`) tighten large text, which is most of why a heading reads as set rather than as the first tag in the markup.

**Two traps, both of which cost real time:**
1. `text-[var(--text-body)]` is ambiguous — Tailwind emits `color` for it, not `font-size`, and every affected element silently falls back to the browser's 16px default. Always write `text-[length:var(--text-body)]`. Only *size* tokens need the hint; colour tokens (`text-[var(--text-muted)]`) are fine as-is.
2. Base styles must live inside `@layer base`. Unlayered CSS outranks every `@layer utilities` rule regardless of specificity, so an unlayered `h1 { font-size }` silently beats Tailwind's own utilities.

### Spacing (balanced density)
`space-1..8` = `4px 8px 12px 16px — 24px — 32px` (space-5/7 unused, kept sparse intentionally).

### Radius — sharp, kept from the original overrides
`sm 3px` (checkboxes, small tags), `md 5px` (buttons, inputs, cards), `lg 5px` (dialogs — same as md, no larger radius anywhere). No pill shapes except an optional small round status dot. People are the other exception: a member is a circle (`Avatar`, `src/components/ui/Avatar.tsx`), and nothing else is. The old 2/4/4 was fractionally too tight against the new warm neutrals; 3/5/5 is the same decision, not a reversal of it.

### Elevation
Reserved for the three things that genuinely float — the `⋯` overflow menu, the mobile drawer, a modal. A card that means nothing does not cast a shadow; the surface/border tokens carry it.

Light: `sm 0 1px 2px rgba(28,26,21,.07)` / `md 0 2px 6px rgba(28,26,21,.09), 0 1px 2px rgba(28,26,21,.06)` / `lg 0 12px 32px rgba(28,26,21,.16), 0 2px 8px rgba(28,26,21,.08)`
Dark: `sm 0 0 0 1px #38352c` / `md 0 0 0 1px #403c33, 0 8px 24px rgba(0,0,0,.5)` / `lg 0 0 0 1px #5c574b, 0 20px 48px rgba(0,0,0,.6)`

### Icons
**Phosphor** (phosphoricons.com), Regular weight, 20px in grids / 16px inline. The **Fill** weight, tinted Accent 1, is reserved for the active/selected state only (e.g. the active sidebar item) — never for a default icon. This replaces the app's current hand-rolled `Icon.tsx` SVG paths; recommend `@phosphor-icons/react` and retiring `Icon.tsx` once every call site is migrated (grep `nav-config.ts`'s icon keys for the mapping).

## Components
See the reference file for exact markup/states of each — reproduce as Tailwind + inline `style` (for the two accent-driven properties) React components:
- **Buttons**: primary (filled Accent 1, white text), secondary (neutral outline), ghost (Accent 1 text, no border), destructive (filled danger), icon button (36×36, icon only), disabled (45% opacity).
- **Tags/status badges**: rectangular (radius-sm), neutral/Accent-1/Accent-2/warning/danger/success variants — used for task status, roles, flags.
- **Form fields**: text input, select, textarea, checkbox (custom square with check icon, not the browser default), radio (custom dot), segmented control (2–3 options) — border/focus states in Accent 1.
- **Cards**: kicker/title/body/meta pattern (matches `TaskCard.tsx`'s content shape) plus an elevated variant.
- **Table**: uppercase 11px muted header, row hover tint, bottom-rule per row.
- **Sidebar**: extend `AppShell.tsx` — logo slot replaces the "Orchard" text wordmark when a community sets one (falls back to the community name set in the display face at `--text-heading`/semibold); active nav item becomes Accent-1-soft background + Accent-1 text + Fill-weight icon (currently `bg-neutral-200/70` neutral).
- **Banners**: info (Accent-1-soft, e.g. the View-as banner), warning (fixed amber, e.g. On-site mode), danger (fixed red, e.g. conflict alerts) — same three-banner pattern already used in `AppShell.tsx`, just restyled onto the new tokens.
- **Tabs**: underline style, Accent 1 on the active tab.
- **Filters**: one `FilterBar` (`src/components/ui/FilterBar.tsx`) wherever a list is filtered — a "Filters" button with the active count opens a `Modal` of controls, and each active filter is a rectangular accent-soft chip with an × (never a pill). Pages describe fields; the bar holds no state.
- **Empty state**: centered icon + line + ghost action, dashed border container.

## Interactions & behavior
- Hover/active/focus states are all token-driven (see `hover`/`active` accent steps and `:focus-visible`-equivalent Accent-1 border/outline) — no browser-default focus rings.
- **Theme is personal, not communal**: default from `window.matchMedia('(prefers-color-scheme: dark)')`, with an explicit override stored per-member (e.g. a nullable `theme_preference` enum column on `member`, or simplest: client-only `localStorage`, no DB/round-trip needed unless cross-device sync matters). Give it a control on `/profile`, not `/settings`.
- **Accent 1, Accent 2, and logo are communal**: set once by whoever holds Admins, on `/settings`, applied for everyone.

## Task UI grammar

Decided 2026-09 with the product owner. This is the component-level grammar for everything task-shaped — cards, the task detail page, and any future list/dashboard surface that renders tasks. It builds on the tokens/components above; it doesn't replace them.

### Action hierarchy — one primary, everything else in a menu
Every task surface shows **at most one primary action** (state-dependent) plus at most one secondary; all remaining actions live in a `⋯` overflow menu (`src/components/ui/ActionMenu.tsx`, a client dropdown — the one place a real dropdown is used). Menu items that need input (e.g. Park's date+note) are not menu rows — they're a `<details>` disclosure containing the form.

The same grammar is used on the Kitchen page: its primary action stays **Suggest a recipe**, and the community-wide **Recipe box** is a single row in Kitchen's `⋯` menu rather than a competing button or a new nav entry. The box's own pages put **Add to meal plan…** behind a `Modal` for the same reason — one primary per surface, with input-bearing actions disclosed.

**Task config is edited on its own screen.** Everything that *configures* a task — the details form (title, description, branch, event, phase, effort, capacity, critical, tags), requirements, dependencies, milestone add/edit/remove, permission grants — lives at `/tasks/[id]/edit`, reached via the ⋯ menu's "Edit task…" (docs/plans/task-interface-plan.md D1–D2). The detail page itself carries no config edit panels: it keeps *state actions* (claim/finish/park/resume/release, milestone mark-done, confirm/reject-pending) and *content* (the wiki summary, comments, resources), which are the work, not the settings. `<details>` remains the pattern for input-needing action disclosures (Park, split-subtask), not for config.

**Slot-management actions live in "Who's on it", not the header menu.** Join requests, nominate and waive-and-claim are about *who holds a slot*, so they sit in the detail page's "Who's on it" section rather than the viewer-state-driven header actions. Nominate is offered on any non-endorsed, non-done task — waiting ones included — and at capacity the form states that nominating adds a slot (N → N+1), which the nomination then does in the same transaction as the claim (D5). Board cards link to it from the ⋯ menu ("Ask someone about a slot…") for coordinators and current holders.

| Task state (for the current viewer) | Primary | Secondary | Menu |
|---|---|---|---|
| Unclaimed, eligible | **Claim** | — | Escalate (coord only) |
| Claimed, mine | **Finish** | Park (disclosure w/ form) | Release, Escalate |
| Claimed, mine, attention-flagged | **Still on it** (detail page nudge panel) | — | Park, Finish, Release |
| Waiting, mine | **Resume** | — | Mark done, Re-snooze, Release |
| Claimed, not mine, has room | **Request to join** | — | Shadow, Escalate |
| Any, not mine | — | Shadow | Escalate (coord only) |

### Status iconography — one icon, two channels
Status and attention are orthogonal, so they share one visual element: **shape = lifecycle status, color = attention level**.

| | ok | soft | hard |
|---|---|---|---|
| Unclaimed | `Circle` gray | amber | red |
| Claimed | `PlayCircle` accent-1 | amber | red |
| Waiting | `PauseCircle` gray | amber | red |
| Done | `CheckCircle` green | — | — |

- **Escalated overrides the shape** → `Megaphone`, red. It's a manual coordinator action, a different kind of thing from automatic staleness.
- **View-dependent visibility**: the status icon only appears where tasks of *mixed* status render together (dashboard, contribution, coverage groups, search). On kanban the column already carries status — an icon there is noise. `TaskCard` therefore takes no status icon; it keeps the 3px colored left border as its attention signal plus the word-tag on non-ok tasks.
- Color is never the *sole* attention channel (the word-tag always accompanies non-ok), so colorblind users are covered.
- **Known risk**: a community accent-1 too close to amber/red would collide with the attention tints on the claimed icon. Accepted for now; the escape hatch is rendering status icons in the neutral ramp and reserving hue for attention only.

### Metadata — icon chips
Task metadata renders as small icon+value chips, not a `·`-separated sentence: `GitBranch` branch · `Clock` effort · `Users` capacity · `Ticket` event · `CalendarBlank` deadline/check-in. Used on cards (one wrapping row) and under the detail-page title. The event chip is `Ticket` rather than a recurrence glyph (`ArrowsClockwise` was the original) to match the nav — "Event" means one discrete occasion a member attends or holds a place at, which is what a ticket is, and the same `TicketIcon` now serves `CycleChip` and nav-config's `cycle` key alike.

The capacity chip renders **slot dots** `●●○` for capacity ≤ 5 — a gap should be scannable, not arithmetic (docs/plans/task-interface-plan.md D4); empty dots are muted, or danger on a critical task. Above five slots it falls back to the numeric `1/6` count, and an uncapped task shows the holder count. The detail page's "Who's on it" section is the same idea at full size: filled and *empty* slot rows, shadows as a distinct learning-alongside row, and the slot-management actions (join requests, nominate, waive) in one place (D3).

### Terminology — UI copy speaks outcomes, not schema
| Internal value | User-facing copy |
|---|---|
| `open` | Open to claim |
| `request` | Ask to join |
| `coordination_approved` | Requires approval |
| `community_endorsed` | Chosen by endorsement |
| `individual_gate` | Required of each person |
| `group_coverage` | Someone on the team must have this |
| `soft_priority` | Helpful, not required |

Canonical mapping lives in `src/lib/format.ts` (`OPENNESS_LABELS`, `REQUIREMENT_MODE_LABELS`) — never inline these strings.

### Copy — say what a control does, not why it is built that way
Every piece of UI copy answers one question: **what does this control do?** Not *why* it works this way, not what the design rejected, not which reading of the spec it implements.

The reasoning goes in the code as a comment, next to the code, where the next person changing it will actually hit it. It does not go in the interface.

| | |
|---|---|
| **Write** | "Four ways in. What someone declares picks the lane, and this is what each lane does about it." |
| **Don't write** | "Both waiting periods live here rather than on a lane. That's deliberate: stacking them would mean two timers and two sets of people who'd each think they owned the decision." |

Three failure modes to watch for, all of which are really the same one — the reasoning was interesting, so it went on the page:

1. **Design rationale.** "These are the community-wide, event-independent doors." A reader does not know there are per-event doors unless they need one; if they do, the page that has them says so.
2. **Rejected alternatives.** "The interview stage used to be something that either always happened or was skipped." A member reading a toggle cannot act on the history of a toggle.
3. **Spec citations and self-justification.** "That's a real choice, not a bug." Nobody was going to conclude otherwise from the number in front of them.

**The one exception.** Keep a sentence of *why* on the page when the behaviour is genuinely counter-intuitive enough that a reader will otherwise form a wrong belief about it — the setting looks inert but isn't, or a value looks like it means the opposite of what it does. The bar is "a reader will think something false", not "there is a good reason". Two lines maximum, and if you need a third, it belongs in a comment.

There is a version of this that argues for more text: settings screens are read by people who did not build the thing, and an unexplained threshold is a threshold nobody can reason about. Both are true, and the resolution is that *state* is always visible without opening anything (what it is set to right now) while *rationale* is not. Someone deliberating needs to see the current value and what it does; they do not need the argument for why it was placed in the second section.

A corollary worth stating, because it is the same rule applied to comments: **comments explain why, copy explains what.** `src/lib/settings/history.ts` carries a long comment on why a departed actor is unrepresentable; the History tab says nothing about actors leaving. Neither is a lie and neither is redundant, because they are for different readers.

### Contextual strip — what earns the top of the task page
Only *actionable-right-now-for-this-viewer* content appears above the standing content, in this priority order: (1) attention flag + response actions, (2) waiting check-in due + response actions, (3) coordinator self-assign confirmation, (4) cross-cycle mismatch, (5) my pending join request, (6) overdue/upcoming milestone. Nothing else earns a top slot without explicit discussion — that discipline is what keeps the page from becoming a wall again.

### Card density
- Description clamps to 2 lines (full text one click away).
- Requirements summarize: unmet `individual_gate` items listed (danger), met ones collapse to "N of M met"; `group_coverage` keeps one status line each; `soft_priority` is hidden on cards (shown on the detail page).
- The park form is never always-visible — it lives behind its disclosure.

### Task detail page — two-column, collapsing
`lg` and up: main column (description, notes/wiki/comments inline — never tab-gated, per spec — subtasks, people/coordination sections) + 300px right rail (status/actions card, holders, requirements summary, milestones, dependencies, admin-ish disclosures like permissions/cycle-change). Below `lg`: the rail stacks under the main column — nothing is lost, actions stay in the always-top page header. The old 6-tab bar is gone; sections replaced it.

## Data model changes needed
- `community`: add `accent_primary text`, `accent_secondary text` (hex strings), `logo_url text` and `logo_url_dark text` — one hosted image per theme, each nullable, with the other used as the fallback (or a stored-asset reference, matching however the codebase handles uploads — none exists yet for images, so this may need a small upload/storage utility).
- `member` (optional): `theme_preference text` enum `system | light | dark`, default `system` — only if cross-device sync of the preference is wanted; otherwise skip and keep it `localStorage`-only.
- `/settings`' existing "Community" `fieldset` form (`src/app/(app)/settings/page.tsx`) is the natural place for the two accent color inputs (`<input type="color">`) and a logo upload/URL field, next to `updateCommunityAction`.

## Assets
No logo asset exists yet — it's a per-community upload, empty by default (falls back to the community's text name). Phosphor icons are a CDN/npm dependency, not a bundled asset (`@phosphor-icons/react` on npm, or `@phosphor-icons/web` for a CSS/class-based approach if avoiding a React dependency).

## Files
- `Orchard Design Conventions (reference).dc.html` — the full HTML reference (open in a browser; view source for exact markup/values).
- Target codebase files to update: `src/app/globals.css` (font import, remove hardcoded `system-ui`), `src/components/nav/AppShell.tsx` (sidebar restyle + logo slot), `src/components/nav/Icon.tsx` (retire in favor of Phosphor), `src/app/(app)/settings/page.tsx` + `actions.ts` (add accent/logo fields), `src/db/schema/community.ts` (+ migration for the new columns).

## Styling progress
**Finished 2026-12-30**, except shifts. What a screen is made of and how it behaves is in [`../ui-guidelines.md`](../ui-guidelines.md), and `tests/ui-rules.test.ts` fails when an old pattern comes back. The list below is the record of how it got here.

Living checklist — update it in the same commit whenever a page/piece moves from ⬜ to ✅, so any session can tell at a glance what still needs a pass. "Restyled" means: onto the tokens below (colors/type/spacing/radius via CSS custom properties, not hardcoded hex/`system-ui`), sharp radii, Phosphor icons where the page has icons at all — not necessarily a re-layout of the page's actual content/fields.

**Foundations — done**
- ✅ Design tokens (`src/app/globals.css`): warm neutral ramp, three distinct surfaces per theme, accent-1/2 ramps, status colors, spacing/radius/shadow, both themes.
- ✅ Typography: Fraunces (display) + IBM Plex Sans (body) + IBM Plex Mono (identifiers) via `next/font` (`src/app/layout.tsx`), on an eight-step `--text-*` scale applied as `text-[length:var(--text-body)]`. Replaced Inter on a 13px-everywhere scale; see the Typography section above.
- ✅ Identity: `public/icon.svg` (the Orchard mark — the fallback favicon and home-screen icon when a community hasn't uploaded its own), the community wordmark set in the display face in the sidebar and as the landing hero, and `<title>` generated from the community's name (`generateMetadata`) instead of the literal `"Orchard"` every install shared.
- ✅ Icons: `@phosphor-icons/react` installed; `src/components/nav/phosphor-icon-map.tsx` maps existing nav icon keys. `src/components/nav/Icon.tsx` (the old hand-rolled SVGs) has since been deleted (Batch 5).
- ✅ Community branding: `community.accentPrimary`/`accentSecondary`/`logoUrl`/`logoUrlDark` columns + migration, settings-page color/URL inputs (the logo inputs state their expected pixel size and assume a wide wordmark, with the height fixed and width following the image), dynamic `--accent-1`/`--accent-2` injected inline on `<html>` in the root layout (falls back to the documented cobalt/plum defaults when a community hasn't set its own). Light and dark logos are plain hosted-image URLs, one per theme, with the other theme's logo used when only one is set — no upload/storage utility exists in this codebase, building one is still out of scope.
- ✅ App icon upload: a community uploads one PNG in Settings → General → Look, and `src/lib/settings/community-icon.ts` generates the browser-tab sizes (16/32/48 + `favicon.ico`), Apple touch icon (180), install sizes (192/512), and a maskable 512. The bytes live in `community_icon` (database, not disk — so a database backup is a complete backup), served by `/api/community/icon/[variant]` and `/favicon.ico`; `src/app/manifest.ts` points the home-screen install at the same set. Without an upload the Orchard mark from `public/icon.svg` is generated into the same routes.
- ✅ Personal theme preference: `data-theme="light"/"dark"` override on `<html>`, `localStorage`-only (no DB field — matches the README's own "skip unless cross-device sync matters"), a System/Light/Dark control on `/profile` (`ThemeToggle.tsx`), a blocking init script in the root layout to avoid a flash.

**Shared UI kit** — `src/components/ui/kit.tsx`: `Tag`/`Tone`/`STATUS_TONE`/`ATTENTION_TONE`, `Banner`, `CheckField`, `RadioField`, and `BUTTON_PRIMARY`/`BUTTON_SECONDARY`/`BUTTON_GHOST`/`BUTTON_DESTRUCTIVE`/`INPUT`/`SELECT`/`CARD`/`LABEL` class-string constants. Extracted once the same button/tag markup started repeating verbatim across dashboard/board/task pages — reach for these instead of re-typing the token classes on any new page.

**`SelectField` (`src/components/ui/SelectField.tsx`) — use it instead of a bare `<select defaultValue={…}>`.** A plain `defaultValue` on an uncontrolled select is a *mount-time* default that React never re-applies, so after a Server Action's `revalidatePath` the page re-renders with fresh data and the dropdown still shows the pre-save value — the save looks rejected when it succeeded. `SelectField` remounts on the value (`key` + `defaultValue`) so it tracks the server. Text inputs and checkboxes don't need it: React does `setProp` on `defaultValue`, and the person saving is the one who last touched the control. The full reasoning, including the react-dom branch that causes it, is in the component's own comment — read it before "simplifying" the `key` away.

**Nav pattern — two header styles, and two defaults, picked per group**: `NavGroup.headerIsLink` (`nav-config.ts`) decides which header style, and `NavGroup.defaultOpen` decides whether it starts expanded. `true` (`headerIsLink`): the header becomes a real link (icon + label, styled like Dashboard/Calendar) to its "main view" — `NavGroup.href` when set, else its first item — with a separate chevron button just for expand/collapse, and sub-items render without icons (indented text only) *and without the pin toggle* (items only get pinned as a whole via the group header/hub, never individually), since these items are lightweight views into one domain, not individually meaningful destinations to pin. Tasks (`/board`), Community (`/community`), and Communication (`/communication`) have genuine hub pages; Library is a deliberate header-only destination at `/documentation` (the documentation/wiki surface, not the separate Task Pack library). Absent/`false` (`headerIsLink`): the header stays a plain uppercase toggle-only label, every item keeps its own icon, and every item keeps the pin toggle — pinning is deliberately a Modules-only affordance now, since each item there is a full, independently pinnable module unlike the lightweight views above. Decided after the user tried the initial everywhere-the-same version live and it didn't fit Modules or the pin affordance. See `AppShell.tsx`'s `NavGroupBlock`.

**…and the defaults follow that same distinction**: a `headerIsLink` group starts **collapsed**, Modules starts **open** — because the flag already encodes "this row is a destination first", and expanding them all made the sidebar a wall of indented text that duplicated hubs the headers already link to. `defaultOpen` is a fallback behind each member's own explicit per-group choice, so changing a shipped default never overrides someone who already opened or closed it. This is why the sidebar's persisted state is a per-group *chosen state* (`groupOpenOverrides`, `orchard.sidebar.groupOpen.v2`) and not the older *set of closed groups*: a closed-set can only ever grow, so a group defaulting to closed could never be opened again. The v1 `closedGroups` key is read once and converted so existing sidebars don't reset. Verified live: defaults on a clean profile, a group opened by click and surviving a reload, the legacy key converting, and Modules still expanded with its items visible.

**Icons**: a few Modules icons were swapped after review to stop colliding or read better — Budget is now a piggy bank (was a coin), Conflict reports is a handshake (was a shield, which collided visually with Sensitive data's — also a shield, kept), Event schedule is a calendar-with-heart and Shifts a clipboard-with-text (both were a plain calendar, colliding with each other and with the top-level Calendar nav item). Tasks' 7 sub-items still all share the checkbox icon and 4 of Community's share the people icon, but that's no longer a live concern now that those two groups' items aren't individually pinnable — the only place a shared icon could have surfaced twice at once.

**Restyled**
- ✅ Sidebar / `AppShell.tsx` — nav rows, banners, icon-button chrome, mobile drawer, community name/logo slot, the two-style group-header pattern above.
- ✅ `/dashboard` — plus the declare-joining surfaces added on top: the same "Current and upcoming events" cards when the nav switcher isn't narrowed to one event, or a top-of-page "You're not down as coming for *event*" ribbon (one button, and nothing at all once you've said you're coming) when it is. Both share `EventParticipation.tsx` with `/community`, and both hand over to `/questions` when the event has questions of its own.
- ✅ `/questions` — new page aggregating every unanswered ProfileQuestion, grouped by scope (once-ever / this event / this phase), with `?cycle=` focus so the declare-joining controls can send someone straight to one event's questions. **No nav item**: it's a supporting page, not a destination, and its count rides the Dashboard badge (folded into `taskBadgeCount`) alongside a Dashboard element above the feed. Its per-question form is `src/components/ProfileQuestionForm.tsx`, now shared with `/profile` and the Dashboard's onboarding panel (which previously had its own near-copy).
- ✅ `/board` (+ `TaskCard.tsx`, `BranchFilter.tsx`, `TagFilter.tsx`) — "the main task view": one primary Propose a task action plus a board overflow for Proposals/My contribution/Input rounds (+ Coordination/Escalation for a coordination holder) and shared batch Claim/Export/Move actions. Kanban columns get uppercase muted headers with a count Tag; each TaskCard is a proper token-styled card with tone-colored attention/critical Tags and Claim/Release/Finish/etc. as real primary/secondary buttons.
- ✅ `/propose`, `/proposals` (+ `ProposalCard.tsx`), `/contribution` (+ `[id]`, + `ContributionCategories.tsx`), `/coordination`, `/escalation`, `/scheduling-polls` (index), `/scheduling-polls/new`, `/input-rounds`
- ✅ `/tasks/[id]` — the big one (~1300 lines: candidacy, coordination, subtasks, shadows, requirements, notes, milestones, questions, and more). A new "Schedule a poll" button in the top action row links to `/scheduling-polls/new?branchId=…&title=…` (pre-filling that task's branch and title) — offered on every task, not conditionally, since there's no field on Task to condition it on; say if you'd rather it were scoped tighter. `MilestoneDateFields` (the shared fieldset both the add- and edit-milestone forms use) restyled too.
- ✅ `/community` — the Community group's hub at `/community`, with its own links to Members/Assemblies/Settings, an Invite-a-member action when Recruitment is enabled, a compact community snapshot, the "Current and upcoming events" cards (`src/components/EventParticipation.tsx` — one long horizontal card per open event, with dates, the coming count out of capacity, and a one-click Coming/Maybe/Not coming control), and an "Open Assemblies" section (`CommunityAssembliesSection.tsx`) listing every un-closed Assembly with its phase, closing countdown, how many items you've answered, and a "Waiting on you" tag on the ones `isAwaitingMyAnswer` flags. A passive listing, not a notification — spec.md's "no built-in urgent notification, on purpose" rules out pushing, not showing, and this is the same treatment the events cards above already get. Ordered outstanding-first, then by which closes soonest. `/members` is intentionally only the member directory; it is not a second Community hub. Events has no nav item at all — it left the Community group, then the top level, and now sits in the view-scope switcher's own dropdown as "Manage events" (see nav-config.ts), so the hub links to it are the way in.
- ✅ `/settings` — fully restyled and split into 9 tabs (General/Coordination/Modules/Recruitment/Branches/Cycles & Tiers/Profile & Privacy/Forms/Members), selected via `?tab=` (a plain `<Link>` bar, no client JS). Those were later consolidated into the current 7 tabs — Branches in General, Tiers in Access & permissions, Coordination + Modules in Operations — with event types moved to `/manage-events` and Members replaced by History. This was a real backend split, not just a visual one: the old single `updateCommunityAction` covered ~15 concerns in one form/one submit, which would have silently wiped fields on other tabs if just given a tabbed UI on top (several fields are checkboxes/arrays whose "absent from this submission" means "turn off," not "unchanged"). Split into `updateGeneralSettingsAction`/`updateCoordinationSettingsAction`/`updateModulesSettingsAction`/`updateRecruitmentSettingsAction` (`actions.ts`), each parsing only its own tab's fields through the same shared `updateCommunityInput`/`updateCommunity()` (untouched) — every field lives in exactly one tab's action, so there's no cross-tab overwrite risk. `redirectWithError` gained a `tab` param so an error redirects back to the tab that produced it. Verified live by toggling a Modules checkbox, saving, and confirming General/Coordination/Recruitment's own DB columns were byte-identical before and after. **Real bug caught during that verification**: a shared `CheckField` helper didn't accept a `value` prop, so all of Modules' checkboxes (which share one `name="modulesEnabled"`) silently got the same generic `"on"` value instead of their own module key — would have broken module enablement on save. Fixed before shipping.
- ✅ Settings moved out of the sidebar's old fixed bottom slot (next to the profile/logout block, which reads as "your own stuff") into the Community nav group as a real item, reachable from the `/community` hub — see the nav-relocation note in the project memory for the full reasoning.

**Moved**: Scheduling polls is no longer a Tasks sub-nav item — it's about *when* things happen, not the task itself, so it's now a button on `/calendar` instead.

- ✅ `/calendar` — month grid, Upcoming list, invites/your-events/on-your-calendar sections, and the create/edit/invite forms all moved onto the tokens. The grid's per-day entry chips and the Upcoming list's `Tag` both derive from a new `KIND_TONE: Record<CalendarEntryKind, Tone>` map that collapses the view's 13 distinct entry kinds onto the shared 6-tone palette (confirmed/settled things — phase boundaries, poll confirmations, programme slots — read success/accent; personal calendar events and birthdays read accent2; cutoffs/deadlines read warning; assembly milestones and shifts stay neutral) rather than inventing a 13-color bespoke scale. Needed a small kit.tsx addition: `TONE_CLASSES` (previously private to `Tag`) is now also exported, since the day-grid chips are too small for `Tag`'s own padding and need the same token colors in a bare `<a>`. Verified live in both themes (light via a temporary `data-theme` override, dark as the default) — chip/card/button colors and the month grid's today-ring all resolve correctly; a real event's Edit/Invite/Delete disclosures and the Create form all still submit through the same unchanged actions.

- ✅ `/scheduling-polls/[id]` + `AvailabilityGrid.tsx` — the poll detail/voting flow. `AvailabilityGrid` (the one real client-side pointer-drag component in the app) only had its `style` props swapped for token classes — every handler (`onDown`/`onEnter`/`paint`/the `dragging`/`paintValue` refs/`save`) is untouched. Its painted-cell color moved from a hardcoded green to `var(--accent-1)` (painting availability reads as "primary action taken," not "success" — that tone is reserved for confirmed/settled states elsewhere), and its two-tier gridline distinction now reuses `var(--border)` (hour lines) vs. `var(--surface-sunken)` (half-hour/day lines) rather than inventing new tokens for what was `#ddd`/`#eee`.
- ✅ `/schedule` (+ `EventReviewSection.tsx`) — Event scheduling. Proposal status (proposed/conflict/confirmed/declined) now reads as a `Tag`, toned via a `STATUS_TONE` map mirroring `tasks/[id]`'s existing `NOMINATION_STATUS_TONE` convention (awaiting→warning, settled→success, rejected/blocking→danger). That map (plus `STATUS_LABEL`) had to move into its own `status.ts` module rather than staying as a named export on `page.tsx` — **caught a real Next.js build failure this way**: the framework's page-export validator rejects any named export from a `page.tsx` beyond its own recognized set, which `next build`'s type-checking pass enforces but plain `tsc --noEmit` does not, so the mistake passed typecheck cleanly and only surfaced once the Docker image build actually ran `next build`. The ambiguous-multi-cycle-scope picker (shared shape with the not-yet-restyled `/budget` and `/spatial-planning`) got a first token pass here too.
- ✅ `/shifts` (+ `MySeriesSection.tsx`) — series status (Active/Archived) as a `Tag` (success/neutral), upcoming-shift and past-shift cards on `CARD`, the coordinator's per-series management view (occurrences, roster, no-show marking, the weekly-pattern and explicit-list occurrence-generation forms) fully tokenized.

- ✅ `/members` — **restyled and re-laid-out, and now the page the community indicators live on.** The three paragraphs at the top are gone: one explained the visibility model (that belongs on the member's own page, where the methods are), and the other two were really the primary action and a menu item written as prose. **Member data is the one primary action; importing members is in the overflow, Admin-only**, which is the app's standing hierarchy — one filled button, everything else a link away, and a one-off that writes member rows has no business competing with the main thing. The page also follows the view scope now (see the community-indicators note above) and says which population it's showing, because a directory that quietly drops from forty names to eight looks broken. `PageHeader` rather than a bare `<h1>`, matching `/community` and `/calendar` — this is the second non-Task page to take it.
  - ✅ **The Copy rule's other half — `/documentation/orchard`.** The "Copy — say what a control does, not why it is built that way" rule above sends reasoning to a code comment. That is complete for whoever next edits the code and silent for a member, so `/documentation` gained a third section (it already had two: the community's own wiki pages, and the read-only task-wiki index) holding a read-only Orchard documentation section. **`why.ts` is the destination for a "why" that gets cut from a page** — the six "Why it's like this" pages exist so that pulling explanation out of a control doesn't mean deleting it. Nav untouched: the sidebar row still points at `/documentation`, and `tests/nav-config.test.ts` is unchanged, which is the check that it stayed that way.

    Three things worth knowing before adding a page. **Content is typed TS modules, not markdown** (`src/lib/docs/content/` → `src/lib/docs/index.ts`), because `.dockerignore` excludes `docs` and `*.md` and reading markdown off disk would have needed a Dockerfile change plus an un-ignore to ship documentation about the app inside the app. **The block vocabulary is the enforcement mechanism, and it is guarded** — one of the six kinds (`callout`) carries reasoning and the other five can't, so a "why" can't spread through a page of instructions; `tests/orchard-docs.test.ts` fails on a kind in the union that no page uses, and on a `see-also` slug that doesn't resolve. `steps` and an `ordered` flag on `list` were both in the first draft and both removed once nothing used them — two ways to say "in this order" is the kind of duplication this codebase keeps collapsing elsewhere. **Titles and summaries are phrased as the question someone arrives with**, because there is no search in this app and the section index is the only way in; the section rail sits above the body on every page for the same reason. A link from the dashboard's onboarding panel is the obvious next step and was left out on purpose.
- ✅ Community group: `/members/[id]`, `/messages`, `/assemblies` (+ `[id]`/`new`), `/documentation` (+ `[id]`/`new`), `/feedback`, `/participation`. The bare `/participation` most members reach is actually a redirect shim to `/[cycleScope]/participation` (Phase 65) — that's where the real, substantial page (~720 lines: your plans, cycle settings, phase dates with drift/order-invalid warnings, Task-Pack export, close-cycle, start-a-new-cycle with a clone-date preview) lives, and it's what got restyled. Its shared `ClonePreview.tsx` (`ClonePreviewGrid`/`ClonePreviewList`, also used by the not-yet-restyled `/task-packs/import/[packId]`) moved onto tokens too, since it renders inline on this page — same "restyle a shared component when the page you're doing actually renders it" precedent as `FieldPreview.tsx` (Batch 1) and `AvailabilityGrid.tsx` (Batch 2). `/documentation`'s "unanswered" marker and `/assemblies`' phase (agenda/notice/voting/closed) both now read as a toned `Tag`. Verified live: the emergency-access reveal-Banner flow on `/members/[id]`, an assembly's closed-phase read view, a wiki page's revision history disclosure, and — on `/participation` — both the aggregate (all-open-cycles) and narrowed single-cycle view scopes, the clone-preview grid actually resolving real phase-boundary entries, and the already-open-cycle warning banner. `/documentation` itself was later re-laid-out into three explicit sections rather than one description above two `<hr />`-separated lists — and the same prose rule that produced the Orchard documentation section also applied to its own landing page, whose opening paragraph was describing two of the three things sitting on it.
  - ✅ **`/participation`'s phase cards** — a later pass, and the one place this page still broke a rule the rest of the app follows: each phase rendered its whole authoring form inline, so the section read as a wall of controls with the phase buried under it. Each card is now a name, its resolved date range, and a plain-language statement of where it sits relative to the event ("4 days before the event starts"), with the date and module controls behind an `Edit` disclosure — the `<details>`-for-edit pattern above, which every other form on the app already used. The prose is `src/lib/dates/describe.ts`, one shared definition, because a phase boundary and a task milestone are the same stored recipe and had already grown two near-identical inline formatters that printed the raw number. The rule worth keeping: **a stored number is machinery, so say the day, not the figure** — a negative offset is "before" and a positive one is "after", and a proportion is never 0% or 100%, because those are just the first and last day of the event. A pinned module became a `Tag` in the header rather than a dropdown value nobody could see.

- ✅ **Field shapes** — `src/lib/field-shape.ts` is now the one definition of how a question is answered (six types, plus short/long, a format check, an "other" escape hatch and number bounds as orthogonal flags), shared by ProfileQuestion and `Form.fields` exactly as spec's "Forms made of Questions? Partly" always intended. It also removed the **four** separate per-type rendering switches this area had grown (`FieldPreview`, `ProfileQuestionForm`, the Dashboard's `PrefilledAnswersReview`, and the form pages' inline copies) — all of them now render through `FieldPreview`, and all value validation through one `validateFieldValue`, so a new type is an edit in one place. The settings `FieldShapeEditor` gained the per-type controls ("long answer", "check the format", "let people write their own answer instead", min/max/step) and zeroes the flags that no longer apply the moment a type changes, so the builder can't show a setting that isn't stored. The one trap worth remembering: the `EditableFieldShape` type and its helpers live in `field-shape.ts` and **not** in `FieldShapeEditor.tsx`, because that file is `"use client"` and a Server Component cannot call anything exported from one — `settings/page.tsx` needs to build a shape before rendering the builder, and doing that from the client module crashed the whole settings page.
  - ✅ **The escape hatch is one control** — a marker beside a text field whose greyed placeholder reads "Other", rather than an "Other" row in the option list with a box hanging underneath it, which read as two separate things and made the reader work out an unstated dependency between them. Radio for pick-one, checkbox for pick-any, matching what each means. **Typing ticks the marker**, and that is what makes unticking it meaningful: without it, a member who wrote an answer and then said "not that one" would be indistinguishable from one who typed and never spotted the box, so the read side would have to either honour the marker and risk silently swallowing a typed answer or ignore it and leave a control that decides nothing. `OtherFieldInput` is the one client component in the field's rendering path, and only for that keystroke; it uses a **ref, not `useState`**, because the marker is uncontrolled and a state version would re-render the whole `FieldPreview` on every character. **The two are siblings, never nested**: the obvious way to put a checkbox "next to" a field is inside its label, and then every click into the field to type toggles the marker.
- ✅ **The same six types now reach task questions and Assembly agenda items** (migration `0068`). Both carried their own three-value `free_text` enum, zod schema, validator and inline renderer — the third and fourth copies of a definition that already existed twice, and the reason "when could you do this?" was inexpressible on a task and "what budget do we need?" inexpressible on a motion. `field-shape.ts` also grew the two wording maps (`RESPONSE_TYPE_HINTS`/`RESPONSE_TYPE_NOUNS`) for the same reason: per-surface hand-written copy is what let `QuestionShape` call a date question "Written answer — Everyone answers in their own words". Three things worth remembering for whoever touches this next, because all three are the *same* class of mistake:
  1. **A tally that iterates `options` drops free-text answers while its total still counts them.** Both the Assembly and task-question tallies now count them as a visible "wrote their own answer" row so the bars still sum to the response count printed above them. Any new aggregate over a choice field has this bug by construction until it's handled.
  2. **A truthiness blank check silently discards `false` and `0`.** That's the real cost of a yes/no and a figure: not the display, but every `if (!value)` that stands between a member and being counted. `isBlankValue` is the one definition, and `formatFieldValue` is the read side of what `fieldValueFromFormData` writes (`String(r.value)` printed "false" and a raw ISO date at members deciding how to vote).
  3. **`AssemblyResponseType` and `agenda.ts`'s `isChoiceType` are re-exports now, not local definitions.** Leaving a lookalike in place is how the next type gets added to one and not the other.
  Also: `BallotForm` is a **controlled** client component and so cannot use `FieldPreview` — it renders all six itself. That was a real coupling, not a preference: the agenda composer can create types the ballot must be able to answer, so extending the schema without extending the ballot would have shipped questions the community's own voting form couldn't render. Verified live end-to-end: all six types authored, rendered, answered and stored as their real JSON types (a figure as a number, a "no" as a boolean), bounds enforced client-side and server-side, the escape hatch's sibling input round-tripping, the tally summing to the response count, and a boolean answer pre-filling back into the *No* radio — which only works because the stored value is the boolean rather than the string.
- ✅ **Community indicators** — a `ProfileQuestion` can be published as an aggregate on `/community` (migration `0070`). Three things here are decisions rather than implementation, and each is a way the feature could quietly do the wrong thing:
  1. **The display form is derived from the answer type, never chosen** (`indicatorFamilyFor`). Three families: `split` (`single_choice`, `boolean`), `distribution` (`multi_choice` — counts of *people*, deliberately not summing to the answerer count, because five people choosing three options each is fifteen picks over five people and a pie of that claims something false), `summary` (`number`, `date`). `text` has no family and **cannot be published at all** — the only honest total of a text field is the members' own words. The settings toggle is *disabled* with its reason attached rather than hidden, because a greyed-out option with no explanation reads as a broken app.
  2. **A withheld breakdown is withheld server-side.** `data: null`, computed away rather than hidden in CSS — grep the delivered HTML to confirm there's nothing to uncover. The *signal* (label + coverage) stays public either way, matching the `branchHealth.counts` / capacity-visibility precedent. "Signal public, number gated" means a member can always tell that their pronouns are a tracked fact about the community rather than an accident of one admin's settings.
  3. **Every number carries its denominator, and the escape hatch is a visible row.** The coverage line keeps "preferred not to say" and "haven't" apart — a refusal is not silence. The hatch's answers get their own "Something else" row (folding them into a neighbour undoes why the hatch exists; dropping them makes the parts fail to sum) and **only the count is ever published** — what someone typed is theirs, and no publish toggle can consent to it for them.

  Two traps worth remembering, both of which bit during the build. **A boolean is stored as a real `true`, not a string in an option's slot**, so routing it through the same counting path as a choice — where a `typeof v !== "string"` filter skips it — produced two empty rows for a published yes/no; it's a separate branch with both sides always present, and there's a test for the all-yes case so a real zero can't regress into a missing row. And **the refusal message composes a reason with a remedy, kept as two values**: concatenating one combined string told an admin editing a published question to "change the answer type to pick one first" — advice for someone trying to *publish* — immediately before "unpublish it first", which is advice for someone trying to *stop*. Relatedly, changing a published question's type is **refused, not silently unfixed** (the opposite of how a stale `min`/`max` is cleared), because clearing would let an admin editing an unrelated dropdown make a community-chosen disclosure vanish with nothing said; a plain label edit must still work, and a test pins that.

  The indicators render on **`/members`**, and there the page's *own* population follows the view scope — the same nav switcher the Dashboard and the board already read, so one question ("who am I looking at?") gets one answer and a page can't disagree with the switcher above it. With a single event in view, the directory is that event's attendees and the indicators are broken out for them; with "all open events" or no events, both describe the whole Community. The list and the charts read the **same** `listComingMembers` query, because a chart reading "of 8" above a directory of nine names is exactly the disagreement the denominator exists to prevent. Only the *population* narrows; the answers are once-ever facts, so an event-scoped indicator means "of the eight coming, five have told us their pronouns", never "what people said about this event". **An event with nobody signed up, or a Community that hasn't switched per-event breakdowns on, falls back to the community-wide figures *with a note saying why*** (migration `0074`'s `cycleIndicatorsEnabled`; `cycleIndicatorsMinMembers` went in `0081`) — never a silent substitution, and never an "0 of 0" chart.

  **They were on the Dashboard and on `/community` first, and both were wrong for the same reason.** On the Dashboard they pushed the actionable feed down a screen; on `/community` they pushed the events and assemblies down. `/community` keeps its four numbers — active members, branches, on-track branches, tiers — which is a summary you read in a second, and a page that has something to do has room for one of the two, not both. `/members` is the page that owns them, because an indicator is an aggregate *about members* drawn from questions the members themselves asked and answered.

  The **headcount floor is gone** and the reason it guarded nothing is the thing worth keeping. A published indicator is an aggregate of answers the whole Community can already read one at a time, so a chart over three people discloses nothing that the member-data grid of the same three doesn't. The floor was protecting a distinction that publication had already made irrelevant, and it was a *number nobody had argued for* doing the protecting — which is the worst combination in a privacy control.

  The declined count is worth naming because it is the case that looks like it should need a floor and doesn't. "1 of 3 declined" in a small event tells you one of three named people declined — and the decline is a decision about a question everyone can read, not a fact about them. Someone who declined to give their pronouns is not made identifiable by that; they are made identifiable by an answer, which is the thing that was never published. So the count stays, with no threshold, because the alternative is inventing a suppression rule nobody agreed to.

  **There is no standing indicator consent, and there never needed to be one** (`0081` dropped `member.consentsToCommunityIndicators` and `updateIndicatorConsent`). The reasoning it was built on — "a decline is a response to *one* question, and a question invented later has no decline for them to have used" — stopped being true once publication was restricted to public questions, because publication then discloses nothing the underlying answers don't already say. What the column actually controlled was narrower: whether a member was *counted*. The per-question decline is the right lever for that, and it's required on every publishable question. The one thing the old column bought that a decline doesn't is "answer, but don't be a bar in a chart" — and that combination is no longer expressible, because the reason it was wanted (an aggregate of private answers) no longer exists.

  **The settled design** — `docs/spec.md` § Sensitive data is the authority and
  `docs/default-profile-questions.md` holds the full write-up plus the default question set. A
  profile question is **not** a member of a category; it carries independent attributes. There
  are **two** visibility states, not three or four: **public** (readable by the whole Community)
  and **restricted** (readable by a named audience). That supersedes *both* earlier versions of
  this section — the three-category one, which failed on its own terms because "gated" turned out
  to be *access* rather than a kind of data (t-shirt size isn't sensitive and still mustn't be
  readable by everyone), and the "no category but publication is separate" one, which was right
  about attributes and wrong about publication.

  **Publication is a capability of public questions, not a third kind.** An indicator is an
  aggregate of answers the whole Community can already read individually, so publishing one
  discloses nothing the underlying data doesn't already say — which is what made the `demographic`
  category unnecessary in the first place. Restricted questions keep the publication refusal. A
  community indicator still requires a `once_ever`, non-text question offering "prefer not to
  say", because the thing that *does* need guarding is not who can see the aggregate but whether
  a member has a way to keep their answer out of it.

  **`sensitive` is fixed at creation and immutable in both directions** — the one
  profile-question attribute with no update counterpart in the type at all, not a validation that
  could be bypassed. Turning it *off* makes every answer given so far readable by everyone,
  including answers given while it was restricted to the kitchen; no amount of confirmation copy
  makes that a setting rather than a disclosure. The remedy is archive-and-re-add.

  **A sensitive question is restricted *by* its audience, and the pairing is required.** No
  third "owner-and-emergency-only" state: it reads as broken rather than as private, and an Admin
  who believed they'd restricted a question would have restricted it to something that looks like
  a bug. `createProfileQuestion` takes `sensitive` and `audience` together and does the
  insert → rule → flag sequence internally, which retires a dead end: creating a restricted
  question used to be three visits to two settings sections, and the flag used to be freely
  toggleable afterwards.

  **Widening an audience asks the people already affected** (`0081`,
  `profile_answer_rule_consent`). A rule says who *may* read a question; a consent row says who
  has agreed to be read *by that rule*. Answering consents to the rules in effect at that moment;
  a rule added afterwards has no row and cannot reach the answers that predate it, and each of
  those members gets a prompt to extend sharing on their own profile. Per (answer, rule) is the
  only correct granularity — per-question would either hide the answer from the *original*
  audience too, or expose it to the new one, and per (member, rule) would let consent silently
  carry to a rule that was deleted and re-created. **The read side requires the row, so every
  path fails closed.**

  **Switching `emergency_access` *on* asks as well** (0082), with consent shaped differently on
  purpose. An audience is a *set*, so consent there is per group; emergency access is a single
  route, so there is nothing finer to distinguish and it is one fact per person, in
  `answer.emergency_consent`. A table would have needed a nullable `rule_id` with a magic value
  or a sentinel rule row that isn't a rule, and either would put a fake audience into a table
  whose whole meaning is "somebody here may read this question". The flag stays **mutable** while
  `sensitive` is immutable, and that asymmetry is the point: turning emergency access *off*
  discloses nothing so nobody's consent moves, and turning it *on* resets the consent on every
  existing shared answer. Re-answering agrees too, for the same reason as the audience half.

  **Built so far:** the four `member` columns and the `sensitive_data` module retired in favour of
  sensitive questions (`0080`); `/members/data` as a question-driven roster read with column
  selection, value filter and per-option breakdowns, linked from `/members`; kitchen reading
  sensitive answers by keyword over the holder's whole audience; the review step for the starter
  set; `sensitive` immutability with create taking the audience (`0081`); the standing indicator
  consent and the per-event headcount floor dropped (`0081`); and `resolveReadableQuestions` kept
  as the single fail-closed definition of readability, with `resolveReadableAnswersForCommunity`
  as its batch twin, kept honest by the same tests.
  **Not yet:** emergency *reads* wired end to end on some surfaces, `emergencyAccessLog.explanation`
  still nullable when a question read should require it, emergency-widening consent, task-derived
  questions inheriting their task's scope, the community-chosen prominent profile set, and
  setup-time seeding.

  | attribute | values | notes |
  |---|---|---|
  | **restricted** (`sensitive`) | on / off | **Fixed at creation.** On requires an audience; an audience without it is refused. |
  | **published** | on / off | Mutable, and only on a public question. Once-ever, non-text, decline-offering. |
  | **scope** | once-ever / per-event / per-phase | Free — and free for *restricted* questions, since "medication on site" is both. |
  | **access** | a set of rules, each with a per-answer consent set | Chosen at creation; widened later, with consent. |
  | **emergency** | on / off | Mutable. Answering it consents to emergency reads. |

  **Sensitivity is made cheap-to-abuse deliberately not.** A public question is readable by the
  whole Community, and restricting it is a single tick at creation plus a choice of audience. So
  under-labelling a health question doesn't save work — it publishes the data to everyone,
  visibly, from the moment the first answer lands. The shortcut and the danger can't point the
  same way, so nobody has to be trusted to make the right choice. This is the whole answer to the
  absurdity of a hardcoded `admin → allergies`.

  **Consent to publish is the per-question decline, and nothing else.** Every publishable question
  must offer "prefer not to say" — which is why the refusal to publish one without it is a
  *write-side* check and not a UI hint. A decline is a stored refusal with its own number in the
  aggregate, not a gap, because silence is visible: it shows up as "1 haven't" in the coverage
  line, so a refusal leaked through the very gap meant to protect it. This is also why the
  `indicatorConsent` enum, the `pendingConsent` count, the "asked whether to be counted" coverage
  line, the `/questions` consent-request section and the Dashboard's consent element were all
  **built and then removed**: they solved a per-publication nagging problem that publication
  restricted to public answers makes impossible, and were triggered by an *admin's* action with
  nothing to do with the member.

  **Consent to be read is to a rule, not to a list of people.** "Whoever holds the task" is
  consented to as a *relationship*, so a new claimer is inside what was agreed and needs no new
  conversation — the same shape as "anyone holding Kitchen" when Kitchen is open. Only edits to
  the *audience* re-open it: adding a task link, adding an access rule, turning on emergency
  access. A task being claimed by somebody new is **not** a consent event, and treating it as one
  would either spam members or produce a notification they learn to ignore.

  **Emergency access is an override, not a permission**, and that is why it behaves the way it
  does. Answering an emergency-marked question *is* consenting to emergency reads — no separate
  tick, and the only way to refuse is not to answer, exactly as a filled-in contact method has
  no opt-out from emergency reachability. Every emergency read notifies; every read under a
  permission the member granted is silent. That asymmetry is the accountability, and it is why
  an access that would be unacceptable as a silent permission is fine as an override. It is also
  why `emergencyAccessLog.explanation` being nullable is a problem: for "look up this phone
  number" that's defensible, but for reading a member's medication the member is being notified
  and the log should say why.

  **The permission ladder is three levels**, and the baseline is always bounded by the
  sensitivity declaration: non-sensitive unrestricted means everyone may read and a member can
  only decline; sensitive means the configured audience, and a member can uncheck to reduce to
  emergency-only; declining entirely is always available. Level 1's maximum default is what makes
  the flag hard to misuse. Level 2's checkbox defaults **on**, because the audience is already
  restricted by configuration, so unchecking is a reduction from an already-bounded exposure
  rather than the last line of defence.

  **Permissions are not presentation.** With non-sensitive answers readable by anyone, listing
  them flat on a profile is a mess — so a profile shows a **community-chosen prominent set**
  with the rest behind a disclosure, adjustable per member. Community-chosen rather than
  member-chosen because a purely member-curated profile starts empty for everyone, which is
  worse and almost certainly not the intent. The permission model must not double as a page
  layout.

  **Task-derived questions inherit the task's scope** rather than picking their own, so a task
  holder proposes a question, it attaches to their task, and the answer lives exactly as long as
  that task does — which is what a `cyclesEnabled: false` community needs, since with no event
  there is no other lifetime available. No fourth scope value: a task already carries a nullable
  `cycleId`, and a cycle-less task inherits the same "always applies" treatment the board gives
  it. The audience is the union of holders of any linked task, resolved the way `permission_grant`
  already resolves; `requirement` is the wrong table to reuse, being task-owned and about claim
  eligibility rather than readership.

  **Publishing governance is still the open gap**, and unchanged by any of the above. Per
  `docs/spec.md`'s two-tiers rule, foundational settings should reach Assembly quorum before
  Admins act. The spec is explicit that this is "a norm, not a platform-enforced gate" and that
  "Admins can technically still run the process ... the quorum expectation is about who has to
  weigh in for the result to actually mean what it claims, not about who's allowed to do the
  administrative work" — so an Admin ticking a box conforms, and the missing piece is a *nudge*,
  not a gate. No nudge is planned: the member-level consent above addresses the actual disclosure
  risk, and an Assembly would bind members who never voted, which is a worse trade for a
  question about adding a chart.

  **A published indicator requires `allowPreferNotToSay`** — publishing *is* counting people in a number, and without a decline the only way out is silence, which is itself visible as "2 haven't" in the coverage line, so the refusal leaks through the very gap meant to protect it. The alternative considered and rejected was a per-question "who may read the answers" rule modelled on `sensitive_field_access_rule` (allergies, emergency contact): that table exists because somebody must read a *named individual's* value, and an indicator has no such reader — the aggregate is the only thing that ever exists. "Who may see this?" is already answered; "may a member be counted without agreeing to be?" is not, and that is exactly what a decline is. Enforced in **three** places, and the third is the easy one to miss: refusing to publish a question that doesn't offer it, refusing to publish one on update, and **refusing to un-tick the decline on a published question** — an edit to a *consent* flag, which would otherwise leave a standing number members can no longer decline to be in. Withdrawing consent is a sequence, not one save: unpublish, withdraw, republish. The read side re-checks too (`canPublishAsIndicator` filters the query), so a row predating the rule stops rendering instead of quietly continuing. Note the reason strings are **noun phrases, not sentences**, because both callers splice them into their own — "published as a community indicator, and *<reason>*." reads badly when the reason is itself a clause with an "and" in it.
- ✅ `/assemblies` (+ `[id]`/`new`) — **restyled twice**: the token pass above, then a readability pass once the page was actually used. `options` had only ever rendered as a vote form's *inputs*, during voting, so the agenda was unreadable in exactly the phases that matter (you couldn't check the options you'd just typed; during notice — the phase whose whole purpose is that the agenda is readable — a pick-one question looked identical to a written-answer one). Every item now states its shape unconditionally and lists its answers whenever the vote form isn't. The three bare `…Minutes` number boxes became one number-plus-unit control with Urgent/Normal/Deliberate presets and a live "what that adds up to" preview. Voting is a single ballot for the whole agenda (one submit, blanks skipped, per-question failures) instead of a form and a round-trip per item, with results as proportional bars, member attribution on written answers, and a "your answer" marker in three places. The list page gained closing countdowns, participation, and a "Waiting on you" section. New shared components under `src/components/assemblies/`: `QuestionShape`, `BallotForm`, `AgendaItemForm`, `DurationFields`, plus a pure `time.ts` (`relativeTime`/`humanizeDuration`) — hand-rolled rather than `Intl` because these strings render on both server and client, and a locale/timezone-dependent formatter hydrates differently. Verified live: adding an item, the option editor's add/remove and duplicate warning, a rejected submit keeping its draft, the ballot saving and moving a tally, and withdrawing an item.

- ✅ Modules group: `/budget` (+ `BudgetVotingSection.tsx`), `/recruitment`, `/sensitive-data`, `/conflict-reports`, `/spatial-planning` (+ `PlotEditor.tsx`) — **the whole Modules group is now done**. Budget's proposal-status and Recruitment's/Conflict-reports' stage/escalated/overdue markers all now read as toned `Tag`s; the two real data tables (Budget's ranked-voting results, Recruitment's candidate pipeline, Sensitive data's per-member grid) all use the exact header/row convention `/coordination` established (`text-[11px] uppercase tracking-wide` muted headers, `hover:bg-[var(--surface-sunken)]` rows). **`PlotEditor.tsx` (1662 lines, the app's SVG plot/zone/placement drawing tool) got a deliberately partial restyle**: every surrounding control — buttons, fields, panels, the Zones/Placements list rows — moved onto tokens, but the canvas's own drawing colors (category hues for tent/vehicle/structure/furniture/generic, calibration-point magenta, vertex-handle red/white, the base-vector gray outline) and its fixed off-white "paper" background were deliberately left untouched. Those are the tool's own semantic color language — tent-is-blue regardless of which community's accent is purple — and forcing them onto accent/dark-mode tokens would both lose that meaning and risk illegibility (the canvas assumes a light backdrop for imported base images). Verified live end-to-end as the actual holder: calibrate, draw a real Zone by dispatching real click events at the canvas (screenshots of the canvas were unreliable — see the note below), save it, then delete it. **A real, pre-existing backend bug found during that verification, unrelated to styling**: deleting a Zone that a Placement's `zone_id` still points at 500s on an uncaught Postgres FK-violation instead of a friendly error — spawned as a separate background task (`task_59dbfe25`) rather than fixed inline, since it's out of scope for a styling pass; cleaned up the resulting test data by hand (nulled the placement's `zone_id`, deleted the test zone) so the dev DB was left exactly as found.

**A verification technique worth remembering**: reading `main`'s text or a screenshot *synchronously right after* a `dispatchEvent`/`.click()` call in the same `javascript_exec` script can read stale pre-render DOM — React's state update hadn't flushed yet within that same script tick, even though the click handler genuinely fired and did update state. Confirmed by re-querying in a **separate** subsequent `javascript_exec` call, which then showed the updated count. Don't conclude "the click didn't work" from a same-script immediate read; re-check in a follow-up call first.

**Batch 5 — `/profile` finished, `Icon.tsx` retired. Every page in the app is now on the design tokens.**
- ✅ `/profile` — theme toggle (already done), the main profile form (name/tags/manual tiers/email-notifications `CheckField`), cycle-type progress, outstanding/answered profile questions as `CARD`s, the sensitive-data form with its inline `ConsentCheckbox` notices, contact methods (edit-in-place + delete via `BUTTON_GHOST`, matching the "quiet remove" convention `tasks/[id]` established), and the consent-purposes list (Active/Grant via success text + `BUTTON_PRIMARY`/`BUTTON_SECONDARY`).
  - ✅ **The questions now say what they are before they're answered** — a tag row above the field, on the shared `ProfileQuestionForm` so all three surfaces get it (`/questions`, `/profile`, the Dashboard's onboarding panel): **who can read it** ("everyone can read this" / "restricted" + the named audiences), **whether a crisis can reach it**, and **whether the answer is counted in a community figure**. Three separate claims, so three tones rather than one. This is the one place the "state is visible without opening anything" rule was being broken hardest: a member could type their medication into a box with no idea who would read it, and could not tell that answering at all put them in a chart — which is exactly what "prefer not to say" is the lever for. The `/profile` "Community indicators" explainer went at the same time, and that pairing is the point: it was two paragraphs sitting nowhere near the questions they were about, which is what happens when the information isn't attached to the thing it describes.
  - ✅ **A restricted question asks for consent per audience, one named box each**, replacing a single tick for "the people this Community has given access to it" — a set the member never saw, with no way to take the kitchen and decline welfare. It's the same granularity the widening prompt already used, so the first asking and the second now agree, and one `describeAudience` renders both so a member recognises the group the second time. **Clearing a box revokes** that audience rather than merely not adding it, or the control could only ever add. A restricted question with no audience renders a sentence instead of boxes — it resolves to nobody, and a box that decides nothing is worse than its absence.
- ✅ `src/components/nav/Icon.tsx` deleted outright — turned out to already be fully unreferenced (every call site had already migrated to Phosphor across the earlier batches), confirmed by a repo-wide grep before deleting and a clean `tsc`/`next build` after.

**Styling pass complete.** All five batches are done: public/unauthenticated pages, the Tasks/Community/Modules nav groups in full, and `/profile`.
- ✅ Public/unauthenticated: `/`, `/login` (+ `LoginForm.tsx`), `/invite/[token]`, `/apply`, `/inquiry`, `/intro-call/[token]`, `/nomination-response`. `/` stopped being a bare Phase 0 DB-connectivity smoke test and became a real branded landing screen — the community's own name/logo (falling back to a plain name, same as `AppShell.tsx`'s `BrandMark`), a tagline, and a `Log in` button (or `Continue as {name}` + `Profile` when already signed in); the original health-check content is kept, not deleted, just demoted to a collapsed "System status" `<details>` at the bottom (still genuinely useful for confirming a fresh deploy talks to Postgres). `FieldPreview.tsx` (shared by `/apply` and the still-unstyled `/feedback`) moved onto tokens too, so `/feedback` gets its field rendering restyled for free once that page's own pass happens. `/intro-call/[token]` only restyled its own page chrome — `AvailabilityGrid.tsx` itself stays untouched, per its own careful-restyle note below. Verified live for both the logged-in and logged-out landing states, the login form's sent/error paths, an invalid invite/intro-call token, and a real intro-call token rendering the (unmodified) availability grid — in both themes, no console errors.
- ✅ `/applications` and `/task-packs/import/[packId]` (plus `ReassignmentBulkSelect.tsx`), which the pass had missed, restyled 2026-12-30 (slice G of [`docs/plans/ui-consistency-plan.md`](../plans/ui-consistency-plan.md)).

## Structure and behaviour — see `docs/ui-guidelines.md`

The styling pass put every page on the tokens; it did not make the pages agree about *structure* — fourteen page widths, four places for a back link, forms inside `<details>`, a body swapped for a form under `?compose=`. Those rules (screen types, the page frame, where an action lives, form screens, states, feedback, confirmation) are in [`docs/ui-guidelines.md`](../ui-guidelines.md), and the work to apply them is [`docs/plans/ui-consistency-plan.md`](../plans/ui-consistency-plan.md). This file stays the authority on the visual foundations.

**Frame primitives (slice A, 2026-12-18)** — in `src/components/ui/`:
- `Page` — the page's content column (a `<div>`: AppShell renders the one `<main>`), with `width="form" | "content" | "wide"` (720 / 880 / 1180px) and the shell padding. Replaces the hand-typed `<main className="mx-auto max-w-[…] px-6 py-10 md:px-12 md:py-14">`.
- `PageHeader` — gained `back={{ href, label }}` (top left, above the title) and `breadcrumbs` (for three-deep pages). The way back never goes in `actions`.
- `Section` — h2 + optional description + optional section action, 32px apart.
- `Form.tsx` — `Field` (label, hint, error under the control; wires `id`/`aria-describedby`/`aria-invalid` onto its one child, no hooks so it works in Server Components), `Fieldset`, `FormActions` (submit + Cancel link).
- `FlashBanner` — the `?error=<message>` / `?notice=<key>` contract, as a live region; success copy lives in its `NOTICE_COPY` table.
- `EmptyState` — promoted from the Kitchen (which re-exports it).
- `ConfirmDialog` — native `alertdialog`, Cancel focused, confirm submits a Server Action form; replaces `window.confirm`.
- `RadioField` in `kit.tsx`.
- App-level `loading.tsx`, `error.tsx`, `not-found.tsx` under `(app)`, and a root `not-found.tsx` for unmatched URLs.
- Slice B moved every `(app)` page onto `Page` + `PageHeader` (widths and back links listed in the plan's "B as built"), and gave `BUTTON_*` touch-screen padding (`pointer-coarse:py-2.5`).
- Slice C split `/profile` into a hub and its own screens (`/profile/edit`, `contact`, `traits`, `privacy`, `agents`).
- Slice D turned the budget's tabs and `?compose=` modes into screens (overview, `/money`, `/projects`, `/projects/new`, `/expenses/new`, `/entries/new`, section and line form screens) and brought the cards to the prototypes.
- A `:focus-visible` ring in accent 1 for every interactive element (base layer, so `INPUT`'s own focus border still wins), and `--danger-fg` for text on a filled danger button — the dark theme's pale red with white text was 2.4:1.
