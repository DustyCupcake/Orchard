# Dates in the reader's own locale

**State:** Planned

**Status:** planned 2026-11-22, nothing built. Follows `docs/plans/day-labels-plan.md`, which made every
event-scoped day go through one resolver and one labeler; that is what makes this a small change rather than a
hundred-site one.

> "Most of our users are currently not wanting US formatted dates. It would be better to use the locale of
> the users for all of these." **(decided)**
> Where it comes from: **a member setting, with the browser's language as the default.** **(decided)**

## 1. What is wrong now

Every date formatter in `src/lib/dates` (and two beside them) is hard-wired to `en-US`: "Mar 5, 2027",
"Fri", "Friday, March 5", "Oct 9, 2026, 15:04". Someone who reads "5 mrt 2027", "5 mars 2027" or "5. März 2027"
gets American month-first dates and English month and weekday names whatever they have set. The app has no
locale concept at all: no column, no header read, `<html lang="en">`.

What does **not** change: the *words* of the interface are English and stay English (this is dates only);
times stay 24-hour (`hourCycle: "h23"`, as today: "14:00", never "2:00 PM") in every locale, because the
programme and shifts already read that way and nobody has asked otherwise; Exact mode still prints a full
date, in the reader's locale; Period mode still prints a weekday, in the reader's locale; stored dates never
change.

## 2. The model

**A viewer's locale** = their own `Member.locale` if set, else the best match from the request's
`Accept-Language`, else `en-US`. Same shape as the date display mode (`member override ?? default`), with the
browser standing where the community default stands there.

- A locale is a BCP 47 tag ("nl-BE", "fr-BE", "de-DE", "en-GB"). It is validated with
  `Intl.DateTimeFormat.supportedLocalesOf` before it is stored or used; an unknown tag is ignored, never a
  crash.
- `Accept-Language` is parsed properly (q-values, wildcards, the first one the runtime supports), not just the
  first token.
- Signed out (the admission page): the header only.
- **An email or notification to someone**: the recipient's own `Member.locale` where they are a member,
  otherwise `en-US`. There is no browser to ask. (Applicants have no member row; they get `en-US` until
  they have one. Noted in §6.)

**Where the locale lives in code.** The two request-scoped objects pages already hold carry it, so almost
no page changes:

- `getViewerLocale()` (`src/lib/viewer-locale.ts`, `cache()`d like `getViewerClock`) reads the member row and
  `headers()`.
- `ViewerClock` / `clockFor(zone, locale)` carry it: `clock.date`, `clock.dateTime`, `clock.deadline`
  (88 uses in 40 files) get it for free.
- `DayLabeler` / `createDayLabeler(mode, scopes, locale)` carry it: `label`, `heading`, `columnHeading`,
  `shiftRange`, `instantLabel` (30 uses in 14 files) get it for free.
- The pure formatters take an optional trailing `locale = "en-US"`. Defaulting to en-US keeps every existing
  test and any caller that has no viewer (a script, a fixture) byte-for-byte as it was.

## 3. The formatters that change

| Formatter | Today | Change |
|---|---|---|
| `dates/display.ts` `formatExactDate`, `formatWeekday` | en-US, module-level `Intl` objects | per-locale cached formatters, `locale` argument |
| `dates/display.ts` `formatDateRange` | collapses a shared year with a regex that only matches "…, 2027" | rewrite without the regex: format the start as month and day only when both ends share a year. Same en-US output, correct everywhere ("1 sep. – 14 sep. 2027"). |
| `dates/instants.ts` | en-US, `dateStyle: "medium"` | `locale` argument, cache key includes it; still `h23` |
| `dates/day-labels.ts` heading and column heading | en-US | `locale` argument |
| `dates/day-labeler.ts`, `shift-time.ts` | build on the above | carry and pass the locale |
| `event-scheduling/availability.ts` `gridDayHeading`, `gridDayLabel` | en-US, no mode | take the locale |
| `components/EventParticipation.tsx` | en-US (just fixed from server locale) | viewer locale |
| `settings/tabs/HistoryTab.tsx` | hard-coded `en-GB` | viewer locale |
| `dates/timezone.ts` | en-US, used only to *parse* parts | **unchanged**: it reads field values, it never shows them, and parsing must not vary by locale |

