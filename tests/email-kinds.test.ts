import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getField, fieldDeclarationProblems, type FieldKey } from "@/lib/content/fields";
import { checkContent } from "@/lib/content";
import { getCategory } from "@/lib/notifications/catalogue";
import { EMAIL_KINDS, emailFieldKeys, type EmailKindId } from "@/lib/email/kinds";
import { footerLines, frameEmail, renderEmail, renderPush } from "@/lib/email/render";

// docs/plans/community-voice-plan.md §4.1 and §3.6, step E1: every email the
// platform writes is a kind in the registry, sent inside one frame.
//
// tests/fixtures/emails.json is every email as it is sent, whole: subject and
// text, frame included. Changing any email's wording changes that file, so the
// change is a diff someone reviews. Regenerate it on purpose, on the host (the
// test needs no database, and scripts/test.sh doesn't pass the variable in):
//   UPDATE_EMAIL_FIXTURES=1 npx vitest run tests/email-kinds.test.ts
// (The move onto the registry itself was proved word for word against what the
// old send functions produced: see the first E1 commit.)

const FIXTURE = path.join(process.cwd(), "tests/fixtures/emails.json");
const UPDATE = process.env.UPDATE_EMAIL_FIXTURES === "1";
const recorded: Record<string, { subject: string; text: string }> = existsSync(FIXTURE) ? JSON.parse(readFileSync(FIXTURE, "utf8")) : {};
const fresh: Record<string, { subject: string; text: string }> = {};
const BASE = "https://example.org";

const L = (s: string) => `https://example.org/${s}`;
const fun = { name: "Dana", community: "Peach Please", page_link: L("admission/1") };
const nom = { nominator: "Sam", task: "Kitchen lead", note: "", response_window: "3 days", accept_link: L("a"), decline_link: L("d"), not_now_link: L("n") };
const objection = { task: "Kitchen lead", task_link: L("tasks/1") };

type Case = [kind: EmailKindId, values: Record<string, string>, sections?: string[]];

const CASES: Record<string, Case> = {
  magic_link: ["login_link", { login_link: L("login/verify?t=1") }],
  email_verification: ["email_verification", { address: "dana@example.org", verify_link: L("profile/contact?verify=1") }],
  task_nomination: ["task_nomination", nom],
  "task_nomination+message": ["task_nomination", { ...nom, note: "You'd be great at this" }, ["note"]],
  "task_nomination+1day": ["task_nomination", { ...nom, response_window: "1 day" }],
  nomination_reminder: ["nomination_reminder", { nominator: "Sam", task: "Kitchen lead", dashboard_link: L("dashboard") }],
  task_confirmation_upcoming: ["task_confirmation_upcoming", { task: "Kitchen lead", due_date: "12 January", task_link: L("tasks/1") }],
  task_confirmation_due: ["task_confirmation_due", { task: "Kitchen lead", due_date: "12 January", task_link: L("tasks/1") }],
  duty_waiting: ["duty_waiting", { task: "Kitchen lead", waiting: "1 kitchen suggestion", list_link: L("kitchen") }],
  held_task_flagged: ["held_task_flagged", { ...objection, reason: "3 kitchen suggestions not looked at, the oldest for 7 days" }],
  backstop_hard_flag: ["backstop_hard_flag", objection],
  support_request: ["support_request", { asker: "Sam", community: "Peach Please", support_link: L("support/1") }],
  accompanier_named: ["accompanier_named", { name: "Dana", community: "Peach Please", accompanier: "Sam", dashboard_link: L("dashboard") }],
  event_opened: ["event_opened", { community: "Peach Please", event: "Summer camp", event_dates: " (12–14 June)", event_link: L("getting-started/event/1") }],
  "event_opened+nodates": ["event_opened", { community: "Peach Please", event: "Summer camp", event_dates: "", event_link: L("getting-started/event/1") }],
  admission_received: ["admission_received", fun],
  admission_accepted: ["admission_accepted", { ...fun, login_link: L("login") }, ["login_link"]],
  "admission_accepted+invited+accompaniment": ["admission_accepted", { ...fun, login_link: L("login") }, ["sign_in_service", "accompaniment"]],
  interview_invited: ["interview_invited", fun],
  admission_declined: [
    "admission_declined",
    { subject: "About joining Peach Please", message: "Hello Dana,\n\nNot this time, and thank you." },
  ],
  "interview_invited+before": [
    "interview_invited",
    { ...fun, info_note: "Before your interview, this may help:", info_page_link: "/info/before-your-interview" },
    ["before_interview"],
  ],
  interview_confirmed: ["interview_confirmed", { ...fun, when: "Tuesday 12 January, 18:00", companions: "" }],
  "interview_confirmed+companions": ["interview_confirmed", { ...fun, when: "Tuesday 12 January, 18:00", companions: "Ana and Bo" }, ["companions"]],
  "asked_for_more+application": ["asked_for_more", { ...fun, wanted: "an application" }],
  "asked_for_more+both": ["asked_for_more", { ...fun, wanted: "an application and an interview" }],
  member_message: ["member_message", { writer: "Sam", subject: "Bring a jumper", message: "It gets cold.\n\nSee you there." }],
  member_invite: ["member_invite", { subject: "Join us", message: "Hello Dana,\n\nHere: https://example.org/x" }],
  objection_round_opened: ["objection_round_opened", objection],
  objection_round_on_you: ["objection_round_on_you", objection],
  objection_round_endorsed: ["objection_round_endorsed", objection],
  objection_round_not_endorsed: ["objection_round_not_endorsed", objection],
  objection_round_seated: ["objection_round_seated", objection],
  objection_grants_paused: ["objection_grants_paused", objection],
  objection_grants_back_expired: ["objection_grants_back_expired", objection],
  objection_grants_back_lifted: ["objection_grants_back_lifted", objection],
  objection_grants_back_settled: ["objection_grants_back_settled", objection],
  objection_to_handle: ["objection_to_handle", objection],
  objection_pause_lifted: ["objection_pause_lifted", objection],
  objection_pause_expiring: ["objection_pause_expiring", { ...objection, pause_end: "2027-01-12" }],
};

