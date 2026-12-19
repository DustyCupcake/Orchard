# Inviting existing members: a personal link that creates the account when it is clicked

**Status: implemented and shipped.** Slices A–D are built, tested and committed (2026-12-18/19): the table and
migration `0149`, the library (`src/lib/member-invites.ts`) and the mailer additions; the person's page at
`/member-invite/[token]`; the admin's screen at `/members/invite` with the shared `MessageFields`; and the retirement
of the roster import. 57 tests in `tests/member-invites.test.ts`; slices B and C were also checked by hand in a browser.
The sections below are the plan as written, and §11–§14 record where the build differed from it. Not verified
anywhere: a real Zitadel tenant, a real mail provider. Written
2026-12-18 after reading `src/lib/recruitment/invites.ts`,
`src/app/invite/[token]/`, `src/app/(app)/invites/`, `src/lib/settings/bulk-members.ts` and
`src/app/(app)/members/import/`, `src/lib/mailer.ts`, `src/lib/messages.ts` and
`src/app/(app)/messages/`, `src/lib/recruitment/admission.ts` (`admitArrival`),
`src/lib/sign-in/provision.ts` and `resolve.ts`, `src/lib/first-login.ts`,
`src/lib/getting-started.ts`, `src/lib/session.ts`, `src/lib/member.ts`, `src/lib/contact-methods.ts`
and `docs/spec.md`. Nothing in this plan has been run against a real Zitadel tenant; the provider
paths are tested against `tests/mock-zitadel.ts`. **This plan replaces the admin roster import**
(`/members/import`, CHANGELOG Phase 61) and leaves `docs/plans/admission-flow.md` untouched; §6a's
sign-in provisioning is *used*, not changed. The "as built" notes at the end say where the code differs
from this text.

**What the product owner asked for (2026-12-18):**

> "I'm thinking it would be nice to have the possibility to invite existing community members – some
> way for admins to send a personalized link to just go straight to account creation. Something that
> also lets those people be recorded as existing rather than new members. So we'd be able to make a
> template email that then gives each email a custom link inviting them to join the platform as an
> existing member."

> "I'm thinking it would be better to replace the existing import with this existing member invite
> feature. It would use the existing message authoring interface I think we're using already in
> several places. And it sends a unique invite link but then it isn't until the user clicks that link
> that the account is actually created and if OIDC is on then the Zitadel email is sent during that
> process so the account creation screen can warn to expect that email, can ask for name and whatever
> other info is needed to create the account, and it only creates the account for people that
> actually click the link rather than creating potentially unnecessary accounts."

**Working principle (proposed, to be agreed):**

> **An invitation is a promise; the account is made by the person who accepts it.** An admin vouches
> for people the community already knows, and each of them is mailed their own link. Nothing exists
> for them until they use it: no member row, no identity, no account at the sign-in provider. The
> moment they do, they become a member the way an existing member is one — not a newcomer to be
> welcomed — and the provider is asked for their account then, so nobody's inbox is written to for
> an account they never wanted.

---

## 1. What exists today, and where it falls short

| Today | Problem for this ask |
|---|---|
| **Member invites** (`/invites`, `community_invite`): any member makes a single-use link, one at a time, and copies it by hand. **No email is sent.** | Wrong actor (any member, not an admin), wrong shape (one at a time, not mailed), and the link is not tied to an address. |
| Redeeming one goes through a **lane** (direct / community check / application / interview) chosen by the inviter's marks, and ends in an `admission` arrival. | Existing members shouldn't wait on, or be announced by, a lane. And `admitArrival` stamps `member.joined_via_admission_id`, which the code reads as "new": accompaniment is assigned and the "help welcome new people" step is held back (`getting-started.ts`, `accompaniment.ts`). |
| **Roster import** (`/members/import`): an admin pastes `Name,email` lines; on confirm, members are created at once. No email goes out. | Creates accounts nobody has asked for. Never calls `provisionSignIn`, so under SSO an imported member's first provider sign-in isn't linked by address (`resolve.ts` step 2 refuses anyone not admitted through the funnel) and is **held for an admin**. Nobody is told they've been added. |
| **Sign-in provisioning** (`provisionSignIn`, admission-flow §6a): finds or creates the provider user, has Zitadel email them a setup invite, grants the role, and links the provider identity by `sub`. Only runs from `admitArrival`. | Exactly what is needed, but only reachable through the funnel. |
| **`/messages`**: a subject field and a textarea, copy-pasted into five forms; sends to existing members by id through `notify`; the log is visible to the whole community for announcements. | The look is reusable. The send path is not: it cannot address a non-member, has no merge fields, and its log would publish who has been invited. |
| `admission.origin = "import"` | Reserved for "the roster-import bypass" and written by nothing. Not needed here (D4). |

