import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getField, fieldDeclarationProblems, type FieldKey } from "@/lib/content/fields";
import { checkContent } from "@/lib/content";
import { getCategory } from "@/lib/notifications/catalogue";
import { EMAIL_KINDS, emailFieldKeys, type EmailKindId } from "@/lib/email/kinds";
import { renderEmail } from "@/lib/email/render";

// docs/plans/community-voice-plan.md §4.1, step E1: every email the platform
// writes is a kind in the registry, and moving them there changed no word.
// tests/fixtures/emails-before-e1.json is what each send function produced
// before the move (recorded by calling them, with these same values).

const before: Record<string, { subject: string; text: string }> = JSON.parse(
  readFileSync(path.join(process.cwd(), "tests/fixtures/emails-before-e1.json"), "utf8"),
);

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
  backstop_hard_flag: ["backstop_hard_flag", objection],
  support_request: ["support_request", { asker: "Sam", community: "Peach Please", support_link: L("support/1") }],
  accompanier_named: ["accompanier_named", { name: "Dana", community: "Peach Please", accompanier: "Sam", dashboard_link: L("dashboard") }],
  event_opened: ["event_opened", { community: "Peach Please", event: "Summer camp", event_dates: " (12–14 June)", event_link: L("getting-started/event/1") }],
  "event_opened+nodates": ["event_opened", { community: "Peach Please", event: "Summer camp", event_dates: "", event_link: L("getting-started/event/1") }],
  admission_received: ["admission_received", fun],
  admission_accepted: ["admission_accepted", { ...fun, login_link: L("login") }, ["login_link"]],
  "admission_accepted+invited+accompaniment": ["admission_accepted", { ...fun, login_link: L("login") }, ["sign_in_service", "accompaniment"]],
  interview_invited: ["interview_invited", fun],
  interview_confirmed: ["interview_confirmed", { ...fun, when: "Tuesday 12 January, 18:00", companions: "" }],
  "interview_confirmed+companions": ["interview_confirmed", { ...fun, when: "Tuesday 12 January, 18:00", companions: "Ana and Bo" }, ["companions"]],
  "asked_for_more+application": ["asked_for_more", { ...fun, wanted: "an application" }],
  "asked_for_more+both": ["asked_for_more", { ...fun, wanted: "an application and a conversation" }],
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

describe("moving the emails onto the registry", () => {
  it("covers every email recorded before the move, and every kind", () => {
    expect(Object.keys(CASES).sort()).toEqual(Object.keys(before).sort());
    const used = new Set(Object.values(CASES).map(([k]) => k));
    expect(EMAIL_KINDS.map((k) => k.id).filter((id) => !used.has(id as EmailKindId))).toEqual([]);
  });

  for (const [name, [kind, values, sections]] of Object.entries(CASES)) {
    it(`says exactly what it said before: ${name}`, () => {
      const { subject, text } = renderEmail(kind, values, { sections });
      expect({ subject, text }).toEqual(before[name]);
    });
  }
});

describe("the registry", () => {
  it("declares fields that check out, with defaults that parse", () => {
    for (const k of EMAIL_KINDS) {
      const keys = emailFieldKeys(k.id as EmailKindId);
      for (const key of [keys.subject, keys.body] as FieldKey[]) {
        expect(fieldDeclarationProblems(getField(key))).toEqual([]);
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
    const r = renderEmail("objection_grants_paused", objection);
    expect(r.subject).toBe("Your grants on Kitchen lead are paused");
    expect(r.lead).toMatch(/^A concern about conduct or safety/);
    expect(r.lead).not.toContain("https://");
  });
});

describe("links in the text", () => {
  it("make a path on this site into its full address, as an email needs", () => {
    const { text } = renderEmail("backstop_hard_flag", { task: "Kitchen lead", task_link: "/tasks/1" }, { baseUrl: "https://example.org/" });
    expect(text.endsWith("\n\nhttps://example.org/tasks/1")).toBe(true);
  });

  it("leave a text value alone even when it looks like a path", () => {
    const { text } = renderEmail("member_message", { writer: "Sam", subject: "x", message: "/tasks/1" }, { baseUrl: "https://example.org" });
    expect(text).toBe("From Sam:\n\n/tasks/1");
  });
});
