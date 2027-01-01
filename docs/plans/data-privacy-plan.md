# Data privacy: what a community needs to run Orchard lawfully

**State:** Built

**Status:** drafted 2026-12-20 from a read of the code on main (`2a59cda`). **Slices A and B built 2026-12-31, C and D 2027-01-01** (see *Slice A as
built* and so on at the end); E the same day. The decisions below are
**proposed** (marked P1, P2, …) and not yet agreed with the product owner, except where a §9 answer settles them.
**Q1, Q2, Q3 and Q5 answered 2026-12-20** (see §9); Q4 still open, and Q6 built as proposed. Supersedes nothing. Builds on the spec's *Sensitive data*, *Data governance* and
*Member contact & privacy* sections, which stand as written, and on
[`community-voice-plan.md`](community-voice-plan.md)'s content documents (§3.10) and outsider pages (§3.12).

**Not numbered phases.** Each slice in §8 is a standalone feature.

**What the product owner asked (2026-12-20):**

> "How GDPR friendly is this right now? Do I need to add privacy policy and whatnot per community? Anything else
> that's missing when it comes to data privacy?"

**Working principle (proposed, to be agreed):**

> Orchard ships the parts of compliance that are the same for every community, as working features, and gives each
> community a filled-in starting point for the parts that are its own. It never pretends a community is compliant
> because the software is.

This plan is not legal advice, and nothing in it replaces each community taking its own.

---

## 1. Who is responsible for what

One install is one Community (`src/lib/community.ts`). The Community running an install is the **controller** for
everything in it: it decides what is collected and why (spec, *Data governance*). Orchard, the software, is not a
party at all: nobody at the Orchard project sees an install's data. The hosting company, the email provider and any
sign-in provider are the Community's **processors**.

So "a privacy policy per community" is "a privacy notice per install", written by that Community, naming that
Community. Orchard's job is to make the notice easy to write correctly, impossible to miss, and true: every promise in
it ("kept for 12 months", "you can download your data") should be something the software actually does.

## 2. What exists today

Strong, and specific to Orchard rather than boilerplate:

- **Special-category data behind explicit, per-purpose consent.** `ConsentPurpose` / `ConsentRecord`
  (`src/db/schema/member-privacy.ts`, `src/lib/consent.ts`); per-(answer, rule) audience consent
  (`answer-rule-consent.ts`); withdrawal revokes reading, not just a flag; members manage it at `/profile/privacy`.
- **Transparency at the point of collection** for sensitive questions: who reads it, whether emergency access reaches
  it, whether it feeds a published figure.
- **Emergency access** on Art. 6(1)(d), logged, both parties notified (`src/lib/emergency-access.ts`).
- **Leaving** is written but not reachable: `anonymiseMember` (`src/lib/members/leave.ts`) anonymises the member and
  deletes answers, identities, contact methods and personal attribute rows, and no screen calls it (corrected 2026-12-31). **Admin removal** of a member with no footprint (`src/lib/sign-in/remove-member.ts`).
- **Retention jobs** for the MCP call log (90 days) and unused stored files (`src/instrumentation.ts`).
- **View-as is logged** (`view_as_log`).
- **No tracking:** no analytics, fonts self-hosted at build time by `next/font`, cookies limited to sign-in (no banner
  needed for strictly necessary cookies — to be re-confirmed in slice A, §4.4).
- **Push payloads are end-to-end encrypted** by the Web Push protocol, so Apple/Google/Mozilla's push services carry
  but cannot read them (`src/lib/notifications/push-payload.ts`).
- **The apply form** records the consensus-window disclosure the applicant ticked (`recruitment_application_consent`).

## 3. What is missing

