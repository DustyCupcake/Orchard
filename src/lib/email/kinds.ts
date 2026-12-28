import type { CategoryKey } from "../notifications/catalogue";

// Every kind of email the platform writes, declared once
// (docs/plans/community-voice-plan.md §4.1, step E1). Pure data, so the editor
// a community rewrites one in (step E3) reads it in the browser.
//
// Each kind says:
// - how it is delivered: a notification category, which decides whether the
//   member's own switches apply (§4.3), or `transactional`, sent whatever they
//   say (credentials, and everything to someone not yet a member);
// - whether it has a push and where the push's words come from: a title and
//   body of its own, rewritten beside the email; `from_email` (the subject and
//   the first paragraph, as the objection notices always did); `caller` (the
//   member's message, whose push says who wrote it); or `none`;
// - whether a community may rewrite it: never the login link or the address
//   confirmation, whose fixed wording is part of what tells a person they are
//   genuine;
// - the placeholders its text may use, the ones a rewrite can't drop, and its
//   optional sections, switched on per send. A rewrite may reword a section but
//   not lose it: it carries something only some people need;
// - how its frame opens and closes (§3.6): whether it greets the person by name,
//   and why the footer says they got it;
// - its default subject and body, in the §3.1 syntax. The frame (greeting,
//   sign-off, footer) is the platform's and is added around the body when it is
//   sent (src/lib/email/render.ts); tests/email-kinds.test.ts holds every kind to
//   tests/fixtures/emails.json, so a change of wording is a reviewable diff.
//
// A kind's fields are `email.<id>.subject` and `email.<id>.body`, and
// `email.<id>.push_title` and `email.<id>.push_body` when its push has words of
// its own (src/lib/content/fields.ts makes them from this list).

export type EmailDelivery = CategoryKey | readonly CategoryKey[] | "transactional";

export type EmailSection = {
  name: string;
  // When a send switches it on, as the editor says it: "when they asked…".
  when: string;
  // What it is there to carry: the section must still mention it.
  needs?: string;
  // Placeholders that are empty while the section is off, so they can't be used
  // anywhere else in the email.
  only?: readonly string[];
  // Left out of a preview until asked for, because another section stands in
  // for it.
  offInPreview?: true;
};

export type EmailPush = { title: string; body: string } | "from_email" | "caller" | "none";

export type EmailKind = {
  id: string;
  // How the kind is named in a list of emails: what it is, to whom.
  label: string;
  delivery: EmailDelivery;
  push: EmailPush;
  rewritable: boolean;
  placeholders: readonly string[];
  required?: readonly { key: string; why: string }[];
  sections?: readonly EmailSection[];
  // Opens "Hello {name},": every email to one person the platform writes to.
  greets: boolean;
  // Who the footer says it is from: the community, or the member who wrote it.
  from: "community" | "writer";
  // Ends with the community's sign-off. Not for text a person wrote whole,
  // which signs itself.
  signs: boolean;
  // For a transactional kind, why the footer says they got it; a kind with a
  // category says the category's own label.
  because?: "joining" | "address";
  subject: string;
  body: string;
};

const OBJECTION_HOLDER = ["task", "task_link"] as const;
const keepsTaskLink = [{ key: "task_link", why: "or they can't open the task" }] as const;
const keepsPageLink = [{ key: "page_link", why: "or they can't get to their own page" }] as const;

