# How the community speaks: one way to write, one look, one set of words

**State:** Built

For every message Orchard sends on a community's behalf, and every screen where somebody writes one.

**Status:** every open question answered (Q19, for §3.12, on 2026-12-20). **F1 and F2 built 2026-12-19** on `feat/voice-f1` (F2 is migration 0150); PS-B built; **F3 built 2026-12-19** on main (migration 0153). See the "as built" sections at the end. PS-C built on main (migration 0154); **O1 built 2026-12-20** on main; **O2 built 2026-12-20** on main (migration 0155, which brings the `email_wording` permission). PS-D built 2026-12-20 on main (migration 0156). **E1 built 2026-12-23** on main, in two commits: every email a kind in the registry, then made consistent inside one frame. **C1 built** on main in two commits: the composer for messages and invitations (2026-12-24, migration 0157), then the decline message (2026-12-28, migration 0158). **E2 built 2026-12-28** on main (no migration): every email has an HTML part in the community's look; checking it in real mail programs is still to do. **E3 built 2026-12-28** on main (migration 0159): a community rewrites its emails under Settings → Voice → Emails. **E4 built 2026-12-28** on main (migration 0160): emails that fail are tried again, and the right person hears when one never goes. **I1 built 2026-12-28** on main: the page for before an interview is picked from the site's extra pages. Every step of §7 is built; what is left is its *Later, only if wanted* list. Started 2026-10-15 as an email plan, while building step 6 of
[`accompaniment-plan.md`](accompaniment-plan.md); widened on 2026-10-25 to public pages; **revised 2026-12-19**
after re-reading the code (§0), and the same day **aligned with the public-site plan** so the two share one way of
authoring: one syntax, one editor, one draft-and-publish model, one theme (§3.9, §3.10, §6). The accompaniment plan's steps 6 to 8 were folded in here; of those, the public
pages and the front page now belong to [`public-site-plan.md`](public-site-plan.md) (§6), and the information link
stays here. The one defect found that was ours alone in October, the accompanier email ignoring a member's "email
me" setting, was fixed straight away and is not part of this plan.

**Superseded parts, named so nobody builds them from here:**

- **§5 of the October text (public pages from the Library, `/p/<slug>`, the front page, the `public_pages` grant)** is
  replaced by [`public-site-plan.md`](public-site-plan.md) (S1–S9, 2026-12-12): a fixed template edited under
  Settings, extra pages under a prefix, and a `public_site` permission carried by a task. What this plan still owns
  there is listed in §6.
- **§4.3 of the October text (which emails respect the "email me" setting)** is replaced by the notification
  catalogue built in [`push-notifications-plan.md`](push-notifications-plan.md) (D4–D7): every member notification
  is a category with its own push and email switches, a master email switch, and `emailRequired` / `noEmail` flags.
  Its Q3 is answered by that catalogue (§4.3).

Marked **(decided)** where the product owner said it in conversation, with the date when it matters;
**(proposed)** is my reading and needs a yes or a correction. §11 collects what is left.

> A community should be able to speak to its own people in its own words, and look like itself when it does.
> Whatever a message *must* carry, the platform makes sure it carries.

> "Unify all the interfaces and make sure it is clear that the messages are coming from the community each time."
> (product owner, 2026-12-19)

(The first half of the first quote is the product owner's: letting the community write the whole email, with
placeholders for values and buttons, "seems more consistent for this tool"; a community should be able to "define a
format for HTML mails for consistent style". The second half is the constraint that makes the first half safe, and
is mine. The second quote is what prompted the December revision: the existing-member invitation had just added
another place to write an email, with its own placeholders, and every new one of those makes the messages less
alike.)

---

## 0. What changed since October (re-checked 2026-12-19)

- **Twelve emails became eighteen send functions** in `src/lib/mailer.ts`: the nomination reminder, the task
  confirmation, the objection notices, the event-opened notice, the existing-member invitation and the feedback
  report are new. Each is still an array of strings written by hand.
- **Notifications have a dispatcher.** `notify()` in `src/lib/notifications/dispatch.ts` decides, per member and per
  category, whether a push and an email go; the email's *wording* still lives in `mailer.ts`, and a push's title and
  body are written by each caller. Every catalogue category that emails is now sent through it.
- **There are two screens where a person writes an email**, sharing one component (`src/components/MessageFields.tsx`):
  `/messages` (five forms) and `/members/invite`. They use different things: the invite has merge fields written
  `{name}`, `{sender}`, `{community}`, `{link}`; `/messages` has none. Neither has formatting or links beyond a bare URL.
- **The public site has its own plan** with its own text subset (public-site S7), which is the §3.1 syntax under
  another name. Two parsers would be a mistake; §3.1 now says there is one.
- **Permissions are carried by tasks** (permissions overhaul, merged 2026-12-14). "Grant" in the October text means a
  permission key in `PERMISSION_MODULE_KEYS` that a task carries.
- **Groups are planned as the audience primitive** ([`groups-and-credentials-plan.md`](groups-and-credentials-plan.md)):
  the `branch` message scope becomes a group scope. The composer in §5 is written so the audience picker can change
  under it.
- **Dates in emails follow the recipient's locale** ([`date-locale-plan.md`](date-locale-plan.md)); applicants get the
  default until they are members. The registry's date variables (§3.3) format through that, not through their own code.
- **Still true from October:** plain text only; a failed send is a `console.error`; `SMTP_FROM` defaults to
  `Orchard <no-reply@example.com>`; the login link says "Orchard" and never names the community; no test looks at
  wording; the root `/` still writes a `health_check` row on every visit (the public-site plan removes it).

## 1. What there is now

### 1.1 What the platform writes

All in `src/lib/mailer.ts`. "Category" is the notification catalogue key (`src/lib/notifications/catalogue.ts`) the
send goes through; a dash means it is sent directly, whatever the member's switches say.

| Email | To | Category | Carries |
|---|---|---|---|
| Login link | anyone | — | a login credential, 15 minutes, once |
| Confirm this address | a member | — | a credential, a day, once |
| Task nomination | a member | `task_nomination` (email required) | three single-use answer links |
| Nomination reminder | a member | `nomination_reminder` | a dashboard link |
| Still doing this task? | a holder | `task_confirmation` | a task link |
| Objection notices (four messages) | holders, handlers | `objection_to_you`, `objection_round_opened`, `objection_to_handle` | a link; **the push title and body reused as the email** |
| Critical task hard-flagged | a backstop | `backstop_hard_flag` | a task link |
| Asked to vouch for someone | a member | `support_request` (email required) | a support link |
| Someone will accompany you | a new member | `accompanier_named` | a dashboard link |
| An event is open | members | `new_event` | the walkthrough link, and its own "turn these off" line |
| We have your application | a person not yet a member | — | their private page link, which lasts |
| You're in | the same, now a member | — | login route, page link |
| Choose times for your conversation | not yet a member | — | their private page link |
| Your conversation is booked | the same | — | the time, the page link |
| We'd like to know a little more | the same | — | the page link |
| Feedback report | the operator (`FEEDBACK_EMAIL`) | — | a member's report, their address as reply-to |

The feedback report goes to whoever runs the deployment, not to the community's people, and is **out of scope**
(§11, not in this plan).

### 1.2 What a person writes

| Where | Who writes | To | Placeholders | Sent as |
|---|---|---|---|---|
| `/messages`: branch, task holders, arrival window, event roster | coordinators, holders, event initiators | members | none | "From {sender name}:" then the body, from `SMTP_FROM` |
| `/messages`: community announcement | holders of `announcements` | every member | none | the same |
| `/members/invite` | administrators | people the community already knows | `{name}`, `{sender}`, `{community}`, `{link}` | the merged text as written, from `SMTP_FROM` |
| Settings → Recruitment: the rejection template | recruitment holders | nobody: it is **shown** to whoever records a decline, to copy | none | **nothing is sent.** A declined applicant hears from someone's own mailbox, or not at all *(C1, 2026-12-28: now the decline message's starting text, sent by the community)* |
| Push titles and bodies | each caller, in code | members | — | the app's notification, named after the community by the manifest; the lock-screen fallback reads "Open **Orchard** to see what." |

### 1.3 What is inconsistent

- **Who it is from.** Every email's sender is `SMTP_FROM`, "Orchard" unless an operator set it. The login link's
  subject is "Your Orchard login link"; the address confirmation says "the address Orchard emails them at"; the
  admission emails name the community in their text and are sent by "Orchard". An announcement says "From Dana:" in
  its body and arrives from "Orchard". Nothing tells a recipient, consistently, *this is your community writing*.