/** An email as sendEmailOfKind sends it, for a community with no signature or contact line set. */
function whole(kind: EmailKindId, values: Record<string, string>, sections?: string[]) {
  const { subject, text: body } = renderEmail(kind, { community: "Peach Please", ...values }, { sections, baseUrl: BASE });
  const text = frameEmail(kind, body, {
    communityName: "Peach Please",
    name: "Dana",
    writer: values.writer,
    category: kind === "member_message" ? "community_announcement" : undefined,
    baseUrl: BASE,
  });
  return { subject, text };
}

describe("every email, whole", () => {
  it("covers every kind", () => {
    const used = new Set(Object.values(CASES).map(([k]) => k));
    expect(EMAIL_KINDS.map((k) => k.id).filter((id) => !used.has(id as EmailKindId))).toEqual([]);
  });

  for (const [name, [kind, values, sections]] of Object.entries(CASES)) {
    it(`says what tests/fixtures/emails.json says: ${name}`, () => {
      fresh[name] = whole(kind, values, sections);
      if (!UPDATE) expect(fresh[name]).toEqual(recorded[name]);
    });
  }

  it("has nothing in the fixture that isn't an email", () => {
    if (UPDATE) {
      mkdirSync(path.dirname(FIXTURE), { recursive: true });
      writeFileSync(FIXTURE, JSON.stringify(fresh, null, 2) + "\n");
      return;
    }
    expect(Object.keys(recorded).sort()).toEqual(Object.keys(CASES).sort());
  });
});

