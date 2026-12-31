import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { errorResponse } from "@/lib/api";
import { ConflictError } from "@/lib/errors";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/mailer", () => ({ sendOperatorAlert: send }));

import { MAX_ALERTS_PER_DAY, alertOperator, resetErrorAlerts } from "@/lib/error-alerts";

const HOUR = 60 * 60 * 1000;

describe("alertOperator", () => {
  beforeEach(() => {
    resetErrorAlerts();
    send.mockReset();
    vi.stubEnv("ERROR_EMAIL", "ops@example.com");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("says where and what kind, and never the message, which can quote members' data", async () => {
    const err = Object.assign(new TypeError("insert failed: params alice@example.com"), { digest: "12345" });
    await alertOperator("GET /tasks/[id] (render)", err);
    const [to, mail] = send.mock.calls[0];
    expect(to).toBe("ops@example.com");
    expect(mail.subject).toBe("[Orchard error] GET /tasks/[id] (render)");
    expect(mail.body).toContain("Kind: TypeError");
    expect(mail.body).toContain("Reference: 12345");
    expect(JSON.stringify(mail)).not.toContain("alice@example.com");
  });

  it("hears about an API route that answered 500, and not one that refused", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(errorResponse(new ConflictError("Already taken")).status).toBe(409);
    expect(send).not.toHaveBeenCalled();
    expect(errorResponse(new Error("connection lost")).status).toBe(500);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  });

  it("does nothing until an address is set", async () => {
    vi.stubEnv("ERROR_EMAIL", " ");
    await alertOperator("job", new Error("x"));
    expect(send).not.toHaveBeenCalled();
  });

  it("ignores a refusal the app meant to give", async () => {
    await alertOperator("POST /tasks/[id] (action)", new ConflictError("Already taken"));
    expect(send).not.toHaveBeenCalled();
  });

  it("reports the same failure once in six hours, and a different one straight away", async () => {
    await alertOperator("job a", new Error("x"), 0);
    await alertOperator("job a", new Error("y"), 5 * HOUR);
    expect(send).toHaveBeenCalledTimes(1);
    await alertOperator("job b", new Error("x"), 5 * HOUR);
    await alertOperator("job a", new Error("x"), 6 * HOUR);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("stops at the daily limit, says so in the last one, and starts again a day later", async () => {
    for (let i = 0; i < MAX_ALERTS_PER_DAY + 5; i++) await alertOperator(`job ${i}`, new Error("x"), i);
    expect(send).toHaveBeenCalledTimes(MAX_ALERTS_PER_DAY);
    expect(send.mock.calls.at(-1)![1].body).toContain("last alert for the next 24 hours");
    await alertOperator("another job", new Error("x"), 25 * HOUR);
    expect(send).toHaveBeenCalledTimes(MAX_ALERTS_PER_DAY + 1);
  });

  it("does not throw when the email can't be sent", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    send.mockRejectedValue(new Error("smtp down"));
    await expect(alertOperator("job", new Error("x"), 0)).resolves.toBeUndefined();
    // And the failure isn't then silent for six hours.
    send.mockResolvedValue(undefined);
    await alertOperator("job", new Error("x"), 4 * 60 * 1000);
    expect(send).toHaveBeenCalledTimes(1);
    await alertOperator("job", new Error("x"), 5 * 60 * 1000);
    expect(send).toHaveBeenCalledTimes(2);
  });
});