const KINDS = [
  // ── Credentials: never rewritable, never queued ──
  {
    id: "login_link",
    label: "Login link",
    delivery: "transactional",
    push: "none",
    rewritable: false,
    greets: false,
    signs: true,
    from: "community",
    because: "address",
    placeholders: ["community", "login_link"],
    required: [{ key: "login_link", why: "or nobody can log in" }],
    subject: "Your login link for {community}",
    body: `Click to log in to {community}:

[button: Log in]({login_link})

This link expires in 15 minutes and works once.`,
  },
  {
    id: "email_verification",
    label: "Confirm this address",
    delivery: "transactional",
    push: "none",
    rewritable: false,
    greets: false,
    signs: true,
    from: "community",
    because: "address",
    placeholders: ["community", "address", "verify_link"],
    required: [{ key: "verify_link", why: "or the address can't be confirmed" }],
    subject: "Confirm this email address",
    body: `Someone asked to make {address} the address {community} emails them at.

[button: Confirm this address]({verify_link})

The link works once and lasts a day. If you didn't ask for this, ignore it — the address stays exactly as it was.`,
  },

  // ── Tasks ──
  {
    id: "task_nomination",
    label: "Asked to take a task",
    delivery: "task_nomination",
    push: { title: "{nominator} thinks this is a fit for you", body: "{task}" },
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    placeholders: ["nominator", "task", "note", "response_window", "accept_link", "decline_link", "not_now_link"],
    required: [
      { key: "accept_link", why: "or they can't say yes from the email" },
      { key: "decline_link", why: "or they can't say no from the email" },
      { key: "not_now_link", why: "or they can't say not now from the email" },
    ],
    sections: [{ name: "note", when: "when whoever asked wrote something", needs: "note", only: ["note"] }],
    subject: `{nominator} thinks "{task}" is a fit for you`,
    body: `{nominator} thinks this is a fit for you: {task}

{#section note}
"{note}"
{/section}

A yes, no, or not-now are all fine — reply within {response_window}.

[button: Accept]({accept_link})

[Not for me]({decline_link})
[Not right now]({not_now_link})

No response by the deadline releases it back to Unclaimed automatically — no penalty either way.`,
  },
  {
    id: "nomination_reminder",
    label: "Reminder to answer about a task",
    delivery: "nomination_reminder",
    push: { title: "{nominator} is still waiting on your answer", body: "{task}" },
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    placeholders: ["nominator", "task", "dashboard_link"],
    subject: `Still waiting on your answer: "{task}"`,
    body: `{nominator} asked if you could take on {task}, and hasn't had an answer yet.

A yes, no, or not-now are all fine. You can answer from your dashboard, or from the first email.

[button: Answer on your dashboard]({dashboard_link})

If there is no answer by the deadline it goes back to Unclaimed automatically, no penalty either way.`,
  },
  {
    id: "task_confirmation_upcoming",
    label: "Still doing this task? (coming up)",
    delivery: "task_confirmation",
    push: { title: "A task needs your confirmation soon", body: "{task}" },
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    placeholders: ["task", "due_date", "task_link"],
    required: keepsTaskLink,
    subject: `"{task}" needs your confirmation by {due_date}`,
    body: `Your community asks holders of {task} to say, now and then, that they are still doing it. Yours is due on {due_date}.

One click on the task, "Still doing this", is all it takes:

[button: Open the task]({task_link})

If it isn't confirmed by then you stay on the task, but you stop having what it grants and it opens up for others.`,
  },
  {
    id: "task_confirmation_due",
    label: "Still doing this task? (due)",
    delivery: "task_confirmation",
    push: { title: "Please confirm you are still doing a task", body: "{task}" },
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    placeholders: ["task", "due_date", "task_link"],
    required: keepsTaskLink,
    subject: `Please confirm you are still doing "{task}"`,
    body: `Your confirmation for {task} was due on {due_date}.

One click on the task, "Still doing this", is all it takes:

[button: Open the task]({task_link})

If it isn't confirmed within a day you stay on the task, but you stop having what it grants and it opens up for others. You can still confirm after that, as long as nobody else has taken your place.`,
  },
  {
    id: "duty_waiting",
    label: "Something is waiting on a task you hold",
    delivery: "held_task_waiting",
    push: { title: "Something is waiting on a task you hold", body: "{task}: {waiting}" },
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    placeholders: ["task", "waiting", "list_link"],
    required: [{ key: "list_link", why: "or they can't get to what is waiting" }],
    subject: "{waiting} waiting: {task}",
    body: `You hold {task}, and something has come in for it: {waiting}.

[button: Open the list]({list_link})

This is one message for the whole list, however many more come in. You'll hear once more if they are left too long.`,
  },
  {
    id: "held_task_flagged",
    label: "A task you hold has been flagged",
    delivery: "held_task_waiting",
    push: { title: "A task you hold needs attention", body: "{task}: {reason}" },
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    placeholders: ["task", "reason", "task_link"],
    required: keepsTaskLink,
    subject: `"{task}" needs attention`,
    body: `{task}, which you hold, has been flagged:

{reason}.

[button: Open the task]({task_link})

The task's page shows what you can do about it. The flag goes away once it's dealt with.`,
  },
  {
    id: "backstop_hard_flag",
    label: "A critical task has no one on it",
    delivery: "backstop_hard_flag",
    push: { title: "A critical task has no one on it", body: "{task}" },
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    placeholders: ["task", "task_link"],
    required: keepsTaskLink,
    subject: "Critical task hard-flagged: {task}",
    body: `A critical task in your backstop scope has hard-flagged — no owner, past the point its deadline tolerates:

{task}

As this scope's backstop, getting it moving is yours: claim it yourself or find it an owner. It stays open and claimable by anyone until then.

[button: Open the task]({task_link})`,
  },

  // ── Concerns about a task holder (permissions overhaul plan §2.8) ──
  // The push says what the email's subject and first paragraph say. None says
  // who raised a concern.
  {
    id: "objection_round_opened",
    label: "An endorsement round has opened (to the scope)",
    delivery: "objection_round_opened",
    push: "from_email",
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    placeholders: OBJECTION_HOLDER,
    required: keepsTaskLink,
    subject: "An endorsement round has opened on {task}",
    body: `Members raised concerns about the work, so the community is being asked whether the holder is still backed. Anyone may put themselves forward until it closes.

[button: Open the task]({task_link})`,
  },
  {
    id: "objection_round_on_you",
    label: "An endorsement round has opened on your task",
    delivery: "objection_to_you",
    push: "from_email",
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    placeholders: OBJECTION_HOLDER,
    required: keepsTaskLink,
    subject: "An endorsement round has opened on a task you hold: {task}",
    body: `Members raised concerns about the work, so the community is being asked whether it still backs you. You keep the task and everything it grants until the round closes.

[button: Open the task]({task_link})`,
  },
  {
    id: "objection_round_endorsed",
    label: "The round closed: endorsed again",
    delivery: "objection_to_you",
    push: "from_email",
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    placeholders: OBJECTION_HOLDER,
    required: keepsTaskLink,
    subject: "The endorsement round on {task} has closed",
    body: `You were endorsed again, so you carry on with the task.

[button: Open the task]({task_link})`,
  },
  {
    id: "objection_round_not_endorsed",
    label: "The round closed: not endorsed",
    delivery: "objection_to_you",
    push: "from_email",
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    placeholders: OBJECTION_HOLDER,
    required: keepsTaskLink,
    subject: "The endorsement round on {task} has closed",
    body: `You were not endorsed this time, so you are now outgoing and the seat is open to the people the round endorsed.

[button: Open the task]({task_link})`,
  },
  {
    id: "objection_round_seated",
    label: "Seated by an endorsement round",
    delivery: "objection_to_you",
    push: "from_email",
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    placeholders: OBJECTION_HOLDER,
    required: keepsTaskLink,
    subject: "You have been seated on {task}",
    body: `The endorsement round on this task closed with enough endorsements for you.

[button: Open the task]({task_link})`,
  },
  {
    id: "objection_grants_paused",
    label: "Your grants are paused",
    delivery: "objection_to_you",
    push: "from_email",
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    placeholders: OBJECTION_HOLDER,
    required: keepsTaskLink,
    subject: "Your grants on {task} are paused",
    body: `A concern about conduct or safety is being looked into. You keep the task; what it grants is suspended until that is settled. Talk to whoever is handling it.

[button: Open the task]({task_link})`,
  },
  {
    id: "objection_grants_back_expired",
    label: "Your grants are back: the pause ran out",
    delivery: "objection_to_you",
    push: "from_email",
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    placeholders: OBJECTION_HOLDER,
    required: keepsTaskLink,
    subject: "Your grants on {task} are back",
    body: `The pause ran its course and has lifted by itself.

[button: Open the task]({task_link})`,
  },
  {
    id: "objection_grants_back_lifted",
    label: "Your grants are back: the pause was lifted",
    delivery: "objection_to_you",
    push: "from_email",
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    placeholders: OBJECTION_HOLDER,
    required: keepsTaskLink,
    subject: "Your grants on {task} are back",
    body: `The pause has been lifted.

[button: Open the task]({task_link})`,
  },
  {
    id: "objection_grants_back_settled",
    label: "Your grants are back: the concern was settled",
    delivery: "objection_to_you",
    push: "from_email",
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    placeholders: OBJECTION_HOLDER,
    required: keepsTaskLink,
    subject: "Your grants on {task} are back",
    body: `The concern has been settled.

[button: Open the task]({task_link})`,
  },
  {
    id: "objection_to_handle",
    label: "A concern needs you (to its handlers)",
    delivery: "objection_to_handle",
    push: "from_email",
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    placeholders: OBJECTION_HOLDER,
    required: keepsTaskLink,
    subject: "A concern about a task holder needs you",
    body: `Raised about a holder of {task}. Open it to see it; it is shown only to the people handling it.

[button: Open the task]({task_link})`,
  },
  {
    id: "objection_pause_lifted",
    label: "A pause has lifted (to its handlers)",
    delivery: "objection_to_handle",
    push: "from_email",
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    placeholders: OBJECTION_HOLDER,
    required: keepsTaskLink,
    subject: "A pause on a task holder's grants has lifted",
    body: `The pause on a holder of {task} reached the community's limit and lifted by itself. The concern is still open.

[button: Open the task]({task_link})`,
  },
  {
    id: "objection_pause_expiring",
    label: "A pause is about to expire (to its handlers)",
    delivery: "objection_to_handle",
    push: "from_email",
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    placeholders: [...OBJECTION_HOLDER, "pause_end"],
    required: keepsTaskLink,
    subject: "A pause on a task holder's grants is about to expire",
    body: `The pause on a holder of {task} lifts by itself on {pause_end}. Settle the concern before then, or it carries on without the pause.

[button: Open the task]({task_link})`,
  },

  // ── Members ──
  {
    id: "support_request",
    label: "Asked to vouch for someone",
    delivery: "support_request",
    push: { title: "{asker} asked you to vouch for someone", body: "Someone has asked to join {community}. Open this to say if you know them." },
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    placeholders: ["asker", "community", "support_link"],
    required: [{ key: "support_link", why: "or they can't vouch" }],
    subject: "{asker} asked you to vouch for someone joining {community}",
    body: `{asker} has asked you to support someone's request to join {community}.

If you know them, or you'd expect them to fit, this is all it takes:

[button: Support them]({support_link})

You'll be asked to say how you know them. Nothing about this is broadcast. If you don't know them, you can ignore this — nothing happens to them either way, they just carry on with the process they're already in.`,
  },
  {
    id: "accompanier_named",
    label: "Someone will accompany you",
    delivery: "accompanier_named",
    push: { title: "{accompanier} is accompanying you", body: "They have taken on welcoming you to {community}." },
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    placeholders: ["name", "community", "accompanier", "dashboard_link"],
    subject: "{accompanier} will accompany you in {community}",
    body: `{accompanier} has taken on accompanying you in {community}: someone you can ask questions of and check in with while you find your feet.

You can see who they are on your dashboard, ask for someone else if it isn't a good fit, and choose whether they can see a little more about you, such as your working style. By default they can't.

[button: Open your dashboard]({dashboard_link})`,
  },
  {
    id: "event_opened",
    label: "An event is open",
    delivery: "new_event",
    push: { title: "{event} is open", body: "Are you coming{event_dates}? Say so, and pick something to do." },
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    placeholders: ["community", "event", "event_dates", "event_link"],
    required: [{ key: "event_link", why: "or they can't say whether they're coming" }],
    subject: "{event} is open in {community}",
    body: `{event}{event_dates} is now open in {community}.

Let everyone know whether you're coming, and pick something to do while there's plenty to choose from:

[button: See the event]({event_link})`,
  },
  // What a member writes (C1 brings the composer): the subject and text arrive
  // written, and the kind adds only its frame.
  {
    id: "member_message",
    label: "A message from a member",
    delivery: ["targeted_message", "community_announcement"],
    push: "caller",
    rewritable: false,
    greets: false,
    signs: false,
    from: "writer",
    placeholders: ["writer", "subject", "message"],
    // The writer's own words, already merged for this person. Who wrote it is
    // the footer's to say ("Written by Sam for Peach Please"), so the text
    // doesn't open with it any more (community-voice plan §5.2, step C1).
    subject: "{subject}",
    body: "{message}",
  },
  {
    id: "member_invite",
    label: "An invitation for someone the community knows",
    delivery: "transactional",
    push: "none",
    rewritable: false,
    greets: false,
    signs: false,
    from: "community",
    placeholders: ["subject", "message"],
    subject: "{subject}",
    body: "{message}",
  },

  // ── Joining: to someone not yet a member, so always sent ──
  {
    id: "admission_received",
    label: "We have your application",
    delivery: "transactional",
    push: "none",
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    because: "joining",
    placeholders: ["name", "community", "page_link"],
    required: keepsPageLink,
    subject: "We have your application to {community}",
    body: `{community} has your request to join. You don't need to do anything now unless the page below says so.

This page is yours — it shows where things are, and what happens next:

[button: Open your page]({page_link})

Please keep its link to yourself; anyone who has it can see your progress.`,
  },
  {
    id: "admission_accepted",
    label: "You're in",
    delivery: "transactional",
    push: "none",
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    because: "joining",
    placeholders: ["name", "community", "page_link", "login_link"],
    required: keepsPageLink,
    sections: [
      {
        name: "sign_in_service",
        when: "when the community has its own sign-in service, which invites them separately",
        needs: "login_link",
        offInPreview: true,
      },
      { name: "login_link", when: "when they log in with a link sent to their address", needs: "login_link" },
      { name: "accompaniment", when: "when the community names someone to accompany new members" },
    ],
    subject: "You're in — welcome to {community}",
    body: `You've been accepted into {community}.

{#section sign_in_service}
You'll get a separate email from the community's sign-in service, asking you to set up how you sign in. Do that first, then come back here:

[button: Sign in]({login_link})
{/section}

{#section login_link}
To sign in, request a login link with this email address:

[button: Request a login link]({login_link})
{/section}

{#section accompaniment}
Someone from {community} will be named to accompany you: a person you can ask questions of and check in with while you find your feet. You'll see who it is on your dashboard, and you'll get an email when it's settled. If it isn't a good fit, you can ask for someone else there, and nobody will mind.
{/section}

Your progress page, if you want to look back at it: [open your page]({page_link})`,
  },
  {
    id: "interview_invited",
    label: "Choose times for your interview",
    delivery: "transactional",
    push: "none",
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    because: "joining",
    placeholders: ["name", "community", "page_link", "info_note", "info_page_link"],
    required: keepsPageLink,
    // On when the community has set a page for people about to be interviewed
    // (Settings → Voice → Sender and contact; plan §6, "before your interview").
    sections: [
      {
        name: "before_interview",
        when: "when a page for before the interview is set under Sender and contact",
        needs: "info_page_link",
        only: ["info_note", "info_page_link"],
      },
    ],
    subject: "Choose times for your {term.interview} with {community}",
    body: `{community} would like to talk with you. Please paint the times you're free on your page — nobody sees anyone else's times until one is confirmed.

[button: Say when you're free]({page_link})

Once a time suits you and the people who'll be on the call, we'll confirm it and tell you.

{#section before_interview}
{info_note}

[button: Open the page]({info_page_link})
{/section}`,
  },
  {
    id: "interview_confirmed",
    label: "Your interview is booked",
    delivery: "transactional",
    push: "none",
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    because: "joining",
    placeholders: ["name", "community", "when", "companions", "page_link"],
    required: keepsPageLink,
    sections: [{ name: "companions", when: "when they asked others to come with them", needs: "companions", only: ["companions"] }],
    subject: "Your {term.interview} with {community} is booked",
    body: `Your {term.interview} with {community} is booked for {when}.

{#section companions}
{companions} will be there too, as you asked.
{/section}

Your page, in case you need it:

[button: Open your page]({page_link})`,
  },
  {
    id: "asked_for_more",
    label: "We'd like to know a little more",
    delivery: "transactional",
    push: "none",
    rewritable: true,
    greets: true,
    signs: true,
    from: "community",
    because: "joining",
    placeholders: ["name", "community", "wanted", "page_link"],
    required: keepsPageLink,
    subject: "{community} would like to know a little more",
    body: `Before {community} goes any further, it would like {wanted} from you.

Your page says what to do, and lets you do it:

[button: Open your page]({page_link})

You can stop at any time, without giving a reason.`,
  },
  {
    // The community's word to someone it declined (community-voice plan §5.2):
    // written by whoever tells them, starting from the rejection template, and
    // signed by the community, so it never comes from someone's own mailbox.
    id: "admission_declined",
    label: "Not this time",
    delivery: "transactional",
    push: "none",
    rewritable: false,
    greets: false,
    signs: true,
    from: "community",
    because: "joining",
    placeholders: ["subject", "message"],
    subject: "{subject}",
    body: "{message}",
  },
] as const satisfies readonly EmailKind[];

