# The shift rota and member avatars

**State:** In progress

**Status:** drafted 2026-12-31. **Slices A and B built 2026-12-31.** C (photos) and D not started. Revised the same day after
feedback: the cards are a separate rota page rather than a third view, and an emoji is an option for the circle.
Builds on `shift-views-plan.md` (the List/Calendar views) and `public-site-plan.md` §5 (the file store).

> "Another view for the shifts that shows them as cards instead of attempting to show them to scale on the
> calendar. Something that makes it possible to get an overview of the day or several days including who's
> signed up." And: a profile photo, shown as "a little profile circle" on tasks, shift cards "and other such
> places"; without a picture, "initial with background in various colors, color choosable on profile". Many
> members don't use full names, so an emoji should be possible too, "to allow for more variety".

## 1. What is there now

- An event's shifts read as a **List** (one long column, names as a text line) or a **Calendar** (to scale, so
  a short shift has room for a title and dots, never for names; overlaps past 2–3 lanes fold into "+N more").
  Neither answers "who is on, across these days?" at a glance.
- Two behaviours would undermine an overview if carried over unchanged:
  - Both views start with **"Only with free slots" on**, so covered shifts are hidden.
  - The page loads only shifts that **have not started** (`listUpcomingShiftOccurrences`), so at noon the
    morning, and whoever is on shift right now, is gone.
- People are plain text everywhere. There is no photo, colour or shared "person" component. The file store
  already takes image uploads, strips location data, and serves members-only files.

## 2. The rota (S)

> "Perhaps rather than having this as another view, it's more of a rota and one gets there with a link or button."

`/shifts` answers "what can I join?"; the rota answers "who is on, and where are the gaps?". The first draft made
it a third view and then had to give it its own filter default and its own set of shifts, which is the sign that
it is a different page rather than another drawing of the same list.

- **S1. Its own page, `/shifts/rota?scope=<cycleId>|standing`**, opened by a "Rota" button in the `/shifts` header,
  which carries the current tab's scope. Back link to `/shifts`. List and Calendar stay as they are. Every member
  can open it, as names on shifts are already visible to everyone.
- **S2. Day columns of cards, not to scale.** Days per page as in the calendar (1 phone, 2 tablet, 3 desktop).
  Cards stack by start time at their natural height. No lanes, no folding: every shift is visible.
- **S3. A card shows** time, title, filled/capacity (or "full"), a circle per person, a dashed circle per free
  slot, and names underneath exactly as people wrote them. Names stay in text because a circle alone doesn't tell
  a new member who someone is, and a phone has no hover. At most 6 circles, then "+N"; free slots past the limit
  are left to the count.
- **S4. A card opens the dialog** the calendar block opens (all names, description, Sign up / Withdraw), so a gap
  you spot can be filled there. Signing up returns to the rota on the same day. Your own shifts are tinted.
- **S5. The day heading counts what is missing** ("3 free", "all covered").
- **S6. Every shift shows, full or not.** Filters are branch and tags only.
- **S7. It opens on today, or the first day with shifts if that is later, and pages both ways.** Started and past
  shifts stay, muted, with no Sign up. "Today" is the 06:00–06:00 day on the scope's clock. This needs its own
  query by day range; `listUpcomingShiftOccurrences` keeps serving `/shifts`.
- **S8. The first day is in the URL** (`&day=2027-06-04`), so one day's rota can be linked or shared.
- **S9. Standing works too**, skipping days without shifts, since a weekly shift would otherwise be mostly empty
  columns.

- **As built (B):** the second line of a day's heading holds "Today" and the count, which covers shifts still to
  come. An event's day without shifts shows as empty, but a gap of more than two such days is skipped (S9 applied to
  events too). When everything is over it opens on the last day. A closed event has no tab, but its link still works.
- **After merging "a task can organise shifts" (2026-12-31):** `/shifts` itself now starts with full shifts shown and
  keeps a running one until it ends, so both points at the end of §1 are settled there too. The rota still differs in
  its layout and in keeping shifts that are over. A card's dialog names the organising task, whoever holds that task
  can also choose the colour, and a copied event keeps its colours.
- **S10. A colour per series**, so kinds of shift can be told apart at a glance (asked for 2026-12-31, during the
  build). Each card's heading band takes its series' colour, from the avatars' ten. Automatic by default: distinct
  up to ten, in the order the series were added, and choosing one leaves the others as they were. A shift manager can choose one when editing the series, and may give several
  series the same one ("all the kitchen shifts"). `shift_series.color`, nullable. The title is always in the band,
  so colour is never the only clue. Not used in the calendar, whose tints already mean yours, full or not open.