One thing a locale can break: code that splits or matches on formatted text. Known case is the
`formatDateRange` regex; step 2 greps for any other (`.replace(`, `.split(`, `includes(` on a label) and the
tests pin them across locales.

## 4. The setting

`member.locale` (`text`, nullable, `null` = follow the browser). Profile page, next to "Date display":

- "Language for dates": "Use my browser's language" (default) or a short curated list written in each
  locale's own name via `Intl.DisplayNames` (English (United Kingdom), Nederlands (België), Français
  (Belgique), Deutsch, Español, and a few more; the list is one constant).
- It says what the browser's language currently is ("Your browser is asking for nl-BE") so the choice is
  informed.
- It changes presentation only; a stored date or tier never depends on it.

No community default: you chose browser-then-member, and the browser *is* the default.

## 5. Steps

1. **Locale, the setting's storage, and the request-scoped viewer locale.** `src/lib/dates/locale.ts`
   (`DEFAULT_LOCALE`, `normalizeLocale`, `parseAcceptLanguage`, `effectiveLocale`), the `member.locale`
   column and migration, `getViewerLocale`. Pure tests for parsing and validation; a DB test for the
   member-over-header order.
2. **Formatters take a locale** (the §3 table) and the clock and labeler carry it. Pure tests: every
   formatter in en-US (unchanged, asserted against the old strings), en-GB, nl-BE, fr-BE, de-DE, and a
   short-period label in each ("Peach Please · Set-up · di"). `instantLabel` vs `formatInstant` parity test
   runs per locale.
3. **Everything that formats a date outside the clock and labeler**: the admission page, `MetaChips`,
   `field-shape`, profile-question indicators, `slots.ts`'s exact string, `scheduling-polls/resolve.ts`,
   `recruitment/interviews.ts` (email text, §2), `HistoryTab`, `EventParticipation`, the programme grid
   headings.
4. **The profile setting**, its action and validation, plus the spec row, settings copy and release note.
   Driven in a browser with the browser language set to nl-BE, fr-BE and en-US, in Period and Exact.

## 6. Things I'm deciding, so say if I'm wrong

- **Times stay 24-hour in every locale.** US readers see 24-hour today and nobody has complained; making it
  follow the locale would turn "14:00" into "2:00 PM" for en-US readers.
- **`<html lang>` stays `en`.** The interface text is English; setting `lang="nl"` would make screen readers
  pronounce English copy as Dutch. Only the date strings are in the other language.
- **Weekday names are the abbreviated form each locale uses** ("di", "Tue", "Di."). Dutch and French
  abbreviations are short enough for the chips and grid headings; I'll check a long one (de "Do.") fits.
- **Numbers are out of scope.** `budget/format.ts` uses `n.toLocaleString()`, i.e. the server's locale, the
  same defect as the one just fixed for dates. Separate follow-up if wanted; it should take the same viewer
  locale.
- **Applicants get en-US in emails** until they are members, as above.
- **No translation of the interface.** "Peach Please · Set-up · Tue" becomes "Peach Please · Set-up · di":
  the event and phase names are the community's own words; only the weekday is localised.

## 7. Risks

- **A locale that renders differently than a test expects** (Node's ICU data differs between builds).
  Tests assert the full-ICU strings; `test.sh` runs in the project's own Node image, so they are stable
  there, and the first step checks `process.versions.icu` and `Intl.DateTimeFormat.supportedLocalesOf`
  for the locales used.
- **A cached formatter keyed without the locale** would leak one reader's format to the next. Every cache
  key includes the locale and there is a test with two locales in one process.
- **The migration** adds a nullable column; nothing to backfill.