describe("the frame", () => {
  const frame = { communityName: "Peach Please", baseUrl: BASE };

  it("greets by name, signs off as the community, and says who sent it and why", () => {
    const text = frameEmail("accompanier_named", "Body.", { ...frame, name: "Dana" });
    expect(text.startsWith("Hello Dana,\n\nBody.\n\n— Peach Please\n\n-- \nSent by Peach Please.")).toBe(true);
    expect(text).toContain("You get these because: Someone starts accompanying you");
    expect(text).toContain("https://example.org/profile/notifications");
  });

  it("uses the community's own signature and contact line", () => {
    const text = frameEmail("event_opened", "Body.", { ...frame, name: "Dana", signature: "With love, the Peaches", contactLine: "Questions? Reply to this email." });
    expect(text).toContain("\n\nWith love, the Peaches\n\n-- \n");
    expect(text.endsWith("Questions? Reply to this email.")).toBe(true);
  });

  it("says why an email that can't be turned off can't", () => {
    expect(footerLines("task_nomination", frame)[1]).toMatch(/can't be turned off/);
  });

  it("tells someone joining why they get it, and a credential where it came from", () => {
    expect(footerLines("admission_received", frame)).toEqual(["Sent by Peach Please. You get this because you asked to join Peach Please."]);
    expect(footerLines("login_link", frame)[0]).toMatch(/someone asked for it with this address/);
  });

  it("doesn't greet on a credential, and leaves a person's own text unsigned", () => {
    expect(frameEmail("login_link", "Body.", frame).startsWith("Body.")).toBe(true);
    const invite = frameEmail("member_invite", "Hello Dana,\n\nSam", frame);
    expect(invite).not.toContain("— Peach Please");
    const message = frameEmail("member_message", "From Sam:\n\nHi", { ...frame, writer: "Sam", category: "targeted_message" });
    expect(message).toContain("Written by Sam for Peach Please.");
    expect(message).not.toContain("— Peach Please");
  });

  it("greets without a name when there is none", () => {
    expect(frameEmail("backstop_hard_flag", "Body.", frame).startsWith("Hello,\n\nBody.")).toBe(true);
  });
});

describe("the registry", () => {
  it("declares fields that check out, with defaults that parse", () => {
    for (const k of EMAIL_KINDS) {
      const keys = emailFieldKeys(k.id as EmailKindId);
      for (const key of [keys.subject, keys.body] as FieldKey[]) {
        expect(fieldDeclarationProblems(getField(key))).toEqual([]);
      }
      if (typeof k.push === "object") {
        for (const [key, text] of [[keys.pushTitle, k.push.title], [keys.pushBody, k.push.body]] as [FieldKey, string][]) {
          expect(fieldDeclarationProblems(getField(key))).toEqual([]);
          expect(() => checkContent(key, text)).not.toThrow();
        }
      }
      expect(() => checkContent(keys.subject as FieldKey, k.subject)).not.toThrow();
      expect(() => checkContent(keys.body as FieldKey, k.body)).not.toThrow();
    }
  });

  it("names a real notification category for every kind that isn't transactional", () => {
    for (const k of EMAIL_KINDS) {
      if (k.delivery === "transactional") continue;
      const categories: readonly string[] = typeof k.delivery === "string" ? [k.delivery] : k.delivery;
      for (const c of categories) expect(getCategory(c), `${k.id}: ${c}`).toBeDefined();
    }
  });

  it("never lets a community rewrite the credentials", () => {
    const fixed = EMAIL_KINDS.filter((k) => !k.rewritable).map((k) => k.id);
    expect(fixed).toEqual(expect.arrayContaining(["login_link", "email_verification"]));
  });

  it("has unique ids, and no push on a transactional email", () => {
    const ids = EMAIL_KINDS.map((k) => k.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const k of EMAIL_KINDS) if (k.delivery === "transactional") expect(k.push, k.id).toBe("none");
  });

  it("gives a push from the email its subject and first paragraph", () => {
    const push = renderPush("objection_grants_paused", objection)!;
    expect(push.title).toBe("Your grants on Kitchen lead are paused");
    expect(push.body).toMatch(/^A concern about conduct or safety/);
    expect(push.body).not.toContain("https://");
  });

  it("says in a push with its own words what the senders always said", () => {
    const pushes = Object.fromEntries(
      Object.entries(CASES).flatMap(([name, [kind, values]]) => {
        const own = typeof EMAIL_KINDS.find((k) => k.id === kind)!.push === "object";
        return own ? [[name, Object.values(renderPush(kind, { community: "Peach Please", ...values })!)]] : [];
      }),
    );
    expect(pushes).toMatchObject({
      task_nomination: ["Sam thinks this is a fit for you", "Kitchen lead"],
      nomination_reminder: ["Sam is still waiting on your answer", "Kitchen lead"],
      task_confirmation_upcoming: ["A task needs your confirmation soon", "Kitchen lead"],
      task_confirmation_due: ["Please confirm you are still doing a task", "Kitchen lead"],
      duty_waiting: ["Something is waiting on a task you hold", "Kitchen lead: 1 kitchen suggestion"],
      held_task_flagged: ["A task you hold needs attention", "Kitchen lead: 3 kitchen suggestions not looked at, the oldest for 7 days"],
      backstop_hard_flag: ["A critical task has no one on it", "Kitchen lead"],
      support_request: ["Sam asked you to vouch for someone", "Someone has asked to join Peach Please. Open this to say if you know them."],
      accompanier_named: ["Sam is accompanying you", "They have taken on welcoming you to Peach Please."],
      event_opened: ["Summer camp is open", "Are you coming (12–14 June)? Say so, and pick something to do."],
      "event_opened+nodates": ["Summer camp is open", "Are you coming? Say so, and pick something to do."],
    });
    expect(renderPush("login_link", { login_link: "x" })).toBeNull();
    expect(renderPush("member_message", { writer: "Sam", subject: "x", message: "y" })).toBeNull();
  });
});

describe("links in the text", () => {
  it("make a path on this site into its full address, as an email needs", () => {
    const { text } = renderEmail("backstop_hard_flag", { task: "Kitchen lead", task_link: "/tasks/1" }, { baseUrl: "https://example.org/" });
    expect(text.endsWith("\n\nOpen the task: https://example.org/tasks/1")).toBe(true);
  });

  it("leave a text value alone even when it looks like a path", () => {
    const { text } = renderEmail("member_message", { writer: "Sam", subject: "x", message: "/tasks/1" }, { baseUrl: "https://example.org" });
    expect(text).toBe("/tasks/1");
  });
});