- **Greetings and sign-offs.** Admission emails and the accompanier email open "Hello {name},"; the nomination,
  reminder, confirmation, backstop, verification, login, event and objection emails don't greet; none signs off. An
  invitee with no name is greeted "Hello there,"; an applicant with no name, "Hello dana," from their address.
- **Words.** The emails say "conversation", the settings and hub say "interview".
- **Why you got it, and how to stop.** Only the event-opened email says how to turn it off. None says why the
  recipient got it.
- **Placeholders.** One screen has four single-brace fields; the other has none; the October plan proposed
  double braces for everything.
- **Declines.** The only moment in the funnel with no email at all, and the only one whose wording the community
  already writes.

### 1.4 The look

The community has a logo, two accent colours, a name and an app icon (`logoUrl`, `accentPrimary`, `accentSecondary`,
the icon upload), set by admins under General. They drive the web theme through CSS variables and the installed app's
manifest. Nothing in an email uses them.

## 2. Principles

1. **The community writes to its own people**, in its own words, from its own name, looking like itself. (decided)
2. **Every message is visibly from the community.** The sender name is the community's; a message a member wrote says
   who wrote it *for* the community, never that it came from them privately; no message calls itself "Orchard".
   (decided 2026-12-19; how it reads: §5.4)
3. **One way to write, wherever it is written.** The same syntax, editor, placeholders and preview on every screen
   where a person writes to others, writes the community's emails, or writes the public site. What the community keeps
   (the site, its emails) is drafted, published and versioned the same way. (decided 2026-12-19)
4. **The platform guarantees what a message must carry.** A message that is the only way somebody reaches their
   private page contains the link, whatever a community writes. (proposed)
5. **A default always exists, and the code owns it.** A community changes a message by overriding the default, never
   by writing it from nothing, so a new kind of email works on the day it ships. (proposed)
6. **Defaults are data, not strings in code.** The same structure holds our wording and a community's, so letting a
   community rewrite an email is an editor on top of what exists, not a second system. (proposed)
7. **Content and look are separate.** What a message says is blocks; how it looks is a theme the community sets once.
   (decided)
8. **Nothing private on a public surface, ever**, and nothing the community can write can make it so. (proposed)
9. **A delivery record is a queue, not a mailbox**: it never holds what a message said, because what some of them say
   are credentials. (proposed)
10. **No tracking.** No open or click tracking, no pixel. (proposed)

---

## 3. The foundation

Written once and used by emails, the composer and the public site, because everything after this section is hard to
change cheaply if it is got wrong.

### 3.1 One way of writing (decided 2026-10-25: one syntax, and a parser we own)

A small authoring syntax, parsed into **blocks**. The constructs, and nothing else:

| You type | You get |
|---|---|
| a paragraph, separated by a blank line | a paragraph |
| `## Heading`, `### Subheading` | a heading (the message's subject or the page's title is the only top-level heading) |
| `**bold**`, `_italic_` | emphasis |
| `[label](https://…)`, `[label](/path)`, `[label](mailto:…)`, `[label]({link})` | a link |
| a link on a line of its own whose label starts `button:`, as `[button: See your page]({page_link})` | a button |
| lines starting `- `, or `1. ` | a bulleted or numbered list |
| a line starting `> ` | a quiet note ("if you didn't ask for this, ignore it") |
| `{name}` | a placeholder |
| `{term.interview}` | one of the community's own words (§3.5) |
| `{#section name} … {/section}` | an **optional section**, which a kind of email may switch on (§4.1) |
| `\{` | a literal brace |

**Single braces (decided 2026-12-19).** The October text used `{{name}}`. The existing-member invitation shipped
`{name}` since, administrators have used it, and it is easier to type. Its stored state is nothing: invitation rows
keep no text, so the change costs no migration. A brace that doesn't start a known placeholder is refused when saved,
with the list of what is known, rather than sent as written, which is what the invite does today; `\{` is how to mean
a brace.

Anything else is just text. There is no raw HTML, no scripts, no layout, and no way to write a link whose target the
platform hasn't allowed. A link's scheme must be `https`, `http`, `mailto`, a site-relative path, or a placeholder whose
type is a link; `javascript:` and its relatives are refused when saved, not neutralised when shown.

**A parser we own, not a library.** There are a dozen constructs and the thing that matters most is a guarantee:
nothing a person types, and no value a placeholder is given, can become markup. A small parser with that guarantee as
its whole job, tested with property tests (the output never contains input as markup), is safer than a general library
restricted to a subset.

**It is the public site's parser too.** Public-site S7 describes the same subset (paragraphs, emphasis, links, lists,
second-level headings, the same link schemes) and an in-house renderer. They are one module, `src/lib/content/`
(proposed name), built in F1 before public-site slice B, which uses it.

**Each field says what it allows: a field profile.** One parser, but not every construct everywhere. A field declares
the constructs it accepts and the placeholder scope it offers, and the parser refuses the rest when saved, naming what
isn't allowed there. The editor's cheat-sheet (§3.9) is generated from the profile, so it never lists something the
field refuses. The profiles at the start:

| Profile | Used by | Headings | Buttons | Quiet note | Sections | Placeholders |
|---|---|---|---|---|---|---|
| `site_section` | the public site's home sections | no | yes | no | no | public |
| `site_page` | the public site's extra pages | `##`, `###` | yes | no | no | public |
| `email` | a kind of email the platform sends | `##` | yes | yes | the kind's own | the kind's |
| `message` | a composed message's body | no | yes | yes | no | the audience's |
| `line` | a subject, a tagline, a signature, a contact line | no | no | no | no | the field's |

