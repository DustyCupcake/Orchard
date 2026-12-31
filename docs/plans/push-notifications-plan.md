# Push notifications and per-member notification preferences

**State:** In progress

**Status:** **slices A, B and C built.** A (2026-12-09, merged): push plumbing, `/sw.js`, `push_subscription`
(migration `0125`), the device card and test button. B (2026-12-11): the preference model
(`notification_preference` and `member.hide_notification_details`, migration `0126`), the catalogue,
the `notify()` dispatcher, the matrix page with presets, and the five existing email sends moved
behind it. C (2026-12-11): four new sources, a nomination reminder, join requests, tier requests and
shifts starting soon (§14); the rest of §5's table is not built. **D** is deliberately unscoped. The product owner
confirmed §10 Q1-Q5 on 2026-12-11, all as proposed: see §10. "Slice A as built" and "Slice B as built"
at the end say where the code differs from this text.
**Real hardware:** an iPhone with the app on the Home Screen has received a test push, and Firefox on
a Mac has (once macOS allowed it). Android and desktop Chrome and Safari are not yet confirmed, and
no push caused by a real *event* has been seen on any device yet. Written after reading `src/lib/mailer.ts`, every current
email send site, `src/lib/messages.ts`, `src/lib/backstop.ts`, `src/lib/accompaniment.ts`, the
profile page and its actions, `src/app/manifest.ts`, `src/proxy.ts`, `next.config.ts`, the
scheduler, the Dockerfile and Caddyfile, and Next 16's own PWA guide
(`node_modules/next/dist/docs/01-app/02-guides/progressive-web-apps.md`).

**What the product owner asked for (2026-12-09):**

> "How about adding push notifications? I have some web apps that when added to the home screen with
> Safari give push notifications. Can we implement that? I imagine there is something similar for
> android and desktop things. We'll also need a whole section of profile or so where people can
> choose what notifications they get in which mode then."

**Working principle (proposed, to be agreed):**

> **A push is a doorbell, not a feed.** It tells a member that something is waiting for them, and
> it always points at a page where that thing already lives. Nothing is only ever *in* a push. A
> member decides, per kind of thing and per channel, whether to be rung, and the default is quiet.

