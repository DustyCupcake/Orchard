/*
 * Orchard's service worker. It does push notifications and nothing else.
 *
 * There is deliberately no `fetch` handler and no cache here: this worker never
 * sits between the app and the network, so it can't serve a stale page or break
 * a request. (Offline behaviour is a separate, unbuilt question; see
 * docs/roadmap.md.) Its jobs are the three below. See
 * docs/plans/push-notifications-plan.md (D2).
 *
 * Plain script, no build step, served as /sw.js with scope "/". It is covered by
 * tests/push-service-worker.test.ts, which loads this file as-is.
 */

var DEFAULT_PATH = "/dashboard";
var ICON = "/api/community/icon/192";

// Same rule as sanitizeClickPath in src/lib/notifications/push-payload.ts. The
// server already applied it, and it is applied again here because a worker
// must not trust what arrived over the network: a click may only ever open a
// page of this app.
function safePath(path) {
  if (typeof path !== "string" || path.length === 0 || path.length > 500) return DEFAULT_PATH;
  if (path.charAt(0) !== "/" || path.indexOf("//") === 0 || path.indexOf("/\\") === 0) return DEFAULT_PATH;
  if (/[\u0000-\u001f\u007f]/.test(path)) return DEFAULT_PATH;
  return path;
}

function urlBase64ToUint8Array(base64String) {
  var padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  var base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  var raw = atob(base64);
  var out = new Uint8Array(raw.length);
  for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

// An updated worker takes over straight away instead of waiting for every
// open tab to close, which is how a fix to this file reaches people.
self.addEventListener("install", function () {
  self.skipWaiting();
});
self.addEventListener("activate", function (event) {
  event.waitUntil(self.clients.claim());
});

// Every push MUST end in a visible notification. Browsers require it
// (userVisibleOnly), and Safari revokes the subscription of a site that
// receives pushes and shows nothing. So a malformed or empty payload still
// shows something, and there is no "stay quiet if the app is open" branch:
// duplicates are handled by `tag`, which makes a notification replace the
// previous one with the same tag instead of stacking.
self.addEventListener("push", function (event) {
  var data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  if (!data || typeof data !== "object") data = {};

  var title = typeof data.title === "string" && data.title ? data.title : "Notification";
  var options = {
    body: typeof data.body === "string" ? data.body : "",
    icon: ICON,
    data: { url: safePath(data.url) },
  };
  if (typeof data.tag === "string" && data.tag) {
    options.tag = data.tag;
    // Without this a replacement is silent, and the point of a replacement is
    // that something about the same thing just changed.
    options.renotify = true;
  }

  event.waitUntil(self.registration.showNotification(title, options));
});

// Tapping a notification brings the app forward on the page it names: the
// window that is already open if there is one, a new one if not.
self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  var target = new URL(safePath(event.notification.data && event.notification.data.url), self.location.origin).href;

  event.waitUntil(
    (async function () {
      var windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (var i = 0; i < windows.length; i++) {
        var client = windows[i];
        if (new URL(client.url).origin !== self.location.origin) continue;
        try {
          await client.focus();
          if (typeof client.navigate === "function") await client.navigate(target);
          return;
        } catch {
          // A window that can't be focused or navigated (it is closing, or the
          // platform refuses): fall through and open a fresh one.
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});

// The browser rotated or dropped the subscription (Firefox and Safari do this).
// Subscribe again and tell the server, so a member isn't silently left without
// notifications. Best effort: if it fails, the profile page offers the same
// thing by hand.
self.addEventListener("pushsubscriptionchange", function (event) {
  event.waitUntil(
    (async function () {
      try {
        var keyResponse = await fetch("/api/push/public-key", { credentials: "same-origin" });
        if (!keyResponse.ok) return;
        var key = (await keyResponse.json()).publicKey;

        var subscription = await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(key),
        });

        var old = event.oldSubscription;
        if (old && old.endpoint && old.endpoint !== subscription.endpoint) {
          await fetch("/api/push/subscriptions", {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            credentials: "same-origin",
            body: JSON.stringify({ endpoint: old.endpoint }),
          });
        }
        await fetch("/api/push/subscriptions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(subscription.toJSON()),
        });
      } catch {
        // Nothing to report to: there is no page in front of a worker event.
      }
    })(),
  );
});