## 3. Avatars (A)

- **A1. One component, `Avatar`** (plus `AvatarStack`): the member's photo, their emoji on their
  colour, or letters on their colour. Fixed sizes: 20 (inline), 28 (cards), 40 (lists), 96 (profile).
- **A2. Letters:** first letters of the first and last word of the name; for a one-word name, which is common here,
  its first two letters ("Maya" is MA), so one-word names vary too.
- **A2b. Emoji:** `member.avatar_emoji`, nullable. A grid of suggestions plus a field that takes any emoji from the
  device's own keyboard; the server accepts exactly one emoji and nothing else. No picker library. It looks
  slightly different per device, as emoji do.
- **A2c. One at a time.** The profile offers Letters / Emoji / Photo. Saving Letters or Emoji over a photo deletes
  the photo, and the form says so first. The colour is kept throughout.
- **As built (A):** one pastel per colour serves both themes, because the text on it is always dark, so there is no
  light and dark pair. Sizes are 20, 28, 36 and 64. The sidebar's own circle by your name uses it too.
- **A3. Colour:** ten named colours, stored as a key (`member.avatar_color`, nullable), not a hex value, so each
  has a checked light- and dark-theme pair (4.5:1 text contrast). Unset means one derived from the member's id:
  varied from day one, and stable. Red, amber and green stay out of the set, since those mean status here.
- **A4. Photo:** `member.avatar_file_id`, a new `avatar` purpose in the file store, always members-only. Any
  member uploads their own; nobody sets someone else's. A centred square crop, rendered at 96 and 192 px. No
  crop tool at first.
- **A5. Changed on `/profile/edit`:** the Letters / Emoji / Photo choice and colour swatches, with a live preview.
- **A6. Accessibility:** beside a visible name the circle is decorative (`aria-hidden`); alone it carries the
  name as label and tooltip. Colour never carries meaning.
- **A7. The conventions README gets an exception** to "no pill shapes": people are round, nothing else is.

**Not exposed:** the public site, emails, applicants, and anywhere people are deliberately anonymous or
confidential (conflict reports, concerns, objections).

**Leaving and privacy:**
- Replaced or removed photos are deleted at once, not after the store's usual 30 days: a person who takes their
  photo down expects it gone.
- `remove-member.ts` refuses while any foreign key points at the member, and `stored_file.created_by` does.
  An uploaded photo would therefore make an otherwise empty member unremovable. Removal must delete the avatar
  file and its row first; a test covers it.
- `data-privacy-plan.md` gains the photo in its export and erasure lists.

**Loading:** each photo request checks the session. Members-only files are cached for an hour; avatars can use
`private, immutable` for longer, since a new photo is a new file id.

## 4. Where avatars appear

| Order | Place |
|---|---|
| First | Rota cards, shift list rows, the shift dialog |
| First | Board task cards ("Held by", "Shadowed by"), "Who's on it" on the task page |
| First | `/members`, a member's page, your profile |
| Next | Task comments and wiki edits, coordination page, calendar invitations |
| Not planned | Budget ledger, settings history, messages |

Lists that carry only a name string need the id, colour and file id too. A shared `PersonRef` type and one
select fragment keep that the same everywhere; `ShiftViewRow.signedUpNames` becomes `signedUp: PersonRef[]`.

## 5. Slices

| Slice | What | Depends on |
|---|---|---|
| A | `Avatar`, letters, emoji, colour, and the profile controls; on shift rows, task cards, members and profile | — |
| B | The rota page (S1–S9) | A |
| C | Photo upload, crop sizes, deletion, member removal | A |
| D | The "Next" places in §4 | A |

A and B give the full overview with letters and emoji; photos then appear everywhere at once with C. Each slice is tested
against real Postgres where it touches the database, and checked in the browser at 375px and in both themes.
`CHANGELOG.md`, `docs/spec.md` (Shifts, Member) and the conventions README change in the slice they belong to.

## 6. Questions

- **Q1.** May an admin remove someone's unsuitable photo or emoji? Proposed: yes, back to letters only, recorded in
  the settings history.

Settled 2026-12-31: a separate rota page, not a third view; emoji as an option.

## 7. Deliberately not done

- Drag to assign, or signing somebody else up from a card.
- Rows by series ("Breakfast crew" across all days). A different question, still open in `shift-views-plan.md` §4.
- A print layout for the wall. The rota would be a good base for one.