This is the constraint the rest follows from, and it is the one that keeps push consistent with
what the spec already says. `spec.md` is deliberate about not building urgent broadcast ("No
built-in urgent notification, on purpose", Assemblies; "a visible flag surfaced on a page, not a
push notification", `listApplicationAlerts`). That stance is about the *community* pushing at
*members*. A member who chooses to be rung about something that is already on their own dashboard is
the opposite thing: it is consent, which is the line `needs-action.ts` already draws between a
personal obligation and a shared one. §2 spells out how each existing "no push" statement is
reconciled so the spec isn't left contradicting itself.

**Not numbered phases.** Per the project's convention, each slice in §9 is a standalone feature.

---

## 1. Current state (verified against the code)

- **Installability is already done.** `src/app/manifest.ts` serves a dynamic manifest with
  `display: "standalone"`, `scope: "/"`, and 192/512/maskable icons from `/api/community/icon/*`.
  That manifest is exactly what makes iOS treat "Add to Home Screen" as a real web app, which is
  the precondition for iOS push.
- **There is no service worker and no push code.** `docs/roadmap.md` line 13 says on-site mode has
  "no PWA/service-worker layer". That sentence is about *offline resync*, which stays out of scope;
  a push-only worker with no `fetch` handler and no cache is a different thing, and the roadmap line
  is reworded when this lands (§11) so the two don't read as contradicting.
- **Notification today means email, gated by one boolean.** `member.email_notifications_enabled`
  (default true), set from one checkbox on `/profile` ("Email me targeted messages and
  announcements") and one on `/welcome`. It is checked *ad hoc at each send site*, not in one
  place: `messages.ts` `deliverToRecipients`, `backstop.ts` `notifyBackstopOfHardFlag`,
  `accompaniment.ts` (whose own comment records "the first version forgot"). Other emails ignore it
  on purpose (magic link, email verification, admission mail to people who aren't members yet,
  support requests).
- **Twelve email kinds** in `mailer.ts`: magic link, task nomination, email verification, outbound
  message, backstop hard flag, support request, admission received / accepted, accompanier named,
  interview invite / confirmed, asked-for-more. Of those, the member-facing, preference-relevant
  ones are nomination, outbound message, backstop, accompanier named and the interview mails.
- **Everything else is in-app only.** The Dashboard feed (`getPersonalFeed`, split into `personal`
  and `shared` by `needs-action.ts`) and the nav badges are where join requests, tier requests,
  placement invites, shift needs, budget and kitchen needs, assemblies you owe an answer to and
  input-round questions surface. None of them sends anything.
- **A scheduler already exists.** `src/instrumentation.ts` registers node-cron jobs in the one
  Node process (`registerJob`, every 5 minutes). Sending a push needs no queue system and no
  second process; reminders need a job, and the mechanism is there.
- **`APP_URL` is the public origin** (`publicAppUrl()`), set in `.env` and read by Compose via
  `env_file`. Caddy terminates TLS (Let's Encrypt) and reverse-proxies everything, which is the
  HTTPS requirement satisfied.
- **`src/proxy.ts` skips paths containing a dot** (`.*\\..*`), so `/sw.js` is served straight from
  `public/` with no proxy involvement. The Dockerfile already copies `public/` into the standalone
  image. No CSP is configured, so none blocks a worker.
- **`member.timeZone` already exists** (personal, falls back to the community's). It is what quiet
  hours would read (§9, follow-ups).

## 2. What each platform actually does

One implementation covers all of them: this is the W3C Push API plus VAPID (RFC 8030 / 8292), not
three integrations. No Apple developer account, no Firebase project, no native shell. The browser
vendor's push service relays the message and our server only holds a URL and two keys per device.

| Platform | Works? | The catch |
|---|---|---|
| **iPhone / iPad** (iOS 16.4+) | Yes, **only when added to the Home Screen** | Not in a Safari tab. The permission prompt must be triggered by a tap, *inside the installed app*. So the UI has to detect "in Safari, not installed" and explain *Share → Add to Home Screen* instead of showing a dead button. |
| **Android** (Chrome, Edge, Firefox, Samsung) | Yes, in the browser or installed | Installed is nicer (own icon, own notification channel), not required. |
| **Desktop** (Chrome, Edge, Firefox; Safari on macOS 13+) | Yes, in the browser | Needs the browser to be running (not necessarily the tab open). Safari on Mac does not need installing. |

Three platform rules shape the design:

1. **Every push must show a notification** (`userVisibleOnly: true` is mandatory). WebKit enforces
   it harder than the others: a worker that receives a push and shows nothing gets its
   subscription revoked. So the worker always calls `showNotification`, and the common trick of
   "suppress it if the app is in the foreground" is not available. Duplicates are handled with the
   notification `tag` instead, which replaces rather than stacks.
2. **A subscription is per browser per device, and is bound to the VAPID key it was made with.**
   A member has *several* (phone, laptop, tablet), and rotating the server's key silently orphans
   all of them. The key is therefore generated once, kept in `.env`, and treated like
   `SESSION_SECRET`.
3. **Payloads show up on lock screens.** This app holds conflict reports, emergency-access
   activations, mediation duties and sensitive profile answers. A push body is read by whoever is
   standing next to the phone. See D5.

Newer Safari also accepts a "declarative" push payload that needs no worker code. That is a later
refinement, not something this plan relies on; the worker is needed for everyone else anyway.

## 3. Decisions

**D1 — Web Push with `web-push`, nothing native.** One standards-based path for iOS, Android and
desktop. The `web-push` npm package does the VAPID signing and the RFC 8291 payload encryption.
The alternative is hand-rolling both on `jose` + `node:crypto`; it is about a hundred lines and
exactly the sort of crypto that is easy to get subtly wrong, so the dependency is the cheaper
risk. It is the one new runtime dependency.

**D2 — A push-only service worker at `/sw.js`.** A static file in `public/`, scope `/`, with
exactly three jobs: show the notification on `push`; on `notificationclick`, focus an existing app
window and navigate it (or open one); and on `pushsubscriptionchange`, resubscribe and tell the
server. **No `fetch` handler, no caches, no offline behaviour.** `next.config.ts` gains a `headers()`
entry giving `/sw.js` `Cache-Control: no-cache` so an updated worker is picked up. The click target
is read from the payload and accepted only if it is a same-origin *path* (starts with a single `/`);
anything else falls back to `/dashboard`.

**D3 — Subscriptions are rows, not a column.** `push_subscription`: `id`, `member_id` (cascade),
`endpoint` (unique), `p256dh`, `auth`, `label` (derived from the user agent, e.g. "iPhone · Home
Screen app"), `created_at`, `last_used_at`, `last_error`, `failure_count`. Deleted on a 404/410
from the push service, and after repeated other failures. **The endpoint is a bearer capability**:
anyone who has it and the keys can push to that device. It is never shown in the UI, never logged,
never returned from an API.

**D4 — Channels and categories, stored sparsely.** The code owns a catalogue
(`src/lib/notifications/catalogue.ts`): each category has a key, group, label, description,
default channels, and whether its lock-screen text is generic (D5). The database stores only what a
member *changed*: `notification_preference (member_id, category, channel, enabled)`, primary key on
the three. No row means "the catalogue's default". That way adding a category later needs no
backfill, and changing a default moves everyone who never touched it, which is the intent.
Channels are `push` and `email`. **In-app (dashboard and badges) is always on and is shown as such**,
not as a column that can be unticked: it is the page every push points at, and the principle in
the preamble depends on it existing.

**D5 — Lock-screen text is a property of the category.** Each category is either `specific`
("Priya asked if you could take *Fix the water line*") or `generic` ("Something needs your
attention"). Anything touching conflict reports, emergency access, mediation, interviews or other
sensitive-data surfaces is `generic` and is not configurable to specific. A member-level
"hide details on my lock screen" switch that forces everything generic is cheap and is included in
slice B.

**D6 — `email_notifications_enabled` stays, as the email channel's master switch.** The matrix
refines *within* it; unticking it silences all email categories regardless of rows. No backfill
and no column drop, so nothing about current members' email behaviour changes on deploy. The
dispatcher is the only reader of it afterwards; the three ad hoc checks above are removed as each
send site is moved over (§9 B). The mandatory transactional emails (magic link, verification,
admission mail) stay outside the catalogue entirely, since there is nothing to choose.

**D7 — One dispatcher, best-effort, called after the transaction.**
`notify(recipientIds, { category, title, body, url, tag, email? })` in
`src/lib/notifications/dispatch.ts`. It resolves preferences for all recipients in one query, sends
to every subscription of every member who has `push` on for that category, and calls the optional
`email` thunk for those with `email` on (existing `mailer.ts` functions keep their bespoke bodies;
the dispatcher decides *whether*, not *what*). Failures are logged and swallowed, never thrown into
the caller, matching the "a notification, not a transaction" posture in `accompaniment.ts`. It never
notifies the actor who caused the event, and it is a no-op for `push` when VAPID keys are unset.
The transport (`web-push`) sits behind one small function so tests can substitute it.

**D8 — The SSRF risk is real and gets a guard.** The server will `POST` to whatever endpoint a
client registers. Without a check, a member could register `http://10.0.0.5/...` or a cloud
metadata address and have the server call it. Registration therefore requires `https:` and a host
matching the known push services (`fcm.googleapis.com`, `*.push.apple.com`,
`updates.push.services.mozilla.com`, `*.notify.windows.com`), validated in zod and re-checked at
send time. An unlisted host is a clear error, not a silent accept; the list is one constant to
extend if a browser vendor adds one.

**D9 — Devices change hands, so ownership follows the device.** Subscribing an endpoint that
already exists *moves* it to the current member (the browser returns the same subscription to
whoever uses it next). Signing out removes the current device's subscription, best-effort, from the
client before the session ends, so member A logging out on a shared tablet doesn't leave A's pushes
arriving for B to read. Registering is refused while **View-as** is active (`assertNotViewingAs`,
the same guard the profile actions use): an admin viewing as someone must not be able to attach
their own phone to that person, or the reverse.

**D10 — VAPID configuration is runtime, not build-time.** `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`
and `VAPID_SUBJECT` (a `mailto:` taken from `SMTP_FROM`, else the `APP_URL`) are read from the
environment. The public key reaches the browser from a server component or a small route, **not**
through `NEXT_PUBLIC_*`, because that is inlined at build time and this app ships one Docker image
to every deployment. `scripts/deploy.sh` already generates random secrets on first run; it gains a
keypair step. With keys unset, push is simply off: the UI says "Push isn't set up on this server
yet", exactly as the mailer falls back to logging when no SMTP is configured.

## 4. The member's section

A new page, **`/profile/notifications`**, linked from `/profile` (the profile page is already long,
and this has its own device state to show). It holds:

1. **This device.** One card whose content depends on where the member is:
   - *Browser can't do push:* says so and why.
   - *iPhone/iPad in Safari, not installed:* the Add-to-Home-Screen steps, with no button.
   - *Not asked yet:* "Turn on notifications on this device" (a tap, as the platforms require).
   - *Granted and subscribed:* confirmed, with **Send a test notification** and **Turn off on this device**.
   - *Blocked in the browser:* how to re-enable it in system settings, because a page cannot re-prompt.
2. **Your devices.** Each subscription by label and last-used date, with Remove. Never an endpoint.
3. **What to be told about.** The matrix: rows are categories grouped by kind, columns are **Push**
   and **Email**, with a fixed note that the Dashboard always shows everything. A short row of
   presets sits above it (*Only things asked of me*, *Plus messages*, *Everything I'm on the hook
   for*, *Nothing*) so enabling push on a phone isn't followed by a wall of unticked boxes.
   It is one ordinary form with checkboxes named `pref:<category>:<channel>` and a Save, like the
   rest of the profile; only the device card is a client component.
4. **Hide details on my lock screen** (D5).
5. The existing "Email me targeted messages and announcements" checkbox moves here as the email
   master switch (D6) and is removed from the main profile form. The `/welcome` checkbox stays.

Visual conventions follow `docs/design_handoff_conventions/README.md` and `globals.css` (size tokens
written `text-[length:var(--text-body)]`, the existing `CheckField`, card and button classes).

## 5. Categories

The catalogue is code, so this list is a starting point rather than a schema. **Slice B wires only
the first group**, which are the events that already send email today; the rest are listed because
each is a small follow-up once the dispatcher exists (§9 C).

| Group | Category | Source today | Lock screen | Proposed default |
|---|---|---|---|---|
| **Asked of you** | Task nomination | `sendTaskNominationEmail` | specific | push + email |
| | Accompanier named | `accompaniment.ts` | specific | email |
| **Messages** | Targeted message | `messages.ts` | specific | email |
| | Community announcement | `messages.ts` | specific | email |
| **Holding a duty** | Backstop hard flag | `backstop.ts` | specific | email |
| *Slice C* | Join request to resolve | dashboard only | specific | push |
| | Tier request to confirm | dashboard only | specific | push |
| | Placement invite / moved | dashboard only | specific | off |
| | Shift starting soon (new reminder job) | none | specific | push |
| | Nomination reminder / deadline | spec'd, partly built | specific | push |
| | Input round opened | scheduler | specific | off |
| | Assembly voting open, *you* owe an answer | dashboard only | specific | off |
| | Interview invite / confirmed | `interviews.ts` | **generic** | email |
| | Emergency access used on you | dashboard only | **generic** | push + email |
| | Mediation / conflict duty | dashboard only | **generic** | off |

Push defaults are deliberately thin: only direct asks ring a phone until the member opts into more.

## 6. Security and privacy

- **No secrets in the payload.** The body is the notification text plus a path. Payloads are
  encrypted end to end to the device, but they still render on a lock screen (D5).
- **The endpoint stays server-side** (D3) and is validated against the push-service allowlist (D8).
- **Every route and action acts only on the caller's own rows.** Subscribe, list, remove, test and
  save-preferences all derive the member from the session, never from a body parameter, and refuse
  under View-as (D9).
- **No new standing authority.** Nothing here is gated by a task or a module; it is self-service,
  like the rest of the member's own space ("always self-service, never gated by anything",
  `spec.md`). Receiving a push confers no access: the page it points at checks permission itself.
- **A push never carries an action.** The existing click-to-act email tokens (nomination
  accept/decline) are deliberately *not* reproduced in notification action buttons: a lock-screen
  button that decides a task assignment is one stray tap from a consequential change. The push opens
  the page; the page asks.
- **Rate and size.** Payload kept well under the 4 KB limit; one push per event per device with a
  `tag` so a burst collapses; a send that reaches a dead endpoint deletes it.

## 7. Operations

- **Keys.** `npx web-push generate-vapid-keys` once; store in `.env`; back them up with the other
  secrets. Rotating them invalidates every subscription (members re-enable on each device), so it
  is a documented emergency action, not routine.
- **`.env.example`, `docker-compose.yml`** (already uses `env_file`), **`scripts/deploy.sh`** (keypair
  on first run), **`README.md` / `CONTRIBUTING.md`** get the variables and the one-paragraph "how push
  is configured".
- **IPv6.** `deploy.sh` and `mailer.ts` both record that the reference deployment is an
  *IPv6-only* VPS, where SMTP relays were unreachable. Push is outbound HTTPS to Apple, Google and
  Mozilla's push services. Whether each of those is reachable from that box is **not known**, and it
  is the first thing to check, before any code: `curl -6 -sI https://web.push.apple.com` and the same
  for `fcm.googleapis.com` and `updates.push.services.mozilla.com` from the VPS. If one fails the
  design doesn't change, but "iPhones work, Android doesn't" would otherwise look like a bug in the
  code.
- **Failure visibility.** `last_error` and `failure_count` on each subscription, shown in the device
  list as "not reaching this device" so a member can tell a dead subscription from a quiet inbox.

## 8. Testing

Vitest against the real Postgres, in the repo's usual way, with the transport substituted (D7):

- preference resolution: catalogue default, explicit override, the email master switch (D6),
  and the lock-screen switch forcing generic text;
- the dispatcher: fan-out to every device of a member, none to the actor, a dead endpoint
  (410) is deleted, a transient failure increments `failure_count` without deleting, one bad device
  doesn't stop the others, push skipped cleanly when keys are unset;
- registration: the endpoint allowlist rejects `http:`, bare IPs and unlisted hosts; an existing
  endpoint moves to the new member; a second member cannot read or remove the first's rows; refused
  under View-as;
- the worker's path check, as a small pure function extracted so it can be unit-tested.

**What the suite cannot prove** is that a real device receives a real push. Slice A exists largely to
find that out early, on real hardware: an iPhone with the app on the Home Screen, an Android phone,
and desktop Chrome and Safari, against HTTPS (the deployed box, or `next dev --experimental-https`
locally). Per the repo's workflow, UI verification runs `next dev` against its own database, not the
test one, and Docker leftovers are cleaned up afterwards.

## 9. Build order

Each is a standalone feature, shippable alone.

**A. Push plumbing and "this device."** `web-push` dependency; VAPID config and graceful-off;
`push_subscription` table and migration; `public/sw.js` and the `/sw.js` header; subscribe /
unsubscribe / list / test routes with the allowlist, ownership and View-as rules; the device card
and device list on `/profile/notifications`; sign-out cleanup; the transport seam. Nothing else
sends a push yet except the test button. **This is the slice that proves iOS on a real phone, which
is the biggest unknown, so it comes first and alone.**

**B. Preferences, dispatcher, and the existing events.** `notification_preference` table and
migration; the catalogue; `notify()`; the matrix, presets, lock-screen switch and the moved email
checkbox; the five existing email sends moved behind `notify()` with their ad hoc opt-out checks
deleted; push added to them. Includes the first in-app documentation page ("Getting notifications on
your phone").

**C. New event sources.** One small change each, in rough order of value: join requests and tier
requests (people waiting on a decision), nomination reminder, shift-starting-soon (the first new
scheduler job), then the rest of §5's second half.

**D. Follow-ups, deliberately not scoped.**
- *Quiet hours.* Reads `member.timeZone`. It needs held delivery (a `pending_push` queue drained by
  the scheduler), not a flag, since a push can't be recalled once sent; so it is its own feature.
- *App badge.* `navigator.setAppBadge` with the personal needs-action count, which iOS supports for
  installed apps that have push permission.
- *Digest.* A single daily "3 things are waiting" for members who want rings but not a stream.
- *Declarative Web Push* for newer Safari.

## 10. Open questions for the product owner

**All five answered 2026-12-11, each as recommended below:** (1) *mode* means channel, per category; (2) a member-chosen
push is acceptable, and `spec.md` now says so (§11); (3) thin defaults, only direct asks ring a phone;
(4) sensitive categories are always generic on a lock screen, a fixed rule and not a setting; (5) slice A
first. The text of each is kept as asked.

1. **What does "in which mode" mean?** This plan reads it as **channel**: for each kind of
   notification, the member picks push, email, both or neither (D4). Other possible readings: *per
   device* (phone rings, laptop doesn't), which the device list covers only crudely by removing a
   device; or tied to **on-site mode**, e.g. "while the event is on, ring me for these". I've built
   the first and assumed the others are not wanted; correct me if not.
2. **Is "a doorbell the member opts into" acceptable against the spec's "no built-in urgent
   notification" lines?** I believe yes, because the stance is about community-to-member broadcast
   and this is member-chosen. The consequence is a short edit to `spec.md` so the lines say that
   explicitly (§11). The one to look at hardest is *Assembly voting open*: I've defaulted it **off**
   and per-member, never community-triggered.
3. **Defaults.** Push on only for direct asks, everything else opt-in (§5, §4's presets)? Or lean
   noisier at the moment a member enables push?
4. **Generic lock-screen text** for the sensitive categories (D5): agreed as a fixed rule, not a
   member setting?
5. **Slice A on its own first**, so an iPhone test happens before the preference model is built on
   top of it?

## 11. Documents to update when it lands

`spec.md` (Notifications & communications: the push channel, the preference model, and the
reconciliation in §10 Q2 against the Assemblies and recruitment-alert lines); `roadmap.md` line 13
(the "no service-worker layer" sentence, so it says *offline* explicitly); `CHANGELOG.md` and
`src/lib/docs/content/releases.ts` (a member-facing note; `tests/orchard-docs.test.ts` checks the
citation); `README.md`, `CONTRIBUTING.md`, `.env.example` and `scripts/deploy.sh` (§7); and this
plan's status line, in the same commit as each slice, archiving it with the last one.

---

## 12. Slice A as built (2026-12-09)

Built as §9 A describes, with these specifics the plan left open:

- **Routes** under `/api/push/`: `GET public-key`, `GET|POST|DELETE subscriptions` (DELETE takes the
  browser's own endpoint in the body), `DELETE subscriptions/[id]`, `POST test`. Every mutating one
  uses `requireWriteMember`, so View-as refuses them and `tests/api-write-guard.test.ts` covers it.
- **Knowing "this device".** The server never sends an endpoint to a page. The device list carries
  an 8-hex-character SHA-256 fingerprint of each endpoint, and the browser hashes its own to find its
  row (`endpointFingerprint`, `src/lib/notifications/push-endpoints.ts`).
- **Sign-out** (`forgetThisDevice`, `src/lib/push-client.ts`, called from the sign-out form in
  `AppShell.tsx`) deletes the server row and, only once that succeeds, drops the browser's own
  subscription too, so the two stay in step. Time-boxed to 3 s so it can never block logging out.
  Consequence: signing back in on that browser shows "Reconnect this device" rather than silently
  resuming. A browser holding a subscription the server has forgotten shows the same.
- **Keys.** `scripts/generate-vapid-keys.mjs` (Node `crypto` only, `npm run push:keys`), run inside
  the app image by `scripts/ensure-push-keys.sh`, which writes the pair into `.env` only when it has
  no usable one, and which **both `rebuild.sh` and `deploy.sh` call**. `rebuild.sh` is the one that
  matters in production: a box is redeployed by pulling the CI image, not by `deploy.sh` (whose
  `docker compose build` also isn't something to run on the small VPS). The first version of slice A
  put the step only in `deploy.sh`, where an existing install would never have reached it. After
  generating, `rebuild.sh` re-hashes `.env` so the app is recreated to read the keys and the next
  run is a no-op. The host needs no Node. `VAPID_SUBJECT` falls back to `SMTP_FROM`, then an https `APP_URL`.
- **Failure policy.** 404/410, or a row whose host no longer passes the allowlist, deletes the row;
  any other failure counts, and the fifth in a row deletes it. The list shows "not reaching this
  device" from the third.
- **Dependency:** `web-push` 4.0.0 with `@types/web-push` 3.6.4. The types are for v3; the surface
  this code uses is unchanged and `tsc` is clean.
- **Not done, on purpose:** the preference matrix, the dispatcher, any real event sending, the
  `/profile` email checkbox move, the in-app "Getting notifications on your phone" page, the
  `spec.md` reconciliation (§11), and a member-facing release note, all of which belong with slice B,
  when something a member would notice starts sending. Only the roadmap's service-worker sentence
  was reworded now, because slice A is what makes it untrue as written.

---

## 13. Slice B as built (2026-12-11)

Built as §9 B describes, with these specifics the plan left open:

- **Schema.** `notification_preference (member_id, category, channel, enabled, updated_at)`, primary key
  on the first three; `member.hide_notification_details`. `category` and `channel` are plain text, not
  enums, because the catalogue is code and grows. Migration `0126`.
- **Saving only departures.** `writeMatrix` deletes a row whenever the chosen value equals the
  catalogue default and upserts otherwise, so a row always means "this member changed this". A preset
  rewrites the push column only and leaves email, the master switch and the lock-screen switch alone.
- **`emailRequired`.** The plan's D6 said the email switch would be the dispatcher's only gate and that
  "nothing about current members' email behaviour changes". That was not quite true for one send: the
  nomination email never checked the switch, while messages, backstop and accompaniment did. Moving it
  behind the switch would have meant a member who had only ever opted out of announcements stopped
  getting an email that has a reply window running against them, and then had a non-response logged. So
  `task_nomination` is `emailRequired`: always emailed, shown as "Always", with push the only choice.
  This is the one place the matrix has a column a member cannot change.
- **`notify()` signature** differs a little from D7's sketch: the email argument is a function of
  `{memberId, address}` and the dispatcher resolves the address (`resolvePrimaryEmail`) itself, so every
  send goes to the one address a member chose for delivery and a member with two login identities is
  never mailed twice (the bug `messages.ts` once had). It returns `{pushed, emailed}` counts, never
  throws, and is not exported from the `notifications` barrel because it imports `web-push`.
- **Categories wired:** `task_nomination`, `accompanier_named`, `targeted_message`,
  `community_announcement` (told apart from the former by the message's scope), `backstop_hard_flag`.
  (The groups, and the presets built on them, were reshaped in slice C: see §14.)
- **The page.** `/profile/notifications` gains presets (their own form, so pressing one can never be
  mistaken for Save), the matrix as an ordinary table of checkboxes named `pref:<category>:<channel>`
  with a Save, the email master switch relabelled "Email me the things I've ticked above", and "Hide
  details on my lock screen". The profile form lost its email checkbox, and `updateProfile` stopped
  writing the field: left as it was, the missing box would have turned email off on every profile save.
  `/welcome`'s checkbox is unchanged. Under View-as the form is a disabled fieldset, and the actions
  refuse regardless.
- **Docs.** `spec.md` gains "Push notifications, and choosing what you're told" and a sentence on the
  Assemblies "no urgent notification" line; a member-facing page "Getting notifications on your
  phone" in the Library; a release note; the changelog entry.
- **Not done:** the lock-screen *generic* categories (interviews, emergency access, mediation) exist in
  the catalogue only once their sources do, in slice C; the plan's quiet hours, badge and digest are
  slice D.

---

## 14. Slice C as built (2026-12-11)

Four of §5's second-half rows, in §9 C's order of value, each through `notify()`:

| Category | Source | Default | Notes |
|---|---|---|---|
| `nomination_reminder` | `remindPendingNominations`, a 5-minute job | push + email | Halfway through the window, once (`task_nomination.reminded_at`, claimed in the `UPDATE` that checks it). Reuses the first push's `tag`. Email has no answer buttons (the original tokens can't be reissued) and points at the Dashboard. |
| `join_request` | `claimOrRequestToJoin`, after commit | push | To whoever `canResolveJoinRequest` allows, found by asking that rule of the holders and the scope's coordinators, never by restating it. |
| `tier_request` | `requestTier`, after the insert | **off** | To the tier's members and Admins holders. **A deviation from §5's table**, which said push: a tier can have dozens of members, and ringing all of them per request is not a direct ask. |
| `shift_starting_soon` | `remindUpcomingShifts`, a 5-minute job | push | An hour ahead, once (`shift_signup.reminded_at`); window `(now, now + 1h]` so a deploy can't reach back at old shifts. Names the shift, not its time. |

- **A fifth source, added after being asked about it:** `application_received`. The spec says "on
  submission, everyone subscribed to recruitment notifications is alerted with a link", which had only
  ever been a dashboard flag, and §5's table missed it. Sent after the application is stored, to active
  subscribers and holders of a recruitment task that covers the application's cycle; it says only that
  one is waiting, never who from. Push only, default on (the recipients opted in or hold the duty), in a
  new *Recruitment* group that "Just the essentials" includes. Both submission paths call it; only the
  public form has a test.
- **A sixth and seventh, added the same way:** `support_request` (being asked to vouch for someone
  joining, the one member-facing email with no push; push default on, email still always, since it
  always was, and `notify()` now returns `reachedIds` so `pokeForSupport` can still report who could
  not be reached) and two input-round pushes, `input_round_open` and `input_round_closing`, both off by
  default in a new *Questions to answer* group. The closing one needs care: a round only closes when
  the next replaces it and an empty cutoff makes no round, so it is sent only when something is queued
  behind the current round, once (`input_round.closing_reminded_at`), within 24h of the cutoff, to members
  who have answered none of it and didn't ask all of it. The spec's "a day ahead: get your questions in"
  reminder, aimed at people who *ask*, is a third, unbuilt option. Of the emails, nothing else is a push
  candidate: login link and address verification are sensitive, and the rest go to applicants.
- **`noEmail`** is a new catalogue flag for categories that only exist as a push: the matrix shows a
  dash, nothing is stored, nothing is ever emailed.
- **Groups were rearranged** so the presets are honest: *Asked of you* (nomination, reminder, join
  request), *Coming up* (shift), *Messages and news* (messages, announcements, accompanier named),
  *Holding a duty* (backstop, tier request). "Just the essentials" (the first preset, renamed from "Only
  things asked of me") is exactly the default state, and `tests/notify.test.ts` holds it there.
- **Not built:** *input round opened*, *assembly voting open*, *placement invite / moved*, *emergency
  access used on you*, *mediation / conflict duty*. Each is "dashboard only" today and needs its own
  source found and its own call on whether a push belongs there; the last three would be the generic
  lock-screen categories, so `lockScreen: "generic"` still has no member in the catalogue and the
  fixed-generic rule is covered only by the member-level switch's tests. *Interview invite / confirmed*
  go to applicants, who are not members and have no device, so they don't belong here at all.
- **Slice D** (quiet hours with held delivery, the app badge, a daily digest, declarative Web Push) is
  unchanged and unscoped.
