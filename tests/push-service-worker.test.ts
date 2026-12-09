import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { CLICK_PATH_CASES } from "./push-click-paths";

// public/sw.js is a plain script with no build step, so this loads it exactly
// as the browser would: into a context with a fake `self`, then fires events at
// it. The properties that matter are the ones a browser or a platform enforces
// and that fail silently when wrong: every push shows a notification, a click
// can only open this app, and there is no fetch handler. See
// docs/plans/push-notifications-plan.md (D2).

const ORIGIN = "https://orchard.test";
const SOURCE = readFileSync("public/sw.js", "utf8");

type Windowish = { url: string; focus: () => Promise<void>; navigate?: (u: string) => Promise<void> };

function loadWorker(
  options: { windows?: Windowish[]; fetchImpl?: (url: string, init?: RequestInit) => Promise<unknown>; subscribe?: () => Promise<unknown> } = {},
) {
  const listeners: Record<string, (event: unknown) => void> = {};
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const opened: string[] = [];

  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: (event: unknown) => void) => {
      listeners[type] = fn;
    },
    skipWaiting: vi.fn(),
    clients: {
      claim: vi.fn(async () => undefined),
      matchAll: vi.fn(async () => options.windows ?? []),
      openWindow: vi.fn(async (url: string) => {
        opened.push(url);
      }),
    },
    registration: {
      showNotification: vi.fn(async (title: string, opts: Record<string, unknown>) => {
        shown.push({ title, options: opts });
      }),
      pushManager: { subscribe: options.subscribe ?? vi.fn() },
    },
  };

  vm.runInNewContext(SOURCE, {
    self,
    URL,
    atob,
    fetch: options.fetchImpl ?? vi.fn(),
    Uint8Array,
  });

  // Fires an event and waits for whatever the worker handed to waitUntil, which
  // is what a browser does before it lets the worker go back to sleep.
  async function fire(type: string, event: Record<string, unknown>) {
    const pending: Promise<unknown>[] = [];
    listeners[type]?.({ ...event, waitUntil: (p: Promise<unknown>) => pending.push(p) });
    await Promise.all(pending);
  }

  return { self, listeners, shown, opened, fire };
}

const pushEvent = (data: unknown) => ({ data: { json: () => data } });

describe("service worker: push", () => {
  it("shows the notification the payload describes", async () => {
    const w = loadWorker();
    await w.fire("push", pushEvent({ title: "Priya asked", body: "Can you take the water line?", url: "/tasks/9" }));
    expect(w.shown).toHaveLength(1);
    expect(w.shown[0].title).toBe("Priya asked");
    expect(w.shown[0].options).toMatchObject({ body: "Can you take the water line?", data: { url: "/tasks/9" } });
    expect(w.shown[0].options.icon).toBe("/api/community/icon/192");
  });

  it("collapses by tag, and re-alerts when it replaces one", async () => {
    const w = loadWorker();
    await w.fire("push", pushEvent({ title: "t", body: "b", tag: "task-9" }));
    expect(w.shown[0].options).toMatchObject({ tag: "task-9", renotify: true });
  });

  it("does not set renotify without a tag (the browser rejects that)", async () => {
    const w = loadWorker();
    await w.fire("push", pushEvent({ title: "t", body: "b" }));
    expect(w.shown[0].options).not.toHaveProperty("renotify");
    expect(w.shown[0].options).not.toHaveProperty("tag");
  });

  // Browsers require every push to show something, and Safari revokes the
  // subscription of a site that doesn't. So nothing may make the worker stay
  // quiet, however broken the payload.
  it.each([
    ["a payload that is not JSON", { data: { json: () => { throw new SyntaxError("bad"); } } }],
    ["no payload at all", { data: null }],
    ["a JSON null", pushEvent(null)],
    ["a JSON string", pushEvent("hello")],
    ["an object with no title", pushEvent({ body: "only a body" })],
  ])("still shows a notification for %s", async (_name, event) => {
    const w = loadWorker();
    await w.fire("push", event);
    expect(w.shown).toHaveLength(1);
    expect(w.shown[0].title).toBe("Notification");
  });

  it("never suppresses a notification because the app is open", async () => {
    const focused: Windowish = { url: `${ORIGIN}/dashboard`, focus: async () => undefined };
    const w = loadWorker({ windows: [focused] });
    await w.fire("push", pushEvent({ title: "t", body: "b" }));
    expect(w.shown).toHaveLength(1);
    expect(w.self.clients.matchAll).not.toHaveBeenCalled();
  });
});