The public-site plan's "second-level headings in extra pages only" is the `site_section` / `site_page` split. Buttons
on the site are new to it (an "Apply" or "Get in touch" button in the editors' own text), proposed because the parser
has them anyway and a website without them is the odd one out (decided 2026-12-19, was Q17).

**Library pages are not part of this any more.** In October they were going to be the public pages, so they needed the
syntax. They aren't, so turning Library pages into blocks is a later nicety (§8, Later), not a foundation step.

### 3.2 One set of renderers

The same blocks render **three ways**: React elements for the web (no `dangerouslySetInnerHTML`, ever), HTML for an
email (inline styles, tables for layout), and plain text for an email. A button is one block with three faces: a
styled link, a "bulletproof" email button, and `Label: url`. The links in the text part and the HTML part are the same
links, which is tested.

Every value placed into a block is escaped for where it is going. Names, task titles and a nominator's message are
other people's words, and none can add markup, a line break to a subject, or a link of its own.

**A push is not rendered from blocks.** It is a title, one line and a link (push-notifications D7: a doorbell, not a
feed). A kind of message that has a push (§4.1) declares its push title and body as short templates with the same
placeholders, so the email and the push for one event are written next to each other and say the same thing. The
objection notices already work this way by reusing one string; this makes it the rule.

### 3.3 One list of what a message may mention

A registry of **placeholders and dynamic blocks**, each with a name, a type (text, link, date, list), a sample value for
previews, and a **scope**:

- **to one person**: their name, their private page link, the interview time, the accompanier's name, the inviter's
  name, an invitation link, a task's title and link;
- **to members**: the recipient's name, the writer's name, the community's name, a link into the app;
- **public**: the community's name, its contact line, the vocabulary, and the system-filled parts the public site
  already plans (its "get involved" lane list, public-site §7.1). So a site editor can write `{term.interview}` and the
  site says what the emails say;
- **everywhere**: the community's name and its vocabulary.

Each kind of email (§4.1) and each composer audience (§5) says which placeholders it offers, from these scopes.
Saving text that uses a placeholder outside its scope is refused. A placeholder added later is public only if someone
says so on purpose. Dates format in the recipient's locale (date-locale plan), never in their own code.

### 3.4 One look: the theme (decided in outline)

A theme the community sets once, as **fields**, not as HTML or CSS: the logo and the two accent colours it already has,
a font from a short list of safe stacks, a button shape, the header text, the footer wording. It resolves two ways from
the same fields: **CSS variables** for the web (the app already works this way) and **inline values** for email.

**The public site and the emails wear the same theme** (aligned 2026-12-19). The public-site plan's "the same tokens
with more room" becomes: the site's layout is its own, and every colour, the font, the button shape and the logo come
from these fields. The font and button shape apply to the site and to email; the app itself keeps the design system's
font.

**The logo moves into the file store** (public-site slice A) as part of F2, not as the public site's later follow-up
(its slice E). An email needs the logo at a public, permanent address that a mail client can fetch, and a stored
`public` file is exactly that: immutable, cached, re-encoded, with its 480 px variant the right size for an email
header. `community.logoUrl` keeps working until it is moved.

Fields that can't be used get fixed, not just accepted: the button's text colour is chosen from the accent for
contrast, and a pairing that can't be read is warned about when set. Mail clients are unforgiving about layout, web
fonts and dark mode, so the email shell is ours and is tested in real clients, and a stray tag from a community is
indistinguishable from phishing, which is why it is fields.

### 3.5 The community's own words (decided 2026-12-19)

A short list of terms we name, each with a default: the interview (*interview*, *intro call*, *conversation*), the
accompanier (*accompanier*, *buddy*, *mentor*), a supporter (*vouch*, *support*), and so on, with a plural where it
needs one. Written in a default as `{term.interview}`, so changing the word changes everything that says it. A
community writing in another language simply writes the word.

**Where it applies (decided 2026-12-19, was Q1).** Start with the places a person who isn't yet inside the product reads, because they
haven't learned our words: emails, the public site, the applicant's private page, and the apply, invite, support and
pair screens. The screens members use come later, and are a larger job.

### 3.6 One voice: the community is the sender

Set once, under the same Settings card as the theme, and used by every email, every composed message, the push
fallback and the public site's footer.

- **Sender name: the community's name.** The address stays the operator's (`SMTP_FROM`'s address, which has to be on an
  authenticated domain), and the display name becomes the community's name, as `Peach Please <no-reply@…>`. This is
  possible today with no operations change: both Brevo's API (`sender.name`) and SMTP take the name per message.
  `SMTP_FROM`'s own name becomes a fallback for a community with no name. (proposed)
- **Reply-to.** An optional community address. With one, replies reach a person; without one, the sender stays a
  no-reply and the footer names a role to find, not an address (decided 2026-12-19, was Q6). A member-written message may also set reply-to to
  its writer, when the writer chooses to (§5.4).
- **Signature.** One sign-off for the community ("— Peach Please"), used by every kind that signs off.
- **Contact line.** One line saying how to reach a person ("Questions? Reply to this email" or "Ask the welcome team on
  the dashboard"), used in email footers.
- **Public contact address** (optional; decided 2026-12-19, was Q16). The address the community is happy to have anyone write to. It is one field
  with two uses: the public site's contact section shows it (public-site §4.1 item 6, which no longer has its own
  address field), and it is the default reply-to above. A community that wants replies somewhere it won't publish
  sets the reply-to separately.
- **The footer** on every email, written by the platform, never editable per message:
  - **who it is from**: "Sent by Peach Please", and for a member-written message "Written by Dana for Peach Please";
  - **why you got it**: from the kind: the notification category's label ("You get these because: Someone asks you to
    take a task"), the audience of a composed message ("…because you hold the Kitchen lead task"), or a fixed line for
    the funnel ("…because you asked to join");
  - **how to change it**, for a notification: one link to the member's notification settings, naming the category. A
    transactional email says nothing here, and an `emailRequired` category says why it can't be turned off.
- **The push fallback** reads "Open {community} to see what", not "Orchard".

### 3.7 One preview

Render anything written, in its theme, with sample values from the registry: a site page as the web shows it, both
forms of an email, the push next to it where the kind has one, and a test send to the writer's own address. One
preview component, with a switch between the faces a thing has (web, email, plain text, push), used by the editor
(§3.9), the composer (§5) and the public site's full-page preview (public-site §9). The composer previews as one real
recipient will read it, which `MessagePreview` already does for invitations.

### 3.8 Who may do what

| | Held by |
|---|---|
| Write a message to an audience | whoever may send to it today (`/messages`'s rules; administrators for invitations), unchanged |
| Draft the public site or an email's wording | any member (for the site, while its module is on) (§3.10) |
| Publish an email's wording | a new `email_wording` permission, carried by a task (proposed) |
| Publish the public site | `public_site`, in the public-site plan (S2) |
| The theme, the vocabulary, the voice | a new `voice` permission, carried by a task; administrators always (decided 2026-12-19, was Q9) |

**Both publishing permissions work alike** (revised 2026-12-19; was Q14). The October text said neither could be opened
to everyone, and the first December draft kept that for `email_wording` alone, reasoning that a site change is reviewed
by a holder before it goes out while an email rewrite went straight to inboxes on its next send, to people who can't
tell it from the community's own voice, often people not yet members, carrying a link they are told to trust. With
emails drafted and published the way the site is (§3.10) that difference is gone: in both, a draft goes nowhere until
somebody who holds the permission publishes it, every publish is in the settings history with a name on it, and a
required placeholder can't be removed, so the "you're in" email always carries the person's real link. Opening a
permission to everyone is then a community deciding that every member may publish, which it may already decide for
the site. So `email_wording` is an ordinary permission and can be opened like the others.

### 3.9 One editor (aligned 2026-12-19)

One component for every field anybody writes in, wherever it is: a public-site section, an extra page, an email's
wording, a composed message, a signature. It is the text box, plus:

- **the cheat-sheet** for its profile (§3.1), beside the field, as public-site §4.3 already asks for;
- **the placeholders** its profile offers, each with what it means, insertable with a click, as `MessageFields`
  lists them for invitations today;
- **the problems** the parser found, shown at the line they are on, before saving and again if a save is refused;
- **the preview** (§3.7) beside or below it, live.

It is a plain textarea with these around it, not a rich-text editor: the syntax is short enough to type, what is
typed is exactly what is stored, and a contenteditable surface is where markup gets in. `MessageFields` becomes the
composer's use of it.

### 3.10 What the community keeps: drafted, published, versioned (aligned 2026-12-19)

The public-site plan's editing model (S2, its §4.4 and §6) is the model for everything the community keeps and
speaks with, not something the site has alone:

- **A draft anyone can edit, a published version that is what goes out.** Saving changes the draft only. Someone
  holding the thing's permission publishes it, with an optional note. Members' edits never reach the internet or an
  inbox without that step.
- **Versions.** Each publish is an immutable snapshot with the publisher's name. Restoring one copies it into the
  draft, to be published like any other.
- **Concurrent edits** merge by field: a save names the revision it started from and the field it changed, and is
  refused only if that field changed meanwhile.
- **Changes waiting.** When a draft differs from what is published, holders get one needs-action item per thing ("The
  public site has changes waiting", "The 'you're in' email has changes waiting").
- **History.** Every publish, restore and reset is in the settings history.

**One mechanism, three users (decided 2026-12-19).** Rather than the public site's `public_site` / `public_site_version` pair and a
second pair for emails, a **content document** keyed by what it is: `site` for the public site, `email.<kind>` for one
kind's wording, `voice` for the look and voice. `content_document` holds the draft, its revision and who changed it last, and the live version;
`content_version` holds the snapshots. The public site keeps its own row for what isn't content (live or offline, the
pages prefix and its old prefixes), as its §4.4 already says. A document records the profile of each of its fields, so
one validator, one versions screen, one needs-action item and one history entry serve both.

**What is different for an email.** A kind with no document uses the code's default (§4.2). A document can be
**reset to the default**, which publishes the default as a version, so the history shows it. When the default
changes after a community has published its own wording, holders see the new default next to theirs.

**The voice and theme are a content document too** (decided 2026-12-19, was Q18): `voice`, drafted and published
by holders of the `voice` permission like the site, so the rule is the same everywhere: what the community says or
looks like changes only when someone publishes it. With their own permission, openable like the others, saving
straight away would let any member change the sender name on every email at once.

### 3.11 One home in Settings (decided 2026-12-19)

Everything about how the community presents itself lives in one Settings tab, **Voice**, so nobody
has to find the site under one tab, the colours under General and the emails nowhere:

- **Look and voice**: the theme, logo, sender name, signature, contact line and address, reply-to, vocabulary.
  Holders of `voice`.
- **Public site**: the site editor, versions and live switch (public-site §9), while its module is on.
- **Emails**: every kind of email, its category, whether it has the community's own wording, and its editor; drafts
  by anyone, publishing by `email_wording` holders. The login link and address confirmation are listed but not
  editable, with the reason.

The logo and accents move here from General.

### 3.12 The pages an outsider sees (proposed 2026-12-19)

**What is wrong now.** The pages a person reaches before they are a member are bare columns that never say whose they
are: `/apply` reads "Apply to join", `/inquiry` "Get in touch", `/login` "Log in to Orchard". The invitation, support,
pairing, nomination-response and applicant pages (`/invite/<token>`, `/support/<token>`, `/pair/<token>`,
`/admission/<token>`, `/member-invite/<token>`, `/nomination-response`) are the same. Neither this plan nor the
public-site plan gave them the look, and now that the live site's Get involved buttons lead straight to `/apply`, the
step from a themed website to an unbranded form is the most visible gap. §3.5 also lists the apply, invite, support
and pair screens as places the community's words reach first, and F3 didn't get to them.

**The frame.** Every one of those pages is drawn inside the public site's frame (`SiteFrame`, `SiteHeader`,
`SiteFooter`, public-site slice C), whether the site is live or not and whether the Public site module is on or not:
the logo or the community's name in the header, the published colours, font and button shape, and the public contact
address in the footer. The header's logo links to `/` only while the site is live; otherwise it is not a link, because
`/` would be the app's own front door. The header button (Log in / Dashboard) is left off the pages that are a step in
something (an application, an invitation) so it doesn't pull the person away; `/login` has none, of course.

**Names, not "Orchard".** Each heading names the community: "Apply to join Willow House", "Get in touch with Willow
House", "Log in to Willow House". The page `<title>` does too. Orchard is named only where the software matters (a
footer credit, if anywhere). The community's words (§3.5) are used in all of these pages' fixed text.