export type EmailKindId = (typeof KINDS)[number]["id"];

export const EMAIL_KINDS: readonly EmailKind[] = KINDS;

const BY_ID = new Map<string, EmailKind>(KINDS.map((k) => [k.id, k]));

export function getEmailKind(id: EmailKindId): EmailKind {
  return BY_ID.get(id)!;
}

/** The kind's fields, as src/lib/content/fields.ts names them. The push's exist only when it has words of its own. */
export function emailFieldKeys(id: EmailKindId) {
  return {
    subject: `email.${id}.subject`,
    body: `email.${id}.body`,
    pushTitle: `email.${id}.push_title`,
    pushBody: `email.${id}.push_body`,
  } as const;
}

/** What a kind says: the text of its email, and of its push when that has words of its own. */
export type EmailWording = { subject: string; body: string; pushTitle?: string; pushBody?: string };

/** The platform's own wording of a kind, which is what goes out until a community publishes its own. */
export function defaultEmailWording(id: EmailKindId): EmailWording {
  const { subject, body, push } = getEmailKind(id);
  return { subject, body, ...(typeof push === "object" ? { pushTitle: push.title, pushBody: push.body } : {}) };
}

export function isEmailKindId(id: string): id is EmailKindId {
  return BY_ID.has(id);
}
