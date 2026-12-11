import { describe, expect, it } from "vitest";
import { buildPushPayload, sanitizeClickPath } from "@/lib/notifications/push-payload";
import { CLICK_PATH_CASES } from "./push-click-paths";
import { describeDevice, endpointFingerprint, isAllowedPushEndpoint } from "@/lib/notifications/push-endpoints";

// The pure edge of web push: what a browser may register, how a device is
// labelled, and the one rule about where a notification click may land. No
// database. See docs/plans/push-notifications-plan.md (D8).

describe("isAllowedPushEndpoint", () => {
  it.each([
    "https://fcm.googleapis.com/fcm/send/abc123",
    "https://web.push.apple.com/QGxyz",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
  ])("accepts a real push service: %s", (endpoint) => {
    expect(isAllowedPushEndpoint(endpoint)).toBe(true);
  });

  it.each([
    ["plain http", "http://fcm.googleapis.com/fcm/send/abc"],
    ["a private address", "https://10.0.0.5/anything"],
    ["cloud metadata", "https://169.254.169.254/latest/meta-data"],
    ["localhost", "https://localhost/push"],
    ["an unlisted host", "https://example.com/push"],
    ["a look-alike suffix", "https://fcm.googleapis.com.evil.example/push"],
    ["a look-alike prefix", "https://evilfcm.googleapis.com/push"],
    ["credentials in the URL", "https://user:pw@fcm.googleapis.com/fcm/send/abc"],
    ["a non-standard port", "https://fcm.googleapis.com:8443/fcm/send/abc"],
    ["not a URL", "not a url"],
    ["an empty string", ""],
  ])("rejects %s", (_name, endpoint) => {
    expect(isAllowedPushEndpoint(endpoint)).toBe(false);
  });

  it("is case-insensitive about the host", () => {
    expect(isAllowedPushEndpoint("https://FCM.GoogleAPIs.com/fcm/send/abc")).toBe(true);
  });
});

describe("describeDevice", () => {
  const IPHONE =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";
  const WINDOWS_CHROME =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
  const WINDOWS_EDGE = `${WINDOWS_CHROME} Edg/124.0.0.0`;
  const MAC_SAFARI =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15";
  const ANDROID_FIREFOX = "Mozilla/5.0 (Android 14; Mobile; rv:125.0) Gecko/125.0 Firefox/125.0";

  it("names the device and the browser", () => {
    expect(describeDevice(WINDOWS_CHROME, false)).toBe("Windows · Chrome");
    expect(describeDevice(WINDOWS_EDGE, false)).toBe("Windows · Edge");
    expect(describeDevice(MAC_SAFARI, false)).toBe("Mac · Safari");
    expect(describeDevice(ANDROID_FIREFOX, false)).toBe("Android · Firefox");
  });

  it("says Home Screen app when the browser reported it was installed", () => {
    expect(describeDevice(IPHONE, true)).toBe("iPhone · Home Screen app");
    expect(describeDevice(IPHONE, false)).toBe("iPhone · Safari");
  });

  it("copes with a missing or unrecognisable user agent", () => {
    expect(describeDevice(null, false)).toBe("Unknown device");
    expect(describeDevice("curl/8.0", false)).toBe("Unknown device");
  });

  it("never returns more than a short label", () => {
    expect(describeDevice(`${WINDOWS_CHROME} ${"x".repeat(500)}`, false).length).toBeLessThanOrEqual(80);
  });
});

describe("endpointFingerprint", () => {
  it("is stable, short, and different for different endpoints", async () => {
    const a = await endpointFingerprint("https://fcm.googleapis.com/fcm/send/aaa");
    expect(a).toMatch(/^[0-9a-f]{8}$/);
    expect(await endpointFingerprint("https://fcm.googleapis.com/fcm/send/aaa")).toBe(a);
    expect(await endpointFingerprint("https://fcm.googleapis.com/fcm/send/bbb")).not.toBe(a);
  });

  it("does not contain any part of the endpoint", async () => {
    const endpoint = "https://fcm.googleapis.com/fcm/send/abcdef0123456789";
    expect(endpoint).not.toContain(await endpointFingerprint(endpoint));
  });
});

describe("sanitizeClickPath", () => {
  it.each(CLICK_PATH_CASES)("%s", (_name, input, expected) => {
    expect(sanitizeClickPath(input)).toBe(expected);
  });
});

describe("buildPushPayload", () => {
  it("is title, body, a safe url and an optional tag, nothing more", () => {
    const parsed = JSON.parse(buildPushPayload({ title: "Hello", body: "A line", url: "/tasks/1", tag: "task-1" }));
    expect(parsed).toEqual({ title: "Hello", body: "A line", url: "/tasks/1", tag: "task-1" });
  });

  it("sends a hostile url as the dashboard", () => {
    const parsed = JSON.parse(buildPushPayload({ title: "x", body: "y", url: "https://evil.example" }));
    expect(parsed.url).toBe("/dashboard");
  });

  it("clips long text so a payload stays far under the push-service limit", () => {
    const payload = buildPushPayload({ title: "t".repeat(500), body: "b".repeat(5000), url: "/x", tag: "g".repeat(500) });
    expect(payload.length).toBeLessThan(1000);
    const parsed = JSON.parse(payload);
    expect(parsed.title.endsWith("…")).toBe(true);
    expect(parsed.tag.length).toBeLessThanOrEqual(64);
  });

  it("never sends an empty title", () => {
    expect(JSON.parse(buildPushPayload({ title: "  ", body: "b" })).title).toBe("Notification");
  });
});
