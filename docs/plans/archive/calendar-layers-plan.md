# Calendar layers: what the calendar shows, chosen on the calendar

**Status: implemented and shipped.** Slices A–D are built, tested and committed on `main` (2026-12-18): the pure
layer model (`src/lib/calendar/layers.ts`), entries stamped with a layer and `getCalendarView` filtering by layers,
the `CalendarLayers` panel with URL state, and the docs. Coverage lives in `tests/calendar-layers.test.ts` and the
layer cases in `tests/calendar.test.ts`; [`../../../CHANGELOG.md`](../../../CHANGELOG.md) has the record. Two small
differences from the text below: the panel is a disclosure above the content rather than a side panel, and a month
cell names an entry's event in its tooltip rather than a chip. Archived 2026-12-18. Sections below describe the
plan as it stood.

Planned 2026-12-13. Closed the roadmap item "Calendar's layers never got a real selectable/toggleable UI"
([`../../roadmap.md`](../../roadmap.md)); `docs/overview.md` had already told members each layer could be shown or
hidden, and the code had never built it.

## 1. Why

`/calendar` merges every dated thing into one flat list (`src/lib/calendar/view.ts`, `getCalendarView`), with no
show/hide control. Phase dates come from `getCurrentCycle()`, the community-wide guess that the board, spatial
planning and the rest were already moved off, so the calendar ignores the view scope entirely. Personal events,
milestones and shifts from every event, closed ones included, sit in the same stream.

A calendar is also a different kind of screen from the rest of the app. The scope switcher answers "which event am
I working in?" and the other screens follow it strictly. The calendar answers "when is everything?", and it is most
useful when it can look *past* the selected event: at last year's, at the one running next door, at what the whole
community has on. So it follows the scope only for its **default**, and has its own layer controls beside it.
(`docs/plans/archive/cycle-scope-remediation-plan.md` §5 is the model for everything else; this is a deliberate,
named exception.)

## 2. Decisions

- **The calendar's layer choice is its own.** It never writes `member.lastViewedCycleId` (the switcher's exclusive
  write, see `nav-actions.ts`) and never changes the scope of any other screen.
- **Defaults come from the view scope; choices are overrides on top.** A specific event selected → that event's
  layer on. "All active events" → every event the member is coming to, on. The community layer is on in every view.
  Everything else is off until the member turns it on.
- **Showing more is not seeing more.** Personal sources stay "the actor's own" and community sources stay
  community-wide, exactly as `getCalendarView` reads them today. Layers only choose among what the member could
  already see.
- **State lives in the URL** (`/calendar?...&on=...&off=...`), as an *override list against the defaults*, so a
  link can be shared, back/forward work, and changing the selected event moves the defaults without discarding
  what the member chose. Not persisted per member in this plan.
- **No schema change.** Every source already carries what a layer needs (§3), or reaches it through a join the
  query can add.

## 3. The layer tree

```
Community                     on in every view; expands to deselect any part
  Assemblies · Input rounds · Scheduling polls · Community events
  · Community budget · Birthdays · Yours, not tied to an event
Events in view                the selected event, or every active event
  <Event>                     on by default
    Event-wide                phases, programme, event budget deadline, events shared with no branch
    <Branch>                  one per branch with something dated in this event
Other events                  open events not in view; collapsed, off by default
  <Event> …                   each with the same Event-wide + branch children
Closed events                 collapsed; by default follows "Other events"
  <Event> …                   each with the same children
```

Where each source lands:

| Source | Layer |
|---|---|
| Phase start/end | its event, event-wide |
| Programme (confirmed slot) | its event, event-wide (an event proposal has no branch) |
| Event budget proposal deadline | its event, event-wide |
| Community budget deadline | Community → Community budget |
| My task milestone | its task's event, branch = the task's branch; a cycle-less task goes to Yours |
| My shift occurrence | its series' event, branch = the series' branch; a standing series goes to Yours |
| Calendar event with an event | that event; `sharedBranchId` puts it under that branch, else event-wide |
| Calendar event with no event | Community events when someone else's you accepted; Yours when it is your own |
| Input round cutoff · assembly dates · confirmed poll | Community (own sub-layer each) |
| Birthday | Community → Birthdays |