The pieces are all there. What's missing is **an invitation that is addressed to one person, mailed,
and creates the member only when used**, plus the single call that makes the provider account.

## 2. The decisions

**D1 — A separate table, not a kind of `community_invite`.** `community_invite` carries a lane, a
cycle, the inviter's marks, an awareness tick and a consent record, and a handful of readers
(`listMyCommunityInvites`, `listOutstandingReferralInvites`, `countCapacityHolds`, the pipeline) would
each need to learn to skip the new rows. A new table, `existing_member_invite`, shares no code with
them and can't disturb them. It copies the *shape* of `community_invite` (single-use, revocable,
expiring) and nothing else.

**D2 — The link is bound to one address, and the account is made on click.** The invitation stores the
address it was mailed to; the page shows it read-only and the member is created with exactly that
address. Possession of the link is therefore possession of that inbox, the same proof a magic link
gives. Nothing is created at send time.

**D3 — The token is stored hashed, and a resend issues a new one.** `community_invite` keeps its
token in plaintext on purpose, because its creator wants to see and re-copy it. This link is different
in kind: redeeming it **starts a session**, which makes it a login credential, and this repo hashes
those (`hashToken`, as for magic links and sessions) so that a database copy alone can't be used to
sign in. The cost is that a link can't be shown again later: **Resend** makes a fresh token, mails it,
and the old one stops working. An admin who needs to hand a link over in person isn't served by this,
and that is accepted (see §8).

**D4 — The member is created directly, as an existing member; no admission record.** Redemption
inserts the member and a `magic_link` identity itself, leaving `joined_via_admission_id` null. That
one null is the whole of "recorded as existing rather than new": accompaniment is skipped
(`ensureAccompaniment` is only ever called from `admitArrival`) and the getting-started
checklist treats them as an existing member from their first login. Going through `admitArrival`
instead would give provisioning for free and cost exactly that distinction, and it would need a stand-in
lane because `admission.lane_id` is not nullable. The invitation row is the record: who was invited, by
whom, when, and which member it became (`redeemed_by_member_id`).

**D5 — The provider account is requested at redemption, and only then.** After the member is committed,
redemption calls `provisionSignIn(memberId)`. It does nothing unless OIDC is configured and
`ssoCreateOnAdmit` is on, it never undoes the member, and a failure lands on the existing administrators'
to-do (`SignInAccounts`). Because it links the provider identity by `sub`, the member's first provider
sign-in resolves on step 1 of `resolve.ts` and is not held — which is the gap the roster import has.

**D6 — The page warns about the Zitadel email before it creates anything.** When the same condition
`provisionSignIn` checks is true, the form says that a second email is coming from the community's
sign-in service to set up how they sign in, and that someone who already has an account there will not
get one. If provisioning then fails, the person was told to expect an email that isn't coming; the admin
to-do is what puts that right, and the plan accepts it rather than making redemption wait on the
provider.

**D7 — Sign in at once, and the address counts as verified.** On success the action starts a session
(`createSession`) and sends them to `firstLoginDestinationFor`. The contact method is seeded
`verified: true` — unlike invite redemption, where the person types an address, here the mail was
received at it and the link clicked, which is the same receipt `/api/auth/verify` already records.

**D8 — The page asks for a name, and nothing else.** The name is the only thing account creation
needs. Contact visibility and languages are what the first-login walkthrough already asks on the way in
(`/getting-started/about`), so asking them here too would be two screens for one thing. The field is
prefilled with the admin's `Name <email>` if they gave one, and falls back through
`preferredMemberName` to the address's local part if left empty.

**D9 — The message is composed like a message, merged per person.** The body supports `{name}`,
`{sender}`, `{community}` and `{link}`; **`{link}` is required** and the form refuses to send without it.
`{name}` becomes "there" when no name was given. The default subject and text are prefilled and
editable on each send; saving a template in settings is later, if wanted. The subject/body fields become
one small shared component used by `/messages` and this screen, so the two look and behave alike; the
send paths stay separate (§1).