| # | Gap | GDPR | Slice |
|---|---|---|---|
| G1 | No privacy notice anywhere, and nothing linking to one from the pages where data is collected | Art. 12–14 | A |
| G2 | No way for a member to get a copy of their data | Art. 15, 20 | B |
| G3 | Most data kept forever: declined/withdrawn admissions and their form responses, inquiries, unmatched sign-ins, engagement events, emergency access log, outbound messages, settings history; no sweep found for expired magic-link tokens, action tokens or sessions | Art. 5(1)(e) | C |
| G4 | Erasure only works for a member who can sign in and does it themselves; nothing for a former applicant, an inquirer, or a member who has lost access | Art. 17, 12(3) | D |
| G5 | Non-members' data (applicants, inquirers, emergency contacts, people named in conflict reports) isn't covered by any notice | Art. 14 | A |
| G6 | The engagement record (non-response tracking) is visible to coordinators but not to the member it is about | Art. 15, 5(1)(a) | B |
| G7 | Processors (host, Brevo, OIDC provider) aren't listed anywhere a Community would think to look; no DPA checklist | Art. 28, 13(1)(e) | A, E |
| G8 | No guidance for the obligations outside the code: records of processing, breach response within 72 hours, a DPIA for health/orientation data, the legal entity | Art. 30, 33, 35 | E |
| G9 | No backup script (roadmap), so nothing says how long backups keep data a member asked to have erased | Art. 5(1)(e), 17 | C, E |

*2026-12-31: G9 is half closed. `scripts/backup.sh` exists, with `--keep` to delete old archives; nothing yet says how
long copies should be kept.*

## 4. Slice A — the privacy notice

### 4.1 A content document, `privacy` (P1)

The notice is a **content document** (voice plan §3.10) with key `privacy`: drafted by anyone, **published by an admin**
(Q1, answered 2026-12-20: no new permission), versioned, restorable, in the settings history. That gives the notice a version
history for free, which matters: a member who agreed under one wording is entitled to know what it said.

Why not a public-site extra page: the notice must exist whether or not the Public site module is on, and must be
reachable by an applicant on `/apply` at any time. Why not a free text setting: it needs drafts and versions, and the
mechanism already exists.

### 4.2 A template that knows the install (P2)

The default (the document with no row yet) is a **template generated from what the install actually does**, in the
§3.1 syntax, with the community-specific parts left as visible placeholders the publish step refuses to ship while any
remain (`{{fill in: your registered address}}`). Generated sections:

- **Who we are and how to contact us** — from the voice document's sender name and public contact address; the
  registered address and (if any) a DPO are placeholders.
- **What we collect and why** — one paragraph per area that is on: membership and tasks (necessary to take part,
  Art. 6(1)(b)); each `ConsentPurpose` with its label and notice text (consent, Art. 6(1)(a) / 9(2)(a)); emergency
  contacts (vital interests, with the line the spec already asks for about people with no account); recruitment, if
  the module is on; kitchen dietary signals, if on; engagement tracking; push notifications.
- **Who else handles it** — the hosting provider (placeholder), the email provider (named from the mailer config:
  Brevo or SMTP host), the OIDC provider if configured, the push services (with the encryption note).