A community with `cyclesEnabled` off, or no events, has only the Community layer and the panel shows no event
groups.

### Visibility rules (pure, in `src/lib/calendar/layers.ts`)

- A layer is **visible** if it has an explicit override, else it inherits its parent's effective visibility.
- Group defaults: *Community* on; *Events in view* on; *Other events* off; *Closed events* **linked** to *Other
  events* until the member sets it explicitly, after which it stands alone.
- Toggling a parent sets it and clears the overrides under it, so "turn this event off" is one click and a
  parent checkbox shows indeterminate when its children differ.
- An entry shows when its **leaf** layer is visible.
- Override keys for an event or branch that no longer exists are ignored, never an error.
- A closed event that *is* the selected event is an event in view, not a closed event.

## 4. What changes in the code

1. **`src/lib/calendar/layers.ts`** (pure, tested): the layer keys (`c:<kind>`, `e:<id>`, `e:<id>:wide`,
   `e:<id>:b:<branchId>`), `buildLayerTree(events, branches, scope)`, `parseOverrides` / `serializeOverrides`,
   `resolveVisible(tree, overrides)`, `toggleLayer`.
2. **`CalendarEntry` gains a `layer`** (community kind, or event id plus optional branch id). The sources above
   stamp it; milestones need `task.branchId` added to their select, nothing else.
3. **`getCalendarView(actor, { overrides })`** resolves the layers first, then loads only the sources for events
   whose layers are visible (phases per visible event, not for `getCurrentCycle()`), stamps each entry, drops
   entries whose leaf is hidden, and returns the tree and the effective visibility so the page renders the panel
   from the same resolution it filtered with. `getCurrentCycle` leaves the calendar.
4. **`CalendarLayers`** (client component): the checkbox tree in a disclosure above the grid and the list, closed
   by default with a one-line summary of what is showing ("Community · Summer 2026"), each group and event opened
   out with its own chevron, writing the override list to the URL on change (`replace`, so toggling doesn't fill
   the history). Built as a disclosure rather than a side panel so one layout serves a phone and a desktop. Month
   grid and upcoming list both honour it; the "Your events" tab is management and is unaffected. Every link on
   the page (tabs, months, "New calendar entry") carries the choices along.
5. **Day labels:** `inView` becomes the selected single event (none on "All active events"), so entries from other
   events name theirs, as `day-labeler.ts` already does. When more than one event layer is visible, each entry
   names its event: a chip in the upcoming list, the tooltip on a month cell (too narrow for a chip).
6. **Docs:** remove the roadmap entry, check the `overview.md` calendar paragraph still describes it, `CHANGELOG.md`
   entry, archive this plan in the last commit.

## 5. Slices (each its own commit)

- **A. The layer model** — `layers.ts` and its tests; nothing wired.
- **B. The read side** — entries stamped, `getCalendarView` takes overrides and loads by visible layers,
  `getCurrentCycle` removed from the calendar. Page behaviour: defaults follow the scope, no panel yet.
- **C. The panel** — `CalendarLayers`, URL state, event chips, label `inView`.
- **D. Docs and close-out.**

## 6. Verification

- Unit (`layers.ts`): defaults for a single event, for "All active events" and for no events; parent/child
  toggling and the indeterminate state; Closed linked to Other events, then unlinked; a stale key ignored; the
  selected closed event counts as in view.
- Integration against real Postgres: two open events and one closed, two branches, a community-level event and
  an assembly; check each source lands in the layer the table in §3 says, that hiding a branch drops only its
  entries, and that another member's personal events never appear whatever layers are on.
- By hand in Docker against its own database: select an event, add another, expand Closed, deselect Birthdays in
  the Community layer, share the URL, reload.

## 7. Deliberately left out

- Remembering the layer choice per member across visits.
- A colour per event beyond the chip.
- Recruitment's pipeline, which also still uses `getCurrentCycle()`, is a separate screen with its own question.
