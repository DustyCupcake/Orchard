// The things Orchard can tell a member about, and how each one defaults.
//
// This is code, not data: a category is added by editing this list, and the
// database stores only what a member *changed* (src/db/schema/notification-
// preference.ts). Mandatory transactional mail (a login link, an address
// verification, an admission decision) is deliberately not here: there is
// nothing to choose about those. See docs/plans/push-notifications-plan.md
// (D4, D5, §5).
//
// The in-app Dashboard always shows everything and is not a channel: it is the
// page every push points at, which is what lets a push be a doorbell and not a
// feed.

export const CHANNELS = ["push", "email"] as const;
export type Channel = (typeof CHANNELS)[number];

export const GROUPS = [
  { key: "asked", label: "Asked of you" },
  { key: "soon", label: "Coming up" },
  { key: "messages", label: "Messages and news" },
  { key: "rounds", label: "Questions to answer" },
  { key: "duty", label: "Holding a duty" },
  { key: "recruitment", label: "Recruitment" },
] as const;
export type GroupKey = (typeof GROUPS)[number]["key"];

export type Category = {
  key: string;
  group: GroupKey;
  label: string;
  // One line, shown under the label in the matrix.
  description: string;
  defaults: Record<Channel, boolean>;
  // `generic` categories never show what they are about on a lock screen, and
  // a member cannot turn that off: they touch conflict, access or interview
  // surfaces, where a lock screen is the wrong place to learn anything.
  lockScreen: "specific" | "generic";
  // Email for this category is sent whatever the member's email switch says,
  // and the matrix shows it as fixed. For a thing with a reply window running
  // against the person: a nomination releases the task if nobody answers, and
  // the email carries the one-tap answers.
  emailRequired?: boolean;
  // There is no email for this category: it exists only as a push (a reminder
  // that would be noise as a second inbox item). The matrix shows no email
  // box for it, and it is never emailed whatever the member's switch says.
  noEmail?: boolean;
};

// `const` so CategoryKey is the union of these literals and a typo in a
// notify() call is a compile error.
function defineCategories<const T extends readonly Category[]>(list: T): T {
  return list;
}