**The community's own words on those pages** (proposed). Handled the way emails are (§4.1, §4.2, E3): the platform
owns a default for each piece, written in the §3.1 syntax with `{community}` and the terms, and the community may
publish its own over it, through the content-document mechanism (§3.10) with the editor, preview, versions and reset
to default. One content document, `pages`, with a field per piece (proposed list; each is optional and falls back to
its default):

| Page | Pieces the community may write |
|---|---|
| `/apply` | an introduction above the form; the text when applications are closed; the thanks after sending |
| `/inquiry` | an introduction above the form; the thanks after sending |
| `/invite/<token>` | an introduction under the heading |
| `/support/<token>` | an introduction for the person asked to support someone |
| `/pair/<token>` | an introduction for the person being paired |

Deliberately not rewritable, for the reason §4.1 gives for the login email: `/login` and `/member-invite/<token>`,
where what the page says is part of what tells a person it is genuine. They still wear the frame and name the
community. The applicant's own page (`/admission/<token>`) is left for later: its text follows the application's state
and is a larger job.

The application form's own description (Forms, per form and so per lane) stays as it is, shown under the page's
introduction: one says who the community is, the other what this form asks.

**Who writes them** (decided 2026-12-20, was Q19): the emails' rule. Any member drafts, and a holder of
`email_wording` publishes, or everyone once it is opened. That permission is labelled **"Wording"** and covers emails
and pages. If O2 is built before E3, O2 brings the permission.

**Where in Settings:** a third section of Settings → Voice, "Pages", listing each page with its pieces, whether the
community has its own wording, and an edit screen with the preview drawn in the frame. When E3 brings the Emails
section, the two sit side by side.

---

## 4. Emails the platform writes

### 4.1 A registry of kinds

Each kind of email is declared once, in code:

- **an id** (`admission_received`, `interview_invited`, …);
- **its category** from the notification catalogue, or **transactional** (sent whatever the member's switches say: the
  login link, the address confirmation, everything to a person not yet a member). The category is what decides
  delivery (§4.3), and what the footer says;
- **its placeholders** from §3.3, with sample values;
- **its push**, if it has one: a short title and body over the same placeholders (§3.2);
- **what a rewrite must keep**: the placeholders that cannot be removed (the acceptance email must contain
  `{page_link}`), and any **named optional sections** the kind can switch on (the accompaniment paragraph in "you're
  in", the companions line in "your conversation is booked", the *before your interview* link), which can be reworded
  but not removed or renamed;
- **whether a community may rewrite it** at all: the **login link** and the **address confirmation** may not. What they
  say is what protects a person from a phishing email dressed up as one. They still wear the theme and carry the
  community's sender name and footer;
- **how to rebuild it from ids** (§4.4), so a retry doesn't need a stored body.

The objection notices become four kinds, not one function taking a subject and body.

### 4.2 Where the words come from

In order: the published version of the community's document for this kind (§3.10, if it has one and it is valid),
else the default. The default is data
in the repository, in the §3.1 syntax. Changing a default later reaches every community that hasn't overridden it, and
an override can always be reset to the current default. Rendering never fails: an override that no longer validates
(a placeholder removed, a required one missing) is skipped for the default, and an admin is told.

### 4.3 Which emails respect the member's settings (replaced 2026-12-19)

The notification catalogue decides it, and this plan adds nothing to it: a kind with a category is sent through
`notify()`, which applies the master email switch, the category's switch, `emailRequired` and `noEmail`. A
transactional kind is sent directly. The October Q3 is settled by what was built: the task nomination and the vouching
request are both `emailRequired`.

What this plan does change is that **every kind says which it is**, so the footer (§3.6) can say why the recipient got
it and how to stop, and no new email can be added without that choice being made.

### 4.4 A delivery record, not an outbox

Three jobs that get lumped together, kept apart:

1. **Reliability.** A row says *this kind of email is owed to this person about this thing*, and a job sends it and
   retries a few times with a pause. It does **not** store the message. It stores the kind, the recipient, the ids the
   kind needs (the arrival, the member, the nomination) and a few non-secret parameters, and the message is **rebuilt
   at send time**. Credential emails (the login link, address confirmation) are never queued or retried: their tokens
   expire, and asking again is the person's own act. The nomination email's answer links are single-use tokens made at
   send time, so a retry makes fresh ones and the stale ones are revoked.
2. **Failure surfacing.** When an email has failed for good, whoever it was *for the benefit of* hears of it, and only
   the fact: that it didn't arrive, not what it said. An applicant's email failing goes to the people looking after
   joining (on the pipeline row and the needs-action list); a member's own to that member on their dashboard; anything
   else to administrators, each as a needs-action line. (Decided 2026-12-19, was Q4.)
3. **A content log.** Not built. A browsable log would hold private-page links, which are credentials that last,
   readable by whoever can open it. Composed messages already have their own logs (§5.3), and those stay.

Rows are deleted after a retention period (30 days, decided 2026-12-19, was Q5). Nobody sees the rows themselves; what a person may
read is the failure notice above.

---

## 5. Messages a person writes: one composer (new, 2026-12-19)

The product owner's December ask. Today there are two composing screens and a template that is never sent; each new
one has invented its own placeholders and its own idea of who the message is from.

### 5.1 One composer

Every screen where a person writes to others uses one composer:

- **a subject and a body** in the §3.1 syntax, with a short cheat-sheet beside the body (formatting, links, a button);
- **the placeholders this audience offers** (§3.3), listed under the body as `MessageFields` lists them today, each
  with what it means. Per-person placeholders (`{name}`) are offered whenever the message is merged per recipient,
  which every composed message is;
- **a preview** as one real recipient will read it: the subject, the email in the theme with the community's sender
  name and the footer, and the push where the audience gets one. A test send to the writer's own address;
- **a line above the send button saying how it will arrive**: "Sent as Peach Please, signed by you. Everyone in
  Kitchen will get it in the app, and by email if they have email on for messages." The writer knows before sending
  that the community is the sender and they are the signature.

The composer only draws and checks the message. **Each screen keeps its own audience and its own log**, for the reason
the invitation plan gave: who a message goes to and who may see that it went differ between an announcement and an
invitation. That also lets the audience picker change to groups (groups plan) without touching the composer.

### 5.2 The screens that use it

| Screen | Audience | Placeholders offered | Delivery | Change |
|---|---|---|---|---|
| `/messages`, four targeted forms | members, by scope | recipient's name, writer's name, community | `notify()`, `targeted_message` | gains the syntax, placeholders, the preview and the line; "From Dana:" in the body goes, because the footer says it |
| `/messages`, the announcement | every member | writer's name, community; **no per-person placeholders** (decided 2026-12-19) | `notify()`, `community_announcement` | the same, and the announcement stays one text for everyone |
| `/members/invite` | people not yet members | name, writer's name, community, invitation link (required) | direct, transactional | `{sender}` becomes the writer's name placeholder; the link is a required placeholder, so a text without it is refused, as today's default can be edited to lose it |
| Recruitment: a decline | one applicant | name, community, their page link | direct, transactional | **(decided 2026-12-19)** the rejection template becomes the default text of a decline message, offered (not forced) when a decline is recorded, so the person hears from the community and not from someone's own mailbox |

The placeholder names are one list, so `{name}` means the recipient's name wherever it is offered. Announcements
don't offer it: a community-wide message is one text, and per-person placeholders can be added later if something
needs them (decided 2026-12-19, was Q13).

### 5.3 What is logged

Unchanged in kind: an announcement's log stays visible to every member, a targeted message's to its sender and
recipients, an invitation's to administrators. The log keeps the text as written, with its placeholders unmerged,
never the per-person merge, so an invitation link (a credential) is never in a log. This is how invitations work
today and the rule now applies to all three.

### 5.4 Member-written messages and the community's voice

A composed message is the writer's words inside the community's envelope: the community's sender name, theme,
signature line ("Written by Dana for Peach Please") and footer. The writer can't change the envelope, and can't write
a message that doesn't say who wrote it. Whether a reply goes to the writer or the community's reply-to is the
writer's choice, defaulting to the community's (decided 2026-12-19).

---

## 6. The public site: what this plan still owns

[`public-site-plan.md`](public-site-plan.md) decides the site itself: one domain served by paths (S1, S5, S6), the
fixed template (S3), the file store (S4, S8, S9), routing, caching, search engines. Aligned 2026-12-19, the authoring
side is shared, and the public-site plan points here for it:

| | Public-site plan, as written 2026-12-12 | Aligned |
|---|---|---|
| Text format | S7 subset, its own renderer | §3.1's module; the site's fields use the `site_section` and `site_page` profiles |
| Editor | a form per section with a cheat-sheet | §3.9's editor in every text field; the section forms stay the site's |
| Draft, publish, versions | `public_site.draft` and `public_site_version` | §3.10's content document `site`; `public_site` keeps live/offline and the prefix |
| Preview | `/public-site/preview` | the same route, rendering through §3.7's components |
| Look | "the same tokens with more room" | §3.4's theme fields; the logo in the file store from F2 |
| Contact | its own optional email address | §3.6's public contact address |
| Words | none | public placeholders: the community's name and its vocabulary |
| Settings | Settings → Public site | a section of Settings → Voice (§3.11) |
| Permission | `public_site`, openable | unchanged; `email_wording` now works the same way (§3.8) |

Unchanged on both sides: the file store (slice A, built), the template's sections, routing and the prefix, the
"get involved" lane list, caching and robots, and the site footer (the community's name and the extra pages, which is
the site's and not §3.6's email footer).

One more thing meets here:
- **The interview invitation's *before your interview* section.** The information that helps somebody going into an
  interview is written once, on the public site, as an extra page (public-site slice D). The invitation carries a
  **button to it** (`{info_page_link}`) in an optional section, and the applicant's own page shows the same link. Until
  extra pages exist, the section is fed by a URL and a one-line note in settings; once they do, it is a picker (an
  extra page, or a pasted URL). Linking first, including the text later (decided 2026-12-19, was Q2).

Withdrawn from this plan with the October §5: the Library publishing a page, `/p/<slug>`, the `public_pages` grant, the
front page designation, and the October Q8 (an event on the front page without a per-event switch), which the
public-site plan has as later work (§7.3 there).

---

## 7. Build order (both plans, aligned 2026-12-19)

One sequence for this plan and [`public-site-plan.md`](public-site-plan.md), whose slices are named **PS-A** to
**PS-D** here. Each step is one commit (or one branch merged as one), runs the whole suite, and is checked by hand in a
scratch database. Each starts when asked for.

**PS-A. The file store.** Built 2026-12-12 on `feat/public-site-storage`, not merged.

**F1. The content format and the editor.** The parser and blocks, field profiles, the web and text renderers, the
placeholder registry with scopes, the escaping and property tests; §3.9's editor and §3.7's preview component (web
and text faces). The member invitation moves onto it (its four fields keep their meaning, `{sender}` renamed), so
both have a real user on day one. *Depends on nothing.*

**F2. Content documents.** §3.10's `content_document` and `content_version`: draft, field-level merge, publish,
versions, restore, the "changes waiting" needs-action item and the history entries. No user yet but tests. *After F1.*

**PS-B. The site's content and editor**, on F1 and F2: the module and `public_site` permission, the `public_site` row
for what isn't content, the template's sections as one `site` document, the editor and preview, images from PS-A.
Nothing becomes public. *After PS-A and F2.*

**F3. The look, the words and the voice.** Settings → Voice (§3.11) and the `voice` permission, with the theme fields, the logo moved into the file
store, vocabulary, sender name, signature, contact line and address, reply-to; the Public site editor moves under it.
The sender name applied to every send in `sendPlainTextEmail` straight away, which is the first visible change: every
email arrives from the community. The push fallback names the community. *After PS-A; before PS-C, so the site goes
live wearing the theme.*

**PS-C. Public rendering** and **PS-D. Extra pages and their prefix**, as the public-site plan describes, with the
theme from F3. *In that order, after PS-B and F3.*

**O1. The outsider pages in the community's frame** (§3.12, proposed 2026-12-19). Every page in §3.12's list inside
the site's frame, with headings and titles naming the community and the community's words in their fixed text. No
new wording yet, so no permission question. *After PS-C, whose frame it reuses; independent of PS-D and E1, and small.*

**O2. The community's words on those pages** (§3.12). The `pages` content document, its defaults, the Pages section
of Settings → Voice and its edit screens, and the `email_wording` ("Wording") permission if E3 hasn't brought it.
*After O1.*

**E1. Emails onto the registry.** Move every kind over (the seventeen send functions in §1.1 other than the feedback
report, with the objection notices split into four) *without changing their wording*, proved by tests that render
each with its sample values and compare to what is sent today. Each kind names its category or transactional, and
declares its push. Then, as a separate commit, make them consistent on purpose: one greeting and sign-off, the
community's name wherever "Orchard" is now (including the login link's subject), the footer, the vocabulary. The
interview invitation's optional *before your interview* section, fed by a URL and note until PS-D. *After F1 and F3.*