describe("service worker: click", () => {
  const click = (url: unknown) => {
    const closed = vi.fn();
    return { notification: { close: closed, data: { url } }, closed };
  };

  it("closes the notification and focuses and navigates the open app window", async () => {
    const focus = vi.fn(async () => undefined);
    const navigate = vi.fn(async () => undefined);
    const w = loadWorker({ windows: [{ url: `${ORIGIN}/board`, focus, navigate }] });
    const event = click("/tasks/9");
    await w.fire("notificationclick", event);
    expect(event.closed).toHaveBeenCalled();
    expect(focus).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(`${ORIGIN}/tasks/9`);
    expect(w.opened).toEqual([]);
  });

  it("opens a new window when there is none", async () => {
    const w = loadWorker({ windows: [] });
    await w.fire("notificationclick", click("/tasks/9"));
    expect(w.opened).toEqual([`${ORIGIN}/tasks/9`]);
  });

  it("ignores a window from another origin", async () => {
    const focus = vi.fn(async () => undefined);
    const w = loadWorker({ windows: [{ url: "https://elsewhere.example/", focus }] });
    await w.fire("notificationclick", click("/tasks/9"));
    expect(focus).not.toHaveBeenCalled();
    expect(w.opened).toEqual([`${ORIGIN}/tasks/9`]);
  });

  it("falls back to a new window when the open one can't be navigated", async () => {
    const w = loadWorker({
      windows: [{ url: `${ORIGIN}/board`, focus: async () => { throw new Error("closing"); } }],
    });
    await w.fire("notificationclick", click("/tasks/9"));
    expect(w.opened).toEqual([`${ORIGIN}/tasks/9`]);
  });

  // The worker applies the same rule as the server (sanitizeClickPath), against
  // the same table, because it must not trust what arrived over the network.
  it.each(CLICK_PATH_CASES)("click target: %s", async (_name, input, expected) => {
    const w = loadWorker({ windows: [] });
    await w.fire("notificationclick", click(input));
    expect(w.opened).toEqual([`${ORIGIN}${expected}`]);
  });

  it("copes with a notification that carries no data", async () => {
    const w = loadWorker({ windows: [] });
    await w.fire("notificationclick", { notification: { close: vi.fn(), data: undefined } });
    expect(w.opened).toEqual([`${ORIGIN}/dashboard`]);
  });
});

describe("service worker: scope", () => {
  it("is push-only: no fetch handler, so it can never sit in front of the network", () => {
    const w = loadWorker();
    expect(Object.keys(w.listeners).sort()).toEqual(["activate", "install", "notificationclick", "push", "pushsubscriptionchange"]);
    expect(w.listeners.fetch).toBeUndefined();
  });

  it("takes over straight away on install and activate", async () => {
    const w = loadWorker();
    await w.fire("install", {});
    await w.fire("activate", {});
    expect(w.self.skipWaiting).toHaveBeenCalled();
    expect(w.self.clients.claim).toHaveBeenCalled();
  });
});

describe("service worker: pushsubscriptionchange", () => {
  it("resubscribes, forgets the old endpoint and registers the new one", async () => {
    const calls: { url: string; method: string; body?: unknown }[] = [];
    const publicKey = "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";
    const newSub = { endpoint: "https://fcm.googleapis.com/fcm/send/new", toJSON: () => ({ endpoint: "https://fcm.googleapis.com/fcm/send/new", keys: { p256dh: "p", auth: "a" } }) };
    const w = loadWorker({
      subscribe: async () => newSub,
      fetchImpl: async (url, init) => {
        calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
        return url.endsWith("/public-key") ? { ok: true, json: async () => ({ publicKey }) } : { ok: true };
      },
    });
    await w.fire("pushsubscriptionchange", { oldSubscription: { endpoint: "https://fcm.googleapis.com/fcm/send/old" } });

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "GET /api/push/public-key",
      "DELETE /api/push/subscriptions",
      "POST /api/push/subscriptions",
    ]);
    expect(calls[1].body).toEqual({ endpoint: "https://fcm.googleapis.com/fcm/send/old" });
    expect(calls[2].body).toMatchObject({ endpoint: "https://fcm.googleapis.com/fcm/send/new" });
  });

  it("does nothing, quietly, when the server has no keys", async () => {
    const subscribe = vi.fn();
    const w = loadWorker({ subscribe, fetchImpl: async () => ({ ok: false }) });
    await expect(w.fire("pushsubscriptionchange", {})).resolves.toBeUndefined();
    expect(subscribe).not.toHaveBeenCalled();
  });
});