const DEFINED = defineCategories([
  {
    key: "task_nomination",
    group: "asked",
    label: "Someone asks you to take a task",
    description: "A coordinator or a holder thinks a task is a fit for you. You have a few days to answer.",
    defaults: { push: true, email: true },
    lockScreen: "specific",
    emailRequired: true,
  },
  {
    key: "nomination_reminder",
    group: "asked",
    label: "A reminder that a task nomination is waiting",
    description: "Halfway through the days you have to answer, if you haven't yet.",
    defaults: { push: true, email: true },
    lockScreen: "specific",
  },
  {
    key: "join_request",
    group: "asked",
    label: "Someone asks to join a task you can approve",
    description: "A request to join a task you hold, or one in a branch you coordinate.",
    defaults: { push: true, email: false },
    lockScreen: "specific",
    noEmail: true,
  },
  {
    key: "tier_request",
    group: "duty",
    label: "Someone asks for a tier you can confirm",
    description: "You are in that tier, or an Admin. Off by default, since several people may be asked at once.",
    defaults: { push: false, email: false },
    lockScreen: "specific",
    noEmail: true,
  },
  {
    key: "shift_starting_soon",
    group: "soon",
    label: "A shift you signed up for is about to start",
    description: "About an hour before it starts.",
    defaults: { push: true, email: false },
    lockScreen: "specific",
    noEmail: true,
  },
  {
    key: "support_request",
    group: "asked",
    label: "Someone asks you to vouch for a person joining",
    description:
      "A member asks if you know someone who has asked to join. You are always emailed about this one too, because the link to answer is in it. It never says who the person is.",
    defaults: { push: true, email: true },
    lockScreen: "specific",
    emailRequired: true,
  },
  {
    key: "task_changed",
    // "asked": it invites a response (push back), and that puts it in the
    // thin default and the "just the essentials" preset.
    group: "asked",
    label: "Someone changes a task you hold",
    description:
      "A curator or admin adds or removes what a task grants, or changes its branch, placement, openness, requirements or dependencies. One message per change, so you can push back if it doesn't look right.",
    defaults: { push: true, email: false },
    lockScreen: "specific",
    noEmail: true,
  },
  {
    key: "agent_task_authoring",
    group: "messages",
    label: "An agent connection of yours can now create and change tasks",
    description:
      "Sent once, to a member whose connected agent could already write in Tasks, when agents learned to create and change tasks: it can now do so wherever you could in Orchard. Nothing was paused; you can edit or revoke the connection on your profile.",
    // Email only by default: push is kept thin (only what is asked of you rings a
    // phone), and this is a one-time notice, not a request.
    defaults: { push: false, email: true },
    lockScreen: "specific",
  },
  {
    key: "input_round_open",
    group: "rounds",
    label: "A round of questions opens",
    description: "The week's queued questions go out together. Everyone gets this one, so it is off until you ask for it.",
    defaults: { push: false, email: false },
    lockScreen: "specific",
    noEmail: true,
  },
  {
    key: "input_round_closing",
    group: "rounds",
    label: "A round of questions is about to close, and you haven't answered",
    description:
      "Within a day of the next round replacing this one, if you haven't answered any of its questions. Answering is always optional; this is only a nudge.",
    defaults: { push: false, email: false },
    lockScreen: "specific",
    noEmail: true,
  },
  {
    key: "new_event",
    group: "messages",
    label: "A new event opens",
    description:
      "So you can say whether you're coming and pick something to do. It goes to everyone, so your phone only rings for it if you ask.",
    defaults: { push: false, email: true },
    lockScreen: "specific",
  },
  {
    key: "application_received",
    group: "recruitment",
    label: "A new application comes in",
    description:
      "You are subscribed to recruitment alerts, or you hold a recruitment task. It says only that one is waiting, never who from.",
    defaults: { push: true, email: false },
    lockScreen: "specific",
    noEmail: true,
  },
  {
    key: "accompanier_named",
    group: "messages",
    label: "Someone starts accompanying you",
    description: "A new member is told who has taken on welcoming them.",
    defaults: { push: false, email: true },
    lockScreen: "specific",
  },
  {
    key: "targeted_message",
    group: "messages",
    label: "A message to a group you are in",
    description: "Sent to a branch, a task's holders, an event roster or an arrival window.",
    defaults: { push: false, email: true },
    lockScreen: "specific",
  },
  {
    key: "community_announcement",
    group: "messages",
    label: "A community announcement",
    description: "Sent to everyone.",
    defaults: { push: false, email: true },
    lockScreen: "specific",
  },
  {
    key: "task_confirmation",
    group: "duty",
    label: "A task you hold needs you to confirm you are still doing it",
    description:
      "A month before it is due, and again on the day, for a task your community asked holders to confirm. Miss it and you stay on the task but lose what it grants, and it reopens for others.",
    defaults: { push: false, email: true },
    lockScreen: "specific",
  },
  {
    key: "objection_to_you",
    group: "duty",
    label: "A concern about a task you hold is acted on",
    description:
      "An endorsement round opens or closes on a task you hold because of concerns about the work, or your grants on a task are paused while a concern about conduct is looked into. It never says who raised it.",
    defaults: { push: false, email: true },
    lockScreen: "generic",
  },
  {
    key: "objection_round_opened",
    group: "duty",
    label: "An endorsement round opens on a task you coordinate or curate",
    description:
      "Members raised concerns about a task holder's work, so the community is asked whether they are still backed. It says only which task, never who raised a concern.",
    defaults: { push: false, email: true },
    lockScreen: "generic",
  },
  {
    key: "objection_to_handle",
    group: "duty",
    label: "A concern about a task holder reaches you",
    description:
      "You are on the conflict team, the mediation body or Admins, and someone raised a conduct or safety concern about a task holder. It says only which task; the details are on a page only you can open.",
    defaults: { push: false, email: true },
    lockScreen: "generic",
  },
  {
    key: "backstop_hard_flag",
    group: "duty",
    label: "A critical task nobody has claimed",
    description: "You are the backstop, and a critical task has run out of time without a holder.",
    defaults: { push: false, email: true },
    lockScreen: "specific",
  },
] as const);

export type CategoryKey = (typeof DEFINED)[number]["key"];

// Typed as the wider `Category` so optional fields (`emailRequired`) can be read
// off any entry; the literal keys above are what CategoryKey is made from.
export const CATEGORIES: readonly Category[] = DEFINED;

const BY_KEY = new Map<string, Category>(CATEGORIES.map((c) => [c.key, c]));

export function getCategory(key: string): Category | undefined {
  return BY_KEY.get(key);
}

export function isCategoryKey(key: string): key is CategoryKey {
  return BY_KEY.has(key);
}

// Shortcuts for "ring me for...". They set the push column only: which things
// ring a phone is the question a member has just opened this page to answer,
// and email already has its own switch.
export type PushPreset = { key: string; label: string; groups: readonly GroupKey[] };

export const PUSH_PRESETS: readonly PushPreset[] = [
  // What a member who touches nothing already gets.
  { key: "essentials", label: "Just the essentials", groups: ["asked", "soon", "recruitment"] },
  { key: "messages", label: "Plus messages", groups: ["asked", "soon", "recruitment", "messages", "rounds"] },
  { key: "everything", label: "Everything", groups: GROUPS.map((g) => g.key) },
  { key: "nothing", label: "Nothing", groups: [] },
];

export function getPushPreset(key: string): PushPreset | undefined {
  return PUSH_PRESETS.find((p) => p.key === key);
}