**C1. One composer.** `/messages` and `/members/invite` onto the editor: the syntax, the audience's placeholders, the
preview with footer and push, the "how it will arrive" line, the test send, logs keeping the unmerged text. The decline
message, with the rejection template as its default text. *After E1, since a composed message is a kind of email too.*

**E2. HTML email.** The shell, the multipart send, the theme in email, the email face of the preview. *After E1 and F3.*

**E3. Rewriting an email.** Settings → Voice → Emails: each kind as a content document `email.<kind>`, the editor with
the kind's placeholders, required ones enforced on save, optional sections, the push lines beside it, reset to
default, a test send, the notice when the default has since changed, the `email_wording` permission. Most of it is F1
and F2 already. *After E1, E2 and F2.*

**E4. The delivery record.** The queue, the retry job, the failure notices, retention, each kind's rebuild. *After E1;
independent of the rest, and can move earlier if lost mail becomes the more pressing problem.*

**I1. The information page picker.** The invitation's *before your interview* link as a picker of extra pages.
*After E1 and PS-D.*

**Later, only if wanted:** Library pages in the syntax (a `format` flag, plain pages untouched); a body per kind per
language; including a page's text in an email; the vocabulary on the screens members
use; per-person placeholders in announcements.

### Tests to write

The parser: no input, and no placeholder value, ever comes out as markup, a line break in a subject, or a link of its
own; an unsafe link is refused when saved; an unknown placeholder, or one outside the scope, is refused; `\{` is a
literal brace. Renderers: the text part and the HTML part carry the same links; a button has all three faces. The
voice: every send carries the community's name as sender name; no rendered email or push contains "Orchard" (a test
over every kind's sample render); every email has a footer, and a notification's footer names its category and links
to the settings. Emails: each kind renders to the same text as today before it is made consistent; a rewrite missing a
required placeholder is refused; an override that no longer validates falls back to the default; every kind names a
category or says it is transactional; the delivery record never contains a body or a token; a failed funnel email is
visible to the people looking after joining and to nobody else; a retried email is rebuilt from current state;
credential emails are never queued. The composer: the same placeholders mean the same thing on every screen; an
invitation without its link is refused; logs hold the unmerged text and never a merged link; the preview and the sent
email are the same render. Field profiles: a construct outside a field's profile is refused when saved, and the
cheat-sheet lists exactly what the profile allows. Content documents: a save changes only the draft; nothing a member
drafts reaches the site or an inbox until a holder publishes; a save on a field changed since is refused and one on
another field merges; restore copies into the draft; reset publishes the default as a version; every publish is in the
history. The theme: a button's text stays readable on any accent the community picks; the site and an email render
the same colours from the same fields.

---

## 8. Decisions made

1. **One syntax for everything written, and a parser we own** (2026-10-25). Shared with the public site (public-site
   S7).
2. **Separate permissions**, not one module: rewriting email wording and the theme are different jobs (2026-10-25).
   Publishing pages left with the public-site plan.
3. **Emails written from defaults the code owns, with the community's override on top** (2026-10-15, in outline).
4. **The look is fields, not raw HTML** (2026-10-15, in outline).
5. ~~The front page replaces `/`…~~ Superseded by public-site S1 and S6 (2026-12-12).
6. **No content log**: a delivery record that holds no bodies (2026-10-15, in outline).
7. **Which emails respect a member's settings is the notification catalogue's** (push-notifications D4–D7).
8. **Every interface where a message is written is unified, and every message is clearly from the community**
   (2026-12-19).