- **How long we keep it** — rendered from slice C's retention table, so the notice and the sweeps cannot disagree.
- **Your rights** — access and download (pointing to slice B's screen), correction, erasure (slice D), withdrawal of
  consent (`/profile/privacy`), objection, complaint to the supervisory authority (placeholder, e.g. CNIL for France).

When a generated section's facts change (a module switched on, a purpose added), holders get a needs-action item
"The privacy notice may be out of date", the same shape as the voice plan's "changes waiting".

### 4.3 Where it is linked (P3)

- A fixed route, **`/privacy`**, drawn in the outsider frame (voice §3.12), readable signed out.
- A link in the footer of every outsider page and of the public site; in the app's settings menu; on `/profile/privacy`.
- **At collection**, one line above the submit button: `/apply`, `/inquiry`, `/invite/<token>`,
  `/member-invite/<token>`, `/support/<token>`, `/pair/<token>`, and the first-login screen. Text: "How {community}
  uses what you send: privacy notice." No tick box: the notice informs; it is not itself consent.
- Each `ConsentRecord` already stores `notice_version` for its purpose; additionally record the `privacy` content
  version a member first signed in under, so "what were they told" is answerable.

### 4.4 Cookie check

Audit every cookie set (`src/lib/session.ts`, the OIDC login/callback routes, `login-destination.ts`, the
getting-started action) and list them in the notice's generated section. If all are strictly necessary, no banner;
if any is not, remove it rather than add a banner.

### 4.5 Until a community has published one

An install with no published notice shows a needs-action item to admins from the moment the first non-founder joins,
and `/privacy` shows the generated template with a clear "draft — not yet adopted by {community}" banner rather than
nothing (P4). **`/apply` is not blocked** on it (Q2, answered 2026-12-20): a self-hosted test install shouldn't need a lawyer to
try the form.

## 5. Slice B — your data, downloadable

*Built, with differences: see "Slice B as built".*

### 5.1 The export (P5)

`/profile/privacy` gains **"Download my data"**: a ZIP with one JSON file per area plus a human-readable `README.html`
summarising it. Generated on request, synchronously if small enough, otherwise by the scheduler with a notification
when ready; the file is held in the file store under a `data_export` purpose with a 7-day retention, served only to
its owner.

What goes in is decided **by the catalog, not a list**, the way `remove-member.ts` already reads every foreign key onto
`member`: every row referring to the member is included, so a table added next year is exported without anyone
remembering. Exceptions, each named in the README rather than silently dropped:

- Rows that are **about someone else** as much as the member (an evaluation written about them by another member, a
  conflict report naming them) are included only where the member could already read them in the app; the rest are
  counted ("2 records about you are held confidentially by the community's conflict process") and the README says how
  to ask for them. The `CONFIDENTIAL_TABLES` set in `remove-member.ts` is the starting point.
- Other members' names in shared records (comments on the same task) are kept: those are the member's own context.

A test asserts that every table with a member foreign key is either exported or on the named exception list.

### 5.2 Seeing your own engagement record (P6)

The coordinator's engagement pattern (`src/lib/engagement.ts`) is shown to the member on their own profile, in the
same words the coordinator sees, with why each event was logged. Nothing about a member that is used to decide how to
approach them should be invisible to them.

### 5.3 An admin export for requests that come by email

The same export, run by an admin for a named member, logged in the settings history, for the person who can't sign in.

## 6. Slice C — retention

*Built, with differences: see "Slice C as built".*

### 6.1 One table, in code (P7; hardcoded per Q3)

`src/lib/retention.ts` holds the retention rules: table, what starts the clock, how long, and whether the row is
deleted or anonymised. The scheduler runs one sweep job over it nightly, replacing the two separate jobs. The
privacy notice's retention section renders from the same table. The periods are **hardcoded** (Q3, answered
2026-12-20: "let's just hardcode them for now"); making them community-adjustable is left for later, and the table's
shape shouldn't preclude it. Defaults:

| Data | Clock starts | Default | Then |
|---|---|---|---|
| Declined or withdrawn admission, its form response, evaluations, pairs | declined/withdrawn at | 6 months (Q5) | delete |
| Inquiry | created | 12 months | delete |
| Unmatched sign-in, sign-in setup never completed | created | 30 days | delete |
| Magic-link and action tokens | expiry | 7 days | delete |
| Sessions | expiry | 7 days | delete |
| Engagement events | created | 12 months (or on re-engagement, per spec's reset) | delete |
| Emergency access log | activated | 24 months | delete |
| Outbound message bodies | sent | 12 months | keep the delivery record, drop subject and body |
| View-as log | created | 24 months | delete |
| Settings history | — | kept | actor shown as the leaver's placeholder already |
| MCP call log, stored files | (existing) | (existing) | (existing) |
| Former member's anonymised row | left at | kept | it holds nothing identifying |

Conflict reports are **not** swept automatically: their retention is the conflict process's decision and is a
placeholder in the notice (Q4).

### 6.2 Backups

When the roadmap's backup script is built, it gets a rotation (proposed: 30 days of dailies), stated in the notice. An
erasure is not chased into backups; the notice says that erased data leaves backups within the rotation, which is the
usual and accepted answer.

## 7. Slice D — erasure on request

### 7.1 Admin-run erasure (P8)

An admin action, **"Erase a person's data"**, for a request that arrives outside the app. It takes an email address
and finds everything matching it: a member (any state), admissions, inquiries, unmatched sign-ins, contact methods. It
shows what it found and what it will do, then:

- for a member: runs `anonymiseMember` on their behalf (a second entry point with its own authorisation, admins only,
  logged — not a target parameter on the existing function, whose comment explains why);
- for an applicant or inquirer: deletes the admission/inquiry and its form response.

Logged in the settings history as "Erased data at a person's request" with no identifying detail: the log must not
become a list of who asked to be forgotten.

### 7.2 What erasure doesn't remove, said plainly

Comments, wiki revisions and similar shared records stay under the placeholder (leave.ts's reasoning). Their *text*
may name the person; the notice says so, and says the person may ask for specific passages to be edited, which an
admin does by hand.

## 8. Slice E — the operator's guide

A document in `docs/` (not a plan: reference, read as current) — **`running-orchard-responsibly.md`** — linked from the
README's Deploying section and from Settings. It covers what the software can't:

- **The legal entity** — the roadmap's existing blocker, generalised for any community.
- **Processor agreements** — a checklist: host, Brevo (or the SMTP provider), OIDC provider; where each publishes its
  DPA; EU/EEA hosting or the transfer mechanism if not.
- **Record of processing activities** — a filled-in template from the same facts the notice template uses. Small
  organisations are normally exempt under Art. 30(5), but not when processing special-category data, which any
  community using sensitive questions is.
- **A DPIA** — a short template for health and orientation data; recommended, likely required depending on scale.
- **Breach response** — who decides, the 72-hour clock to the supervisory authority, when members must be told, a log.
- **Answering requests** — how to use slices B and D for access and erasure requests, and the one-month deadline.

Slice E can be written at any time; it needs no code.

## 9. Open questions

- **Q1.** Who may publish the notice? **Answered 2026-12-20: admins.** No new permission; drafting stays open to
  anyone, as with other content documents.
- **Q2.** Should `/apply` and `/inquiry` refuse submissions until a notice is published? **Answered 2026-12-20: no.**
  The admin needs-action item (§4.5) is the nudge.
- **Q3.** Retention: fixed in code, or community-adjustable within limits? **Answered 2026-12-20: hardcoded for
  now.**
- **Q4.** Conflict reports: who sets their retention, and should the template say anything specific?
- **Q5.** Is 12 months right for declined applicants? **Answered 2026-12-20: 6 months** ("perhaps 6 months is
  better").
- **Q6.** Should the export include the member's notification and push device list? Proposed: yes, it is theirs.
  *Built that way 2026-12-31, without the device keys; not yet confirmed by the product owner.*

## 10. Slices and order

| Slice | What | Depends on |
|---|---|---|
| A | `privacy` content document (admin-published), generated template, `/privacy`, links at collection, cookie audit | voice plan F1–F3 (built) |
| B | Download my data, own engagement record, admin export | — |
| C | Retention table and sweep; notice section renders from it | A (for the notice section only) |
| D | Admin-run erasure by email address | B's catalog walk is reused |
| E | `running-orchard-responsibly.md` | — (best after A–C so it can point at them) |

Proposed order: **E's first draft and A together** (the notice is the legal gap; the guide is what a community reads
alongside it), then C, then B, then D.

## Slice A as built

2026-12-31. No migration. Code: `src/lib/privacy/`, `/privacy`, `/voice/privacy/…`. Where it differs from §4:

- **Five sections** are the fields of the document: who we are, what we keep and why, who else handles it, how long we
  keep it, your rights. Two people can edit different ones at once. It lives in Settings → Voice, beside the public
  site, so there are three ways in: there, `/profile/privacy`, and the footer of every page an outsider sees.
- **Admins only** (Q1) needed a content document without a permission: `permission: null` with `adminsMayPublish`.
- **Blanks are `[fill in: …]`**, not `{{…}}`: a brace already means a placeholder in the shared syntax. A blank can be
  saved and not published.
- **"May be out of date"** compares Orchard's text now with the copy recorded when the notice was published, so only a
  real difference raises it. An admin edits the notice, or publishes it again unchanged to say it is still right.
- **`/privacy` never shows the draft.** Until something is published it shows Orchard's own text with a banner, since
  any member can change the draft and it would be on the internet.
- **No record of the version each person was told** (§4.3). Versions are immutable and dated, so the version in force
  on the day somebody applied or joined already answers that.
- **`/pair/<token>` has no line of its own**: it takes no data, only leads to `/apply`, which has one. The footer link
  is there. The line at first login is on `/getting-started/about`.
- **Whoever holds the admin task is asked for a notice** once there is another member, an application or an inquiry.
- **The cookie check** (§4.4) found three cookies: the session (30 days), where to go after signing in (15 minutes) and
  the single sign-on round trip (10 minutes). All are needed for signing in, so there is no banner. The browser's
  own storage holds display choices only.

- **The suggested text was reviewed claim by claim** against the code, by an agent that didn't write it. That is why
  it says who really reads things (any member, where a permission is open to everyone), and why the public page leaves
  out the mail server's address and the community's consent texts until an admin publishes.

**Found by that review, not changed here** (product decisions, for slice D or before):

- *Sensitive questions tick every audience by default* (`ProfileQuestionForm.tsx`, on purpose). GDPR doesn't count a
  box somebody else ticked as consent. The text says "your consent" and that you can untick; whether it holds is open.
- *View-as shows support a member's sensitive answers and emergency details.* It is logged, but the member never sees
  the log.
- *`anonymiseMember` leaves some identifying rows behind*: the admission (name, email, application), an invitation,
  push subscriptions, sessions and login tokens.

**Two promises the notice couldn't make then** (slice C has since settled the first), so the suggested text doesn't. Slices C and D change it, and every admin is
then told their notice may be out of date:

- *How long:* it says applications and messages are kept until somebody asks for them to be deleted, because slice C's
  periods aren't enforced yet.
- *Leaving:* §2 says leaving anonymises a member. The function exists (`anonymiseMember`) and is tested, but **no
  screen calls it**, so a member can't leave by themselves today. The text says to write to the community. Slice D
  should add the button as well as the admin's route.

## Slice B as built

2026-12-31. Migration `0164_member_data_copy` (one enum value). Code: `src/lib/data-export/`, `/api/data-copy`,
`/settings/data-copy`, `/profile/privacy`. Where it differs from §5:

- **A list in code, held to the catalog by a test**, rather than read from the catalog when somebody downloads (§5.1). A
  table nobody had thought about would otherwise go straight into people's files, with whatever it says about others.
  The test asks the database for every column that refers to a member, and fails until each is exported or named as
  left out. For rows that are the member's own it does the same for every column.
- **Confidential records are not counted.** §5.1 has the README say "2 records about you are held confidentially". That
  tells somebody a conflict report names them, which the app takes care never to do. Every copy says the same sentence
  instead, whether or not there is anything behind it.
- **Always made while you wait, never stored.** A member's data is text and small, and a stored copy would be a second
  pile of everything about somebody to guard and delete. So no `data_export` purpose and no 7-day retention.
- **The administrator's copy is smaller, not "the same export"** (§5.3). Administrators can't open sensitive answers,
  emergency contacts, money or concerns, and a copy for somebody else must not become the way to. It has only the
  columns the app shows every member with the person's name on them, pinned by a test. It says what it lacks, and that
  the full one comes from signing in. Only a holder of the Admins task can make it, not everyone who passes as an
  administrator while nobody holds it or where Admin is open to all.
- **The engagement record** (§5.2) is on `/profile/privacy`. A coordinator sees the level and the number; the member
  also sees which requests.
- **The steps of joining are left out, dates included.** A community check nobody raised a concern in passes exactly at
  its deadline, whose length every member can read, so any other date says that somebody did.

**Known limits.** Old and new values in *Settings you changed* can hold raw ids, as the settings history does. Data that
isn't linked to the member by an id is only said to exist, not exported (inquiries, login addresses).

**What it doesn't hold**, said in every copy: what others wrote about the member while they were joining, who looked at the
app as them (the dates are there), anonymous form responses, uploaded images themselves, logs and backups. Whether the
first two should be handed over on request is for the community, and slice E's guide should say how to answer.

## Slice C as built

2027-01-01. No migration. Code: `src/lib/retention/` (`periods.ts`, `applicants.ts`, `sweep.ts`), one nightly job. Where it
differs from §6.1:

- **The interview is emptied, not deleted.** An interview is a call, whose title and two tasks carry the applicant's name
  and whose summary is about them. The name, times, agenda and summary go, and so do the comments, notes and links on those
  two tasks; that a member organised or attended a call
  stays. A summary shared by two applicants goes with the first of them.
- **Somebody turned away at sign-in stays turned away.** Deleting the row would undo an administrator's decision, and let
  them in where anyone with the sign-in service may join. Their address and name go; the provider's id stays.
- **Unfinished sign-in setups are not deleted.** They belong to admitted members and are on an administrator's list.
- **Invitations are added**, 6 months after they lapse: they hold names and addresses of people who never joined.
- **Applications from before arrivals existed** count from their decision, and a second application by the same address
  goes with the first. Without that, the next look at the applications would have made the person a new, open arrival.
- **Settings history and files are as they were.** Files keep their own job.
- **The sentence about conflict reports** says that they aren't deleted automatically and that somebody can ask (Q4 is
  still the product owner's).

**Known limits.** An application nobody ever decides is kept for as long as that lasts. Somebody
declined whom nobody told drops off the to-do list after 6 months like the rest. Responses to public forms other than the application
have no period.

## Slice D as built

2027-01-01. Migration `0165_member_left_at`. Code: `src/lib/members/` (`leave.ts`, `erase.ts`, `leaving.ts`, `current.ts`),
`/profile/leave`, `/settings/erase`, `/left`. Where it differs from §7:

- **Members can leave by themselves**, which §2 assumed and no screen offered. Erasing somebody is the same function with
  another check in front, and never keeps the name.
- **Having left is a date, not a name.** The old function told a former member by their placeholder name, so somebody who
  kept their name still counted as a member. Everything that lists, counts, picks or notifies members now asks
  `membersOf()`; what only puts a name to an old record still finds everybody.
- **Much more goes than the old function deleted**: the admission with all that was written about it, signed forms, sessions
  and links, invitations, emails, consent, devices, calendar entries, and copies of the name in the settings history, calls
  and tasks. `REFERENCES` in `leave.ts` decides about every column that points at a member, and a test compares it with the
  database. Another test fills in a member's life and then searches every text column for their name and address.
- **What lies ahead ends, what is over stays**: shifts, events that haven't begun, nominations, open requests, invite links.
  An event that has begun keeps them, because meals and shared costs were counted with them in it.
- **Erasing shows what it found first**, each with a tick. An address can be typed wrong, and a member can have put somebody
  else's among their contact details. Holders of the Admins task only, as for a copy of somebody's data.
- **The address never goes in the web address**, where it would end up in server logs.
- **After leaving comes `/left`, not `/login`**: where single sign-on is the way in, `/login` signs them straight back in.
- **The conflict team can delete a resolved report**, which the notice says people can ask for. Nothing records it, because
  that a report existed is itself private.

**Known limits.** Text that names somebody isn't searched. Money keeps the placeholder, so what a former member is owed
should be settled first; the screen says so. Somebody added to a shared budget by hand stays in the split until its holder
takes them out. If anybody with the sign-in service may join, somebody who left can sign in again, as a new member. An
administrator can erase a member who didn't ask: the history shows that somebody was erased and by whom.

**Reviewed independently before it was committed**, by an agent that hadn't written it. What it found, all fixed with a test:

- Somebody who left still counted as holding what their *finished* tasks granted: in quorums, among the Admins. Being a
  member is now part of the one authority rule (`holdsGrants`).
- Somebody who had sent the application form while signed in couldn't leave, and their sign-in was already revoked by then.
  It is now revoked last. A friend's application they typed in stays.
- A recruiter leaving deleted pairings between two other people.
- Erasing by address ticked messages that only mention it. Those are now shown unticked, with a warning.
- Erasing changed the history of a member with the same name or a longer address, could stop halfway, and said nothing of
  what else was kept when a member was chosen by name.
- Pledges for events to come still counted, and nobody could settle a call whose organiser had left: now whoever
  coordinates the branch can.

A text label on the map ("Zeb's tent") stays, like other text that names somebody.

## Slice E as built

2027-01-01. [`running-orchard-responsibly.md`](../running-orchard-responsibly.md), linked from the README and from Settings →
Profile & Privacy. Where it differs from §8:

- **The record-keeping exemption is not relied on.** An amendment to Article 30(5) was going through in late 2026, and
  sources disagreed on whether it was in force. The guide says to ask, and to keep the record anyway.
- **Backups and a yearly look** are added. A restore undoes erasures, and the settings history doesn't say whose they were,
  so the guide asks for a short list kept outside Orchard.
- **It says what Orchard doesn't do well**: audiences that start ticked, support seeing sensitive answers, and no record of
  who read one. A risk assessment has to know.

**Every claim in it was checked against the code by an agent that hadn't written it.** It found steps that don't work (an
administrator can't correct a member's answer), advice that would have taken Orchard down (changing the database password in
`.env` alone), and a breach step that didn't stop anything (a new secret, while somebody else reads the mailbox).

**What the check showed is missing in Orchard**, written into the guide as it is: links stored readable in the database can't
be renewed, no screen changes a member's sign-in address, objections can't be deleted from a screen, and only the member
can change their own answers.
