import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/db";
import { memberIdentity } from "@/db/schema";
import { createFixtures, resetDatabase } from "./helpers";
import { resetFeedbackRateLimit, submitSiteFeedback } from "@/lib/site-feedback";

// The bug button's form emails whoever runs the site. Mocked at the mailer so
// the test sees the message instead of sending one.
vi.mock("@/lib/mailer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/mailer")>();
  return { ...actual, sendFeedbackEmail: vi.fn() };
});
import { sendFeedbackEmail } from "@/lib/mailer";

describe("the bug button's feedback form", () => {
  beforeEach(async () => {
    await resetDatabase();
    resetFeedbackRateLimit();
    vi.mocked(sendFeedbackEmail).mockClear();
    vi.stubEnv("FEEDBACK_EMAIL", "keeper@example.com");
    vi.stubEnv("DOMAIN_EMAIL", "fallback@example.com");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  async function withLoginEmail(memberId: string, email = "alice@example.com") {
    await db.insert(memberIdentity).values({ memberId, provider: "magic_link", loginEmail: email });
  }

  it("emails the keeper, with the member as Reply-To and the context attached", async () => {
    const { alice } = await createFixtures();
    await withLoginEmail(alice.id);

    await submitSiteFeedback(alice, {
      kind: "bug",
      message: "  The shifts page shows nothing\nafter I sign up.  ",
      path: "/shifts",
      userAgent: "TestBrowser/1.0",
    });

    expect(sendFeedbackEmail).toHaveBeenCalledTimes(1);
    const [to, mail] = vi.mocked(sendFeedbackEmail).mock.calls[0];
    expect(to).toBe("keeper@example.com");
    expect(mail.replyTo).toBe("alice@example.com");
    expect(mail.subject).toBe("[Orchard bug] The shifts page shows nothing");
    expect(mail.body).toContain("The shifts page shows nothing\nafter I sign up.");
    expect(mail.body).toContain("From: Alice <alice@example.com>");
    expect(mail.body).toContain("Community: Test Community");
    expect(mail.body).toContain("Page: /shifts");
    expect(mail.body).toContain("Browser: TestBrowser/1.0");
  });

  it("falls back to DOMAIN_EMAIL when FEEDBACK_EMAIL isn't set", async () => {
    const { alice } = await createFixtures();
    vi.stubEnv("FEEDBACK_EMAIL", "");
    await submitSiteFeedback(alice, { kind: "idea", message: "A dark mode" });
    expect(vi.mocked(sendFeedbackEmail).mock.calls[0][0]).toBe("fallback@example.com");
    expect(vi.mocked(sendFeedbackEmail).mock.calls[0][1].subject).toBe("[Orchard idea] A dark mode");
  });

  it("still sends for a member with no email, and says replying won't reach them", async () => {
    const { bob } = await createFixtures();
    await submitSiteFeedback(bob, { kind: "other", message: "Hello" });
    const mail = vi.mocked(sendFeedbackEmail).mock.calls[0][1];
    expect(mail.replyTo).toBeNull();
    expect(mail.body).toContain("no email on file");
  });

  it("refuses an empty message, an unknown kind and an over-long message, and sends nothing", async () => {
    const { alice } = await createFixtures();
    await expect(submitSiteFeedback(alice, { kind: "bug", message: "   " })).rejects.toThrow(/Tell us/);
    await expect(submitSiteFeedback(alice, { kind: "spam", message: "hi" })).rejects.toThrow(/Choose/);
    await expect(submitSiteFeedback(alice, { kind: "bug", message: "x".repeat(4001) })).rejects.toThrow(/too long|bit long/);
    expect(sendFeedbackEmail).not.toHaveBeenCalled();
  });

  it("says so when no address is configured, rather than pretending it sent", async () => {
    const { alice } = await createFixtures();
    vi.stubEnv("FEEDBACK_EMAIL", "");
    vi.stubEnv("DOMAIN_EMAIL", "");
    await expect(submitSiteFeedback(alice, { kind: "bug", message: "hi" })).rejects.toMatchObject({ status: 503 });
    expect(sendFeedbackEmail).not.toHaveBeenCalled();
  });

  it("keeps a header-injection attempt in the page or browser out of new lines, and drops a page that isn't a path", async () => {
    const { alice } = await createFixtures();
    await submitSiteFeedback(alice, {
      kind: "bug",
      message: "hi",
      path: "/a\r\nBcc: evil@example.com",
      userAgent: "UA\r\nBcc: evil@example.com",
    });
    await submitSiteFeedback(alice, { kind: "bug", message: "hi again", path: "https://evil.example/x" });
    const [first, second] = vi.mocked(sendFeedbackEmail).mock.calls.map((c) => c[1].body);
    expect(first).not.toMatch(/\nBcc:/);
    expect(second).not.toContain("Page:");
  });

  it("allows five an hour per member, then asks them to wait, and only for that member", async () => {
    const { alice, bob } = await createFixtures();
    const t = Date.now();
    for (let i = 0; i < 5; i++) await submitSiteFeedback(alice, { kind: "bug", message: `n${i}` }, t + i);
    await expect(submitSiteFeedback(alice, { kind: "bug", message: "n5" }, t + 10)).rejects.toMatchObject({ status: 429 });
    await submitSiteFeedback(bob, { kind: "bug", message: "bob's" }, t + 10);
    await submitSiteFeedback(alice, { kind: "bug", message: "an hour later" }, t + 60 * 60 * 1000 + 100);
    expect(sendFeedbackEmail).toHaveBeenCalledTimes(7);
  });
});