9. **Single-brace placeholders**, `{name}` (2026-12-19, was Q10).
10. **A decline is sent from the platform**, with the rejection template as its default text (2026-12-19, was Q11).
11. **A member-written message is sent as the community and signed by its writer** ("Written by Dana for Peach
    Please"), replies to the community unless the writer chooses otherwise (2026-12-19, was Q12).
12. **No per-person placeholders in announcements**, for now (2026-12-19, was Q13).
13. **The public site and the community's emails share one way of authoring**: syntax, editor, preview, theme, and
    draft-and-publish (2026-12-19, §3.9, §3.10, §6), stored as one `content_document` / `content_version` pair.
14. **One Settings tab, Voice**, for the look, the public site and the emails; the logo and accents move there from
    General (2026-12-19, was Q15).
15. **The product owner's answers to the rest** (2026-12-19): the community's words reach non-member surfaces first
    (Q1); the interview invitation links to the information page rather than including it (Q2); failed sends are
    reported as proposed in §4.4 (Q4); delivery rows are kept 30 days (Q5); a no-reply sender with a named role is
    acceptable when there is no reply-to (Q6); the theme is fields and no community supplies its own HTML shell (Q7);
    the look, vocabulary and voice are held by a `voice` permission of their own (Q9); one public contact address,
    which is also the default reply-to (Q16).
16. **Editors may write buttons in the site's own text** (Q17), and **the look and voice are drafted and published**
    as the content document `voice` (Q18) (2026-12-19).
17. **The outsider pages' wording follows the emails' rule** (2026-12-20, was Q19): any member drafts, an
    `email_wording` holder publishes, and that permission is labelled "Wording", covering emails and pages (§3.12).

## 9. Not verified, and each is a step's first job

How any of this renders in real mail clients (E2 is checked in several, not only a browser); that Brevo's API takes an
HTML part along with the text part used now, and a per-message sender name; that a remote logo survives a client that
blocks images; how `SMTP_FROM`'s domain is authenticated, which is an operations matter and decides deliverability more
than anything here (the domain-move checklist has it); whether a community name with punctuation needs quoting in a
`From` header (nodemailer does it; the Brevo path's `parseFrom` must not be fed a hand-built string); how the
placeholders and blocks should be typed by someone who has never seen them, which F1's tests can't tell us and the
first composer will.

## 10. Out of this plan

Other channels (the spec leaves Telegram a deliberate yes/no); the sign-in provider's own emails (Zitadel sends those,
in its own voice: worth a note in its settings, not code here); the feedback report to the operator; attachments;
images in emails beyond the logo; open or click tracking; a per-member choice of language.

## 11. What's left to decide

Numbers are kept so other plans can cite them. Q1–Q18 are answered or withdrawn (§8, items 9–16; Q3 by the
notification catalogue, Q8 moved to the public-site plan, Q14 withdrawn in §3.8).

None open. Q17 and Q18 were decided 2026-12-19 (§8, item 16), Q19 on 2026-12-20 (§8, item 17).

## F1 as built (2026-12-19)

Built as §3.1, §3.3, §3.9 and §7 describe, with these differences and details:

- **Where it lives.** `src/lib/content/` holds the types, the placeholder registry and the terms (`placeholders.ts`), the
  profiles, the field declarations (`fields.ts`), the parser and the text face; the web face (`ContentView`) and the
  editor (`ContentEditor`) are in `src/components/content/`. A field is named by a key such as
  `member_invite.body`, so a page hands the editor a string and the server checks against the same declaration.
- **A `links` flag on profiles**, which §3.1's table didn't have: a `line` field (a subject) takes no links.
- **Site paths in the text face.** A link to `/apply` becomes the full public address in an email's text
  (`baseUrl`), because an email is read away from the site. The web face keeps the path.
- **A link placeholder on its own in the text** is shown as that link on the web; only placeholders of type link are,
  so a name that happens to look like an address stays words.
- **Every kind of line break is one**: a Unicode line separator typed into a subject is a problem, not a break.
- **`\` escapes** `{ } * _ [ ] ( ) # - >`, not only `{`, so a line can start with a literal `-` or `##`.
- **Terms** exist with their defaults only; the community's own words arrive with the voice settings (F3).
- **The member invitation** is on the format: `{sender}` is `{writer}` (the old name is answered with the new one),
  `{link}` is required by the field declaration, an unknown brace is refused rather than sent as written, and the
  default text renders exactly as before. Its editor previews the email text face only, since that is what is sent
  until E2.
- **Preview faces** are "As an email" (text) and "On a page" (web); a field chooses which it offers.

## F2 as built (2026-12-19)

Built as §3.10 describes, in `src/lib/content-documents/` with migration `0150`. Details and differences:

- **Specs are code.** `defineDocument` registers each document (key, label, permission, `adminsMayPublish`, fields with
  validators, default, `resettable`, editor `href`, optional `mayDraft`). The registry (`registry.ts`) is where each
  user's module will be imported so readers that start from a stored key know it; it is empty until PS-B. A stored key
  the code no longer defines is ignored.
- **The merge unit is a top-level field** of the document. For the site that should be a section (its text, image and
  hidden flag together), for an email its subject and body, for the voice each setting.
- **Revisions**: `draft_revision` counts changes, `field_revisions` records the revision each field last changed at. A
  save is a conflict only for a field above the editor's starting revision whose value differs from what they sent.
- **Publishing names a revision** too, so a holder never publishes edits they haven't seen; and publishing what is
  already live is refused rather than making an empty version.
- **Versions are numbered** per document, which is what the history and a versions list say.
- **Reset** publishes the default and also makes it the draft, discarding unpublished edits; it is refused when the
  live version already is the default, or nothing was ever published.
- **Restore** copies into the draft for anyone holding the permission; it isn't refused for edits made since, but it
  bumps each field it replaces, so an editor still open on one gets a conflict instead of overwriting the restore.
- **Who publishes**: holders of a community-level task carrying the spec's permission, everyone if it is open,
  administrators where the spec says so (the voice). The permissions themselves (`public_site`, `email_wording`,
  `voice`) arrive with the steps that use them.
- **Not yet**: "who can publish this" for the editor's "nobody can publish" line (public-site §6) and the "the default
  has changed since" notice (§3.10, E3) are left to the screens that show them.

## F3 as built (2026-12-19)

Built on main with migration `0153` (the `voice` permission and file purpose), in `src/lib/voice/` and
`src/app/(app)/voice/`. Details and differences from §3.11:

- **One document, `voice`,** holding the theme (two colours, light and dark logos, font, button shape), the sender
  (name, signature, contact line, public contact address, reply-to) and the words. Drafting is for holders of
  `voice` and admins only, not every member as with the site; admins can always publish.
- **Two hooks were added to `DocumentSpec`.** `inEffect(communityId)` gives the content in effect while nothing is
  published: the voice reads General's colours and logo addresses from the community row, so the first draft
  starts from them and the first publish doesn't wipe them. `onPublished(tx, communityId, content)` runs inside the
  publish transaction: the voice writes its colours and logo addresses back onto the community row. Everything that
  showed the look (the layout's accents, `CommunityLogo`, the manifest) still reads those columns unchanged.
- **Logos** are `voice`-purpose uploads, made public on publish and served from `/api/files/<id>/full`. An older
  http(s) logo address carries over until replaced.
- **The sender name** applies to every send through `emailSender()` in `src/lib/mailer.ts`, at `SMTP_FROM`'s address.
  The push fallback names the community.
- **The words** reach `{term.…}` wherever messages are rendered or previewed (`getCommunityTerms`).
- **Not yet:** the signature, contact line and reply-to are stored but unused until E1; the "header text" and
  "footer wording" theme fields wait for E2, where there is somewhere to show them. The theme (`resolveTheme`,
  `themeStyle` in `src/lib/voice/theme.ts`) is drawn in the editor's sample now and on the public site from PS-C.
- The colours and logos left Settings → General (which points to Voice); the app icon stays in General.

## O1 as built (2026-12-20)

As §3.12 describes, with no migration:

- Each outsider route (`apply`, `inquiry`, `login`, `invite`, `support`, `pair`, `admission`, `member-invite`,
  `nomination-response`) has a `layout.tsx` drawing `CommunityFrame` (`src/components/public-site/`), so every early
  return of those pages is framed too. The frame reads `getCommunityFace()` (`src/lib/public-site/face.ts`): the
  name, the published voice and words, and `isSiteLive`.
- The frame sets the app's accent tokens and the font. The app's own buttons on these pages take the colour but keep
  the design system's shape; the button shape applies to the site's own buttons only.
- Headings and titles name the community. The word "interview" on the apply, pairing and applicant pages is the
  community's (`withArticle`, `capitalised` for list items and headings). Other fixed text keeps its wording until O2.

## O2 as built (2026-12-20)

As §3.12 describes, with migration `0155` adding `email_wording` to the permission enum:

- **The permission.** `email_wording`, labelled "Wording", community-wide and not sensitive. It is not one admins
  hold as such (no `adminsMayPublish`), the emails' rule: a community grants it or opens it to everyone. Its hint
  speaks of the joining pages only; E3 widens it to emails.
- **The document.** `pages` (`src/lib/voice/pages.ts`), a field per piece: `applyIntro`, `applyClosed`,
  `applyThanks`, `inquiryIntro`, `inquiryThanks`, `inviteIntro`, `supportIntro`, `pairIntro`. Each is checked against
  a new field declaration, `page.text` (the site section's syntax, `{community}` and the terms, no per-person
  placeholders), up to 2,000 characters. Defaults are today's sentences where a page had one; the other intros are
  empty. A piece left empty shows nothing, except the closed text and the two thanks, which fall back to the default.
  Resettable: the versions screen has "Go back to the standard wording".
- **On the pages.** `OwnWords` draws a piece (published, else the default) with `ContentView`. The closed text
  replaces the sentence shown when, outside an event and with no invitation, no lane is open or the community has
  switched applications off. An event's own refusals (full, closed) and a door refusal for an invitation keep their
  specific sentences. The applying thanks is the banner on the applicant's page after sending: `/apply` now redirects
  to `/admission/<token>?applied=1`. The rest of that page's text is still fixed, as §3.12 says.
- **Settings → Voice → "Joining pages"** (anchor `pages`, in the settings search), between the look and the public
  site: what is in effect, a draft waiting, who publishes, and each page with an "own wording" or "standard" tag and
  Edit. Screens under `/voice/pages/`: `[page]` (one editor per piece, the shared `ContentEditor` with its plain web
  preview, not yet the frame), `publish` (lists the changed pieces) and `versions` (restore, reset).
- Not here: a preview drawn in the community's frame, and the Emails section beside it (E3).

## E1 as built: the move (2026-12-23)

The first of E1's two commits: every email onto the registry, no word changed. No migration.

- **The registry** is `src/lib/email/kinds.ts`, pure data the editor can read later. Each kind has an id, a label, its
  delivery (a notification category, a list of them for a member's message, or `transactional`), its push, whether a
  community may rewrite it, its placeholders, the ones a rewrite must keep, its optional sections, and its default
  subject and body in the §3.1 syntax.
- **Twenty-nine kinds**, not the table's sixteen. The **objection notices are twelve**, not four: the four send
  functions carried twelve different messages, and each is now a kind of its own. The task confirmation is two,
  upcoming and due, because their subjects differ and a subject has no sections. The member's message and the member
  invitation are kinds too (`member_message`, `member_invite`), with their text arriving written, until C1.
- **Pushes** say where their words come from: `own` (still written where the email is sent, until E3 brings the push
  lines beside the email), `from_email` (the subject and the first paragraph: the objection notices, which always
  reused them), or `none` (every transactional kind). The four objection helpers now take a kind, not a title and
  body.
- **Optional parts** are sections or values. The nomination's note, the acceptance's sign-in paragraphs (two
  sections, one on at a time) and accompaniment paragraph, and the booked conversation's companions are sections; the
  event's dates, inline, are a placeholder (`{event_dates}`, the brackets included or empty), and so is the response
  window's "1 day" or "3 days".
- **Fields** `email.<kind>.subject` and `email.<kind>.body` are made from the registry in `src/lib/content/fields.ts`,
  with twenty-six new private placeholders in `placeholders.ts`.
- **Sending:** `renderEmail` (`src/lib/email/render.ts`) parses then fills in, and returns the subject, the text and
  the lead paragraph; `sendEmailOfKind` in the mailer adds the community's words and the public address. The old send
  functions stay as one-line callers that name each kind's values and sections.
- **One fix on the way:** a link placeholder on its own (`{task_link}` on its own line) now becomes a full address
  from a path in the text face, as a link's target already did. The backstop email had been sending a bare
  `/tasks/…`; it now carries the whole address, and the objection notices pass paths too.
- **The proof:** `tests/fixtures/emails-before-e1.json` records what all thirty-five variants of the old functions
  sent (each optional part on and off, every objection message), captured by calling them before the move;
  `tests/email-kinds.test.ts` renders each from the registry with the same values and requires the same subject and
  text, and checks every kind's fields, categories, credentials and pushes.
- **Not in this commit:** the consistency pass (below), and rebuilding a kind from ids (E4).

## E1 as built: one voice (2026-12-23)

The second commit: the emails made consistent on purpose. No migration.

- **The frame** (§3.6) is the platform's, around every kind's body, and no rewrite reaches it. Each kind says whether
  it `greets` ("Hello Dana,"; not the credentials, the member's message or the invitation, whose text is whole),
  whether it `signs` (the voice's signature, else "— <sender name>"), and, for a transactional kind, `because`
  (joining, or an address someone typed). The footer follows a `-- ` line, which mail programs leave out of a quoted
  reply: who sent it, why they got it (a category's label, the joining line, the address line), the notification
  settings link or why an `emailRequired` category can't be turned off, and the contact line. A member's message is
  "Written by Sam for Peach Please", with its category (targeted or announcement) passed from the send.
- **The name in the greeting** comes from the send: the funnel emails have it; for members, `notify()`'s recipient id
  is passed through and the name looked up.
- **Replies** go to the reply-to, else the public contact address; with neither, the sender stays a no-reply.
- **Wording:** "Orchard" is gone from every email, the six greetings are in the frame, the interview emails and the
  "asked for more" email use `{term.interview}` (with its article worked out), and the event email's "turn these off"
  line is the footer's.
- **Before your interview:** two voice fields, `interviewInfoLink` (an absolute web address or a path on this site, so
  an extra page fits) and `interviewInfoNote`, on the Sender and contact screen. The invitation's `before_interview`
  section is on when the link is set. Not yet: the applicant's own page showing the same link, and the picker (I1).
- **The fixture** became `tests/fixtures/emails.json`, every email whole, written by the test itself on
  `UPDATE_EMAIL_FIXTURES=1` (run on the host: the test needs no database, and `scripts/test.sh` doesn't pass the
  variable into its container). The proof that the move changed nothing is the first commit's
  `emails-before-e1.json`, now removed.
- **Left for C1:** the member's message still opens "From Sam:" (§5.2's table drops it with the composer), and the
  invitation's text is still written whole by the administrator.

## C1 as built: the composer (2026-12-24)

The first of C1's two commits: one composer for messages and invitations. Migration 0157. The decline message is the
second.

- **`/messages` became the log**, one "Write a message" action in its header (docs/ui-guidelines.md §4: a form with a
  preview is its own screen). **`/messages/new`** asks who it is for when the writer can reach more than one audience,
  and `?to=<scope>` is the composer for that audience. The five inline forms are gone.
- **The composer** (`src/components/Composer.tsx`) is the subject and body in the shared editor, then *How it will
  arrive*: the email as one recipient gets it, rendered in the browser with the same code that sends it
  (`frameEmail`), with the sender, the frame and footer, and the push where the audience gets one; then the line
  saying how it will arrive. `MessageFields.tsx` is gone; its `MessagePreview` moved into the composer file.
- **Fields:** `message.subject` and `announcement.subject` offer `{writer}` and `{community}`; `message.body` adds
  `{name}`; `announcement.body` doesn't (§5.2). A subject offers no name because it is also the push's text, which is
  one for everyone.
- **Sending** checks the text (a 400 naming the line; nothing logged), stores it as written with `format = 'content'`
  (0157; older rows are `plain` and shown as typed), and merges each person's name into their own email. The push is
  the merged subject. `deliverToRecipients` looks the names up once for the batch.
- **The log** renders each message for whoever reads it: a recipient sees their own name, the writer sees "(their
  name)". The Communication inbox shows the rendered subject. A stored text that stops parsing falls back to plain.
- **The member message email** lost its "From Sam:" line: the footer says who wrote it.
- **Reply-to** (§5.4): a "Replies come to me" box puts the writer's address on the message; otherwise the community's
  reply-to or contact address, or none, and the box says which.
- **The test send** (both screens) goes to the writer's own address with their own name, after the same text and
  authority checks as a send; nothing is logged. An invitation's test carries a sample link that leads nowhere.
- **The invitation** now uses the composer too, with the same preview and line; its review step shows the first
  message whole, inside the frame.
- **Both forms** show only the latest outcome, so a test that follows a refused send clears the refusal.
- **Left for the second commit:** the decline message (the rejection template as its default text), and where to send
  it from when a decline was settled by a quiet check rather than by a person.

## C1 as built: the decline message (2026-12-28)

The second of C1's commits. Migration 0158.

- **Where it is sent from (decided 2026-12-25).** Most declines settle by themselves (a decision rule, a wider
  discussion running out, a quiet community check), so nobody is at a keyboard when it happens, and "offered when a
  decline is recorded" can't mean a prompt at that moment. Instead every declined person is owed a word: an untold
  decline sits on the joining holders' to-do list (the dashboard's "Declined, and not told yet", counted in the
  badge) until one of them tells them. Nothing is ever sent automatically.
- **The screen** is `/recruitment/declined/[id]`: the composer with the `decline.subject` and `decline.body` fields
  (`{name}`, `{community}`, and `{page_link}`, the person's own page, in the body), starting from the rejection
  template or a short plain default; the email previewed in its frame; Send, "Send me a test" (a sample page link,
  since the real one is the person's credential), and "Mark them as told" for someone told in person, which sends
  nothing. Once told, the screen shows who told them, when, and the text as they read it.
- **Reached from** the to-do list, a new "Declined" list on the Recruitment page (every decline, whichever way it was
  settled, the untold first), and the declined application on Applications, which used to show the template in a
  fold to copy.
- **The kind** `admission_declined`: transactional, from the community, signed, footer "because you asked to join".
- **Stored on the arrival** (0158): `decline_told` (`sent`, `handled`, or `before` for the declines that predate the
  message, backfilled so they aren't anybody's to-do), who and when, and the text as written, placeholders unmerged
  (§5.3). The send claims the decline first, so two holders can't both send one; if the mail isn't configured or
  fails, the claim is undone and it stays on the list.
- **The template** in Settings → Recruitment is written in the shared editor with the same placeholders, and refused
  on save if the message couldn't be sent as it stands.

## E2 as built: HTML email (2026-12-28)

Every email from the community goes out as `multipart/alternative`: the text part as before, and an HTML part. No
migration. Only the feedback report stays text, because it goes to whoever runs the installation.

- **The third renderer**, `src/lib/content/render-html.ts`, beside the web and text ones: the same blocks with inline
  styles. Every typed string and every value is escaped, and links go through the text face's `hrefOf`. Tests hold
  every kind to carrying the same links in both parts, and to gaining no tag from a hostile value.
- **The shell**, `src/lib/email/html.ts`: the logo (or the name), the body on white, the footer. Tables, a fixed column
  for Outlook, and buttons sized by border, since Outlook ignores padding on a link. It declares itself light only,
  so a logo or accent chosen for white isn't inverted.
- **The look** is `emailLook` in `src/lib/voice/theme.ts`: the main colour on buttons with a readable text colour, the
  second colour on links (darkened until it reads on white), the font, the button shape. The app's own font becomes the
  device's.
- **The logo as PNG.** Transparent uploads are stored as WebP, which Outlook on Windows can't show, so
  `/api/files/<id>/email` serves a logo as a small PNG, made on request, for `voice` images only.
- **What a person wrote** reached the mailer already flattened to text, so the compose paths now also pass it parsed
  (`WrittenBody`), and its bold, lists and buttons survive.
- **The default texts** have buttons where they had bare links. In the text part a button reads "Open the task: url".
- **Previews** (`src/components/EmailPreview.tsx`) show the HTML that is sent, in a sandboxed frame where nothing runs
  and links go nowhere, with the plain text a click away: in every composer, the invitation's review, and Settings →
  Voice → Look for the draft.
- **Not added:** the "header text" and "footer wording" theme fields. The header is the logo or the name, and the
  contact line is already the footer's own wording; a second line of each had no use anybody named.
- **Not verified:** real mail programs (§9). It was checked in a browser and as a received message in a local mail
  catcher, not in Gmail, Outlook or Apple Mail, and Brevo's `htmlContent` was checked only against a stubbed request.

## E3 as built: rewriting an email (2026-12-28)

Settings → Voice → Emails lists the twenty-five kinds a community may rewrite, each its own content document
`email.<kind>` (`src/lib/voice/emails.ts`): any member drafts, a holder of "Wording" publishes. Migration `0159` adds
`content_version.default_content`.

- **What goes out** is the published wording while it passes the kind's rules, else the default. The mailer and
  `pushOfKind` (`src/lib/email/push.ts`) both ask `getOwnEmailWording`, and a wording that fails while rendering also
  falls back, so an email always goes. When a published wording no longer passes, whoever may publish it gets a
  needs-action item, and so does every administrator, since nobody may hold the permission.
- **What a rewrite must keep** is refused at the draft, not only at publishing: the required links outside any optional
  section, and now every **optional section**, each with the value it is there to carry (`needs`: the note section must
  mention `{note}`). A value that is empty while its section is off (`only`) can't be used elsewhere in the email.
- **Pushes.** The eight kinds with a push of their own have its title and text as two more fields of the document. The
  objection notices' push still follows the email: its subject and first paragraph. Subjects and pushes are offered no
  links. The event push changed a little, because a push has no optional part: "Are you coming (12–14 June)? Say so,
  and pick something to do."
- **When the default changes later**, each version remembers the default it was published over. The editor then shows
  the standard before and now, and "Keep ours" publishes the same words again as the answer. A community that went
  *back* to the standard follows it when it changes. Versions of the joining pages from before 0159 have no record, so
  no notice.
- **The editor** previews the whole email with the code that sends it, with a switch per optional section, the push, and
  a test send of what is typed: only to the writer's own address, with sample details, its links going to the dashboard.
- **Not rewritable:** the login link and the address confirmation, as §4.1 says. The member's message, the invitation and
  the decline message aren't listed, being written each time.
- **Not here:** the joining pages' preview in the community's frame, left open by O2.

## E4 as built: the delivery record (2026-12-28)

Migration `0160` adds `email_delivery`. A row is written before the first attempt and holds the kind, who it is to and
the ids the email is made from: never its text, a link or an address.

- **One way to send.** Every kind but four goes through `sendOwedEmail` (`src/lib/email/delivery.ts`), and each attempt,
  the first included, makes the email again with that kind's function in `src/lib/email/rebuild.ts`. A new kind doesn't
  compile until it says how it is rebuilt or that it is never owed.
- **Never owed:** the login link and the address confirmation (credentials), and the invitation and the decline message,
  which are sent while somebody waits and whose screens already say whether they went.
- **Five tries**: at once, then after 5 minutes, 30 minutes, 2 hours and 6 hours. An address the mail server refuses
  outright fails at once. The job runs every five minutes and claims each row, so two runs can't send one twice. After a
  crash mid-send the email is sent again: twice is better than never.
- **Dropped, not failed,** when a later try finds it pointless: the nomination was answered, the request settled, the
  event closed, the interview is past, or the member turned those emails off. The address is looked up each time.
- **Nomination links** are new in every attempt. Earlier ones stop working only once a later email has gone, because one
  that seemed to fail may have arrived.
- **Who hears of a failure.** A member's own: that member only, on their dashboard and under Profile → Contact.
  An administrator isn't told, since which emails somebody was owed (a concern about them) is private. An applicant's:
  whoever looks after joining, on the dashboard, the pipeline row and `/recruitment/undelivered`; administrators while
  nobody does. That is the only case left of §4.4's "anything else to administrators". Each can send it again or take it
  off the list, and sees which email it was, never what it said.
- **"Sent" means the mail provider accepted it.** A bounce that comes later goes to the sender address, which Orchard
  doesn't read.
- Rows are deleted after 30 days, dealt with or not. A member who is removed takes theirs along.

## I1 as built: the information page picker (2026-12-28)

No migration: `interviewInfoLink` in the voice document now also holds `page:<id>`, one of the site's extra pages.

- **By id, not by address,** so a new address for the page, or a new prefix, doesn't break the link. A pasted web address
  or path still works, as *Another web address…* in the same list.
- **One reader,** `getInterviewInfo` (`src/lib/public-site/info-page.ts`), for the invitation and the applicant's own page,
  which shows the same line and link until the interview has been held.
- **Only a page that can be opened is linked to:** the module on, the site live, the page published, the prefix free.
  Otherwise the section is left out, and comes back by itself. The form, the Voice tab and the publish screen say why.
- **A page still being written can be chosen.** Deleting a chosen page says that invitations link to it. The choice then
  stays, marked as deleted, without blocking the form's other settings.