**D10 — Two steps: review, then send.** Sending N emails can't be taken back, and the import it replaces
already had a review step for the same reason. Review shows how each pasted address was read — new,
already a member, already in the application process, already invited (will be re-sent), unreadable —
and the message rendered for the first person; Send mails the new and re-sent ones. State travels in
hidden form fields and the lists are re-read and re-checked at send time, so there is no URL state and no
staging table (the import's base64url-in-the-URL approach doesn't survive a message body and a few
hundred addresses).

**D11 — One open invitation per address.** Inviting an address that already has a pending invitation
re-sends it (new token, expiry renewed) instead of making a second link. An address that belongs to a
member (any of the three ways `findExistingMemberByLoginEmail` looks (a magic-link identity, a provider identity, or somebody's primary contact address)) or is in the funnel
(`admission` row, as `assertEmailFreeToArrive` checks) is not invited, and is reported as such.

**D12 — Expiry defaults to 30 days, and is chosen at send.** Choices are 7, 30 and 90 days. Existing
members aren't racing a capacity cap, so there is no reason to be short, but an invitation that never
expires is a standing login credential for an address that may change hands. Resend renews it.

**D13 — Admins only, gated like the import was.** `requireAdmins` on every action (including its
fallback to any member before the Admins task has ever been claimed), `assertNotViewingAs`, and the menu
entry shown only when the viewer could use it.

**D14 — Settings history records a count, never a name.** One entry per send ("invited 12 existing
members"), written through `recordSettingChanges`. The history is member-readable, and an invited person
is not yet a member, so neither their name nor their address belongs in it. Redemption is not logged:
from that moment they are on the roster like anyone.

## 3. The data model

One migration (**next free number at build time; `0149` as of writing**) adding:

- A value `existing_member_invite` on `settings_change_entity` (D14).
- The table `existing_member_invite`:

| Column | Type | Notes |
|---|---|---|
| `id` | uuid pk | |
| `community_id` | uuid → community | |
| `created_by` | uuid → member | the admin who first sent it |
| `email` | text, lower-cased | the address the link is bound to |
| `name` | text, nullable | what the admin called them; prefills the page |
| `token_hash` | text, unique | `hashToken(raw)`; the raw value exists only in the email (D3) |
| `expires_at` | timestamptz | D12 |
| `last_sent_at` | timestamptz, nullable | null until a send succeeds |
| `send_attempts` | integer, default 0 | |
| `last_send_error` | text, nullable | why the last send failed, for the admin's list |
| `revoked_at` | timestamptz, nullable | |
| `redeemed_at` | timestamptz, nullable | set by the atomic claim |
| `redeemed_by_member_id` | uuid → member, nullable | |
| `created_at` | timestamptz | |

A **partial unique index** on `(community_id, email)` where `redeemed_at is null and revoked_at is null`
enforces D11 in the database, so two admins sending at once can't both create a pending row. Status is
computed, never stored: `redeemed` > `revoked` > `expired` > `pending`, the same order
`communityInviteStatus` uses.

Nothing on `member` changes.

## 4. The library — `src/lib/member-invites.ts`

- **`parseInviteRecipients(raw)`** → `{ recipients: {email, name?}[], malformed: string[], repeated: string[] }`.
  Read line by line; within a line, split on commas and semicolons. A piece containing `@` is an address
  (`Name <email>` gives the name). A piece without one, on a line with exactly one address, is that
  address's name — so the old `Name,email` import lines still read correctly — and anywhere else is
  malformed. Addresses are lower-cased and de-duplicated, with repeats reported rather than silently
  dropped.
- **`reviewMemberInvites(actor, raw)`** → each recipient classified as `new`, `resend`, `member`,
  `in_process` or `malformed` (D10, D11). Pure reads.
- **`sendMemberInvites(actor, { raw, subject, body, expiresInDays })`** — `requireAdmins`; refuses a
  body without `{link}`; **re-classifies** (the review's answer is never trusted); for each `new` or
  `resend` row, writes the invitation first (token hash, expiry), then renders the message and mails it,
  then records `last_sent_at` or `last_send_error`. Writing before sending means a slow or failed send
  loses nothing, and the list shows exactly which invitations went out. Returns one outcome per address,
  and writes the single history entry (D14).
- **`resendMemberInvite(actor, id)`**, **`revokeMemberInvite(actor, id)`**, **`listMemberInvites(actor)`**.
  Resend and revoke refuse a redeemed invitation.
- **`getMemberInviteByToken(raw)`** — public; looks up by `hashToken`.
- **`redeemMemberInvite(rawToken, { name })`** — public, no actor. In order:
  1. Look up and check status; a redeemed, revoked or expired link says so in a sentence.
  2. **Claim atomically** (`update … set redeemed_at where id = ? and redeemed_at is null and revoked_at
     is null and expires_at > now() returning *`), the same technique `redeemCommunityInvite` uses, so two
     clicks can't make two members.
  3. In one transaction: re-check `findExistingMemberByLoginEmail` (if the address has become a member by
     another route, **undo the claim** and say "this email already belongs to a member — log in instead"),
     insert the `member` (`communityId`, `name`; no `joinedViaAdmissionId`, no `referredByMemberId`), the
     `magic_link` identity, and `seedPrimaryContactMethod(…, { verified: true })`, and set
     `redeemed_by_member_id`.
  4. After commit and best-effort: `provisionSignIn(memberId)`. Its failure is logged and never throws.
  5. Return `{ memberId, redirectTo: await firstLoginDestinationFor(memberId) }`.

  Like `redeemCommunityInvite` it does not call `createSession` (that needs `next/headers`); the server
  action does.

In `src/lib/mailer.ts`: `sendMemberInviteEmail(email, { subject, text })` through the existing
`sendPlainTextEmail`, and `sendPlainTextEmail` changes to **report whether it delivered or only logged**
(callers that ignore the result are unaffected). Today an installation with neither Brevo nor SMTP
configured logs to the console and looks like success, which for a screen whose whole job is sending mail
is a lie; the admin screen shows a banner in that state and records "not sent — mail isn't set up".

## 5. The screens

**The person's page — `/member-invite/[token]`** (outside `(app)`, public like `/invite/[token]`; the
path name is open). It shows the community name, the address read-only, a name field, and — when
`isOidcConfigured` and `ssoCreateOnAdmit` (D6) — a plain paragraph about the second email. One button.
Invalid, expired, revoked and already-used links each get a sentence, and the used one links to `/login`.
The action calls `redeemMemberInvite`, then `createSession`, then redirects.

**The admin's page — `/members/invite`**, reached from the same "More actions" menu entry on `/members`
that now says "Invite existing members" in place of "Import members":

1. **Who** — a textarea for addresses (commas, semicolons or newlines; `Name <email>` allowed) and an
   optional `.txt`/`.csv` upload, as the import had.
2. **What to say** — the shared subject and body component, prefilled with the default text, with the
   four merge fields listed beside it, and an expiry choice.
3. **Review** (D10), then **Send**, then a per-address result: sent, not sent (and why), already a member,
   in the application process, unreadable.
4. **Invitations** — every invitation with its status, who was invited and when it was last sent, and
   **Resend** and **Revoke**; waiting ones first, joined ones after, with a count of each at the top.

`src/components/` gains the shared compose component; `/messages` is switched to it in the same slice so
the extraction is exercised by something that already has tests.

**Before writing any of this:** `AGENTS.md` says this Next version differs from what training data
describes. The review/send form wants `useActionState` or an equivalent, so read the relevant guides under
`node_modules/next/dist/docs/` first and follow them.

## 6. Retiring the roster import

Removed: `src/app/(app)/members/import/` (page, actions, `state.ts`), `src/lib/settings/bulk-members.ts`
and its re-export in `src/lib/settings/index.ts`, `tests/bulk-members.test.ts`, and the import cases in
`tests/settings-change.test.ts`. The `Import members` menu entry becomes the new one.

**Kept:** the `bulk_member_import` value on `settings_change_entity`, and its "Member import" label in
`HistoryTab.tsx` — the enum can't lose a value that existing rows use, and the history should keep
reading. `admission.origin = "import"` is left alone; only its schema comment is stale and gets a note.

**Wording that mentions the import** is updated in the same commit: `README.md` (the Community settings
paragraph), `docs/spec.md` (the "five ways a Member comes into existence" passage and the contact-method
passage, plus a new "Inviting existing members" subsection under Recruitment), and the code comments in
`src/app/api/auth/verify/route.ts`, `src/lib/first-login.ts`, `src/db/schema/member.ts` and
`src/app/(app)/settings/page.tsx`. A search of the in-app documentation under `src/lib/docs` found no
mention of the import.

**What is lost, deliberately.** An admin can no longer create members in bulk ahead of time. Someone who
hasn't clicked isn't a member, so they can't be given a task, placed in a branch or counted on an event
roster until they have. That is the other face of "only create accounts for people who click".

## 7. Slices

Each slice is built, tested against the real Postgres, verified in the Docker Compose stack, and committed
on its own, with the plan's status line updated in the same commit.

**A — Data and library.** Migration, the table and index, `member-invites.ts` (parse, review, send, resend,
revoke, list, lookup, redeem), the mailer additions. No UI. Tests below.

**B — The person's page.** `/member-invite/[token]`, its action, the SSO paragraph, every refusal message.
Verified by hand with and without a mock provider (`tests/mock-zitadel.ts` already stands in for the
parts of Zitadel that `provisionSignIn` calls).

**C — The admin's screen.** Shared compose component (and `/messages` moved onto it), `/members/invite`,
review/send, results, the invitations list, the not-configured banner, the history entry (with its label and ordering in `HistoryTab.tsx`), the menu entry.

**D — Retire the import and close out.** Section 6, `CHANGELOG.md`, and archiving this plan with a status
line saying what shipped, in the same commit as the last piece.

## 8. Tests

Against a real Postgres, as every phase here has been.

- **Parsing** — newlines, commas and semicolons together; `Name <email>`; the old `Name,email` line;
  quotes and stray whitespace; case; repeats reported; a name with no address is malformed.
- **Classification** — new, already a member by each of the three routes, in the funnel (open, declined,
  withdrawn), pending (re-send), unreadable.
- **Sending** — one invitation and one email per address with that address's own link; refused without
  `{link}`; a failed send leaves the invitation recorded with its error and does not stop the others;
  re-sending issues a new token and the old one stops working; admin-only (preview and send), refused
  while viewing as someone; no addresses or names in the history entry; mail-not-configured is reported
  rather than reported as sent.
- **Redeeming** — the member has `joined_via_admission_id` null and no accompaniment; a `magic_link`
  identity; a verified primary contact method; two simultaneous redemptions make one member; expired,
  revoked and used links refuse; an address that became a member in between undoes the claim and says so;
  the new member's getting-started list includes the existing-member step.
- **Provider** — with the mock provider and `ssoCreateOnAdmit`: the user is created and invited, the role
  granted and the `oidc` identity linked, and the first provider sign-in resolves to the same member
  rather than being held; with a provider failure the member still exists and the to-do row is written;
  with SSO off, no provider call is made.

## 9. Open questions

None block the build; each has the default above and is cheap to change.

1. **The URL.** `/member-invite/[token]` is a placeholder.
2. **Reply-To.** Invitations go from the community's no-reply address and name the sending admin in the
   default text. Setting Reply-To to the admin would let people answer, and would also show every
   recipient that admin's address.
3. **A way to hand a link over without email (D3).** Hashing means a link can't be shown again. If admins
   turn out to need it, the alternatives are storing the token encrypted, or showing a freshly issued link
   to the admin once on a Resend.
4. **Reminders.** Nothing chases an invitation nobody has clicked. A "resend to everyone still waiting"
   button is a small addition if it's wanted.
5. **A saved template (D9).** Per-send editing first; a template kept in settings if people find
   themselves retyping.

## 10. Not doing

- Creating any member, identity or provider account before the link is used.
- Any change to member invites, lanes, the funnel or `admitArrival`.
- Writing `admission` rows for these members, or setting `joined_via_admission_id`.
- Bulk creation of members without a click, in any form.
- Sending to people who are already members.

## 11. As built: slice A (2026-12-18)

Where the code differs from, or adds to, the text above:

- **A cap of 500 addresses per send** (`MAX_MEMBER_INVITES_PER_SEND`), applied by the review and so by
  the send. The plan said sends should be bounded but not by how much.
- **The default message** (`DEFAULT_MEMBER_INVITE_SUBJECT`, `DEFAULT_MEMBER_INVITE_BODY`) lives in the
  library, next to the merge function, so the admin screen and a resend read the same text.
- **`resendMemberInvite` takes an optional message and expiry** and falls back to the defaults, so a
  "Resend" button needs no form. It refuses an invitation that is used or revoked, and one whose address
  has become a member by another route in the meantime.
- **`in_process` covers a *closed* request as well as an open one** (declined or withdrawn), with a
  different note for each. `assertEmailFreeToArrive` treats both as "not free", so this matches it.
- **A renewed invitation keeps its first sender and name.** A second administrator sending to an address
  with an open invitation renews it; `created_by` stays the first administrator, and a name given earlier
  survives a later send that gave none.
- **The history entry is two fields, not a sentence:** `invitationsSent` and `notDelivered`
  (the latter only when something wasn't delivered), with a null `entityId` and the label "Existing
  member invitations". `HistoryTab.tsx` has the entity's label and its place in the order, but **slice C
  still has to check how `describeChange` words a field it doesn't know**, so the row reads as "12
  invitations sent" and not as a raw column name.
- **`sendPlainTextEmail` now returns `"sent" | "logged"`**, and `isMailConfigured()` is exported. Every
  existing wrapper discards the result, so no other email changed.
- **`redeemMemberInvite` also returns `signInInvited`**, which the page can use if it wants to say more
  after the fact. It is not needed by D6, which warns beforehand.
- **A member created this way blocks their own removal**, like any other record that points at a member:
  `redeemed_by_member_id` and `created_by` are foreign keys with no cascade, and the removal check
  (`src/lib/sign-in/remove-member.ts`) reads those from the catalog. That is the same as `community_invite`
  and is deliberate.
- **Tests (`tests/member-invites.test.ts`, 48):** parsing, rendering, status, review, sending, resending,
  revoking, listing, redeeming (including the existing-member checks, a simultaneous double click, and an
  address that became a member in between) and the provider (SSO on and off, a provider outage, an
  account that already exists there, and the first sign-in resolving to the same member), plus the
  mailer's "logged" versus "sent".

## 12. As built: slice B (2026-12-18)

- **The route stayed `/member-invite/[token]`** (open question 1 is still open). It lives outside `(app)`,
  public like `/invite/[token]`, and sets `noindex, nofollow`, since the link is a credential.
- **The page holds no rules.** `getMemberInvitePageView(token)` in the library decides between three
  views: *invalid* (an unknown link names nothing), *refused* (used, revoked or expired, with a Log in
  button where that helps, and never the address) and *ready* (community, address, prefilled name, and
  whether to warn about the provider). A link whose address has become a member since the invitation
  went out is refused up front with "log in instead", rather than after the person has typed their name.
- **`createsAccountsOnAdmit(community)`** is new in `src/lib/sign-in/provision.ts` and is now the one place
  that says whether the provider makes accounts: `provisionSignIn` acts on it and the page's warning
  reads it, so the page cannot promise an email the provisioning won't send (D6). Tested at the three
  states that matter: configured and asked for, configured but not asked for, asked for but not configured.
- **The form:** address shown read-only and not submitted (the server reads it from the invitation), a
  required name field prefilled from the administrator's, the second-email notice when it applies, one
  button. The name is required in the form and falls back in the library, as D8 says.
- **The action** (`redeemMemberInviteAction`) reads only the token and the name from the form, redeems,
  starts the session and redirects to the first-login destination. An error goes back to the page as
  `?error=`, which the page shows as a banner if the link is still usable and replaces with the refusal
  if it isn't.
- **Checked by hand** on a scratch database (never the test one) and a stand-in provider, with the dev
  server on its own port: the ready page with and without the notice; all five refusals; a submission
  made a member with `joined_via_admission_id` null, a verified contact method, a spent invitation and a
  live session, and landed in the getting-started walkthrough; **before the click the provider had been
  asked for nothing, and after it a user had been created and invited, the role granted and the provider
  identity linked, with the sign-in setup row `done`**; and a submission for an address that became a
  member after the page loaded came back as the refusal.
- **Not checked:** a real Zitadel tenant, real outbound mail, and a narrow (phone) viewport. The page uses
  the same classes as `/invite/[token]` and has one column, but it was only looked at wide.
- **`next dev` rewrote `AGENTS.md`** with an "upgrade reminders" block while the page was being checked.
  That is the tool's own doing and unrelated to this work, so it was reverted rather than committed.

## 13. As built: slice C (2026-12-19)

- **`/members/invite`** is one page: the flow (who, what to say, review, send, result) above and the list of
  invitations below. Admin-only with a redirect back to `/members`, like the import's page; every action
  re-checks via `requireAdmins` and `assertNotViewingAs`. The menu entry on `/members` now reads "Invite
  existing members" and goes there. The import page still exists, but nothing links to it; slice D deletes it.
- **The flow** (`InviteFlow.tsx`, a client component) holds the draft in React state, not in the URL (D10).
  The compose form stays mounted while the review shows, so "Back to edit" gives back exactly what was typed,
  including the chosen file. The review form is submitted by hand (`onSubmit` + `startTransition`) rather than
  as a form action, because React resets an uncontrolled form once its action returns, which would have wiped
  the draft on every error. The send form is an ordinary action form with the review's values as hidden fields,
  and `sendMemberInvites` re-reads the list itself, so a stale review is never trusted.
- **`previewMemberInvites`** (new, in the library) is the review step: the same message checks as a send (so a
  body without `{link}` is refused here, not after the list has been read), each address's status, the count a
  send would mail, and the message rendered for the first person who would really get one. The link in the
  preview is a visibly fake `…/member-invite/their-own-link`, since nothing has been made yet.
- **A pasted list and an uploaded file are read as one list** (the import took the file and ignored the paste).
  The file is read on the server in the review action and travels on as text.
- **Shared fields** are `src/components/MessageFields.tsx`: `MessageFields` (subject and body as labelled
  `Field`s, with an optional list of merge fields under the body) and `MessagePreview`. `/messages` now uses
  `MessageFields` for all five of its forms. That gives them labels (they had placeholders only); each form has
  its own id prefix. Their send path, log and permissions are untouched.
- **The list** shows waiting ones first, then expired, joined, revoked (newest first within each), with counts in
  the section's description. A row shows who it is, status, last sent and when the link stops working, who sent
  it, and the last send error; a joined row links to the member. Waiting and expired rows have **Resend** (just
  "Send" until it has gone once) and **Revoke** behind a confirm dialog. `listMemberInvites` now returns the
  sender's and the joined member's names. Resend uses the standard message and 30 days;
  the page says so, and says to invite the address again to word it differently.
- **Mail not configured** shows a warning banner; the form still works and the results say "Mail isn't set up",
  with Resend picking them up once mail works.
- **History:** the entry is now a tally with no entity label, so the screen reads "Alice sent member
  invitations · Member invitations — 2 invitations sent" and "… 4 invitations could not be delivered"
  (`describeChange` handles the `sent` action's counts, singular and plural). Also fixed a pre-existing missing
  `key` on the history filter chips, which was logging a React warning.
- **A stale banner:** a Resend or Revoke leaves `?notice=` in the address; once the flow has an outcome of its
  own the flow drops it with `router.replace`, so an old banner doesn't contradict the new result.
- **Checked by hand** on a scratch database with the dev server on its own port: the menu entry; the form with
  and without the mail warning; review with new / already-invited / member / unreadable addresses; Back
  keeping the draft; the missing-`{link}` error keeping the draft; sending through a local SMTP sink (the
  message arrived with the right From, To and subject); the per-address result; Resend and Revoke with their
  notices; the history wording; and `/messages` rendering and sending an announcement through the shared fields.
- **Not checked:** a phone-width layout, a very long list (500) in the review step, and a real mail provider.
  The page was also only seen in the dark theme.

## 14. As built: slice D (2026-12-19)

- **Removed** as §6 says: `src/app/(app)/members/import/`, `src/lib/settings/bulk-members.ts` and its re-export in
  `src/lib/settings/index.ts`, `tests/bulk-members.test.ts`, and the import test in `tests/settings-change.test.ts`.
  The two tests there that use `bulk_member_import` only as a convenient history entity to exercise the
  withheld-values mechanism were kept, since that mechanism (`withheld` on `recordSettingChanges`) is still there.
- **Kept**, as §6 says: the `bulk_member_import` value and its "Member import" label, and `admission.origin = "import"`
  (a comment in `src/db/schema/admission.ts` now says nothing writes it).
- **Wording updated:** `README.md`, `docs/spec.md` (the first-login and verified-contact passages, and a new
  "Inviting existing members" entry under Recruitment), a note in `docs/plans/admission-flow.md`, and the comments in
  `src/app/api/auth/verify/route.ts`, `src/lib/first-login.ts`, `src/db/schema/member.ts`,
  `src/db/schema/admission.ts` and `src/app/(app)/settings/page.tsx`. Historical CHANGELOG entries and the live plans
  that mention the import in passing (`ui-consistency-plan.md`, `getting-started-plan.md`) were left as written.
- **Archived** in this commit, with the CHANGELOG entry, per `docs/plans/README.md`.
