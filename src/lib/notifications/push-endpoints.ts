// Pure helpers for what a browser tells us when it subscribes. No database, no
// network: these are the checks and the label that sit between an untrusted
// client and a server that will later POST to whatever it was given.

// The hosts a browser's push service can have. The server POSTs to the
// endpoint a client registers, so without this a member could register
// `http://10.0.0.5/...` or a cloud metadata address and make the server call
// it (docs/plans/push-notifications-plan.md, D8). Each entry matches the
// host itself or any subdomain of it:
//   fcm.googleapis.com                 Chrome, Edge, Brave, Opera, Samsung Internet
//   push.apple.com                     Safari and iOS home-screen apps (web.push.apple.com)
//   push.services.mozilla.com          Firefox (updates.push.services.mozilla.com)
//   notify.windows.com                 Windows Notification Service (older Edge)
// A browser vendor adding a service is one line here, and until then the
// failure is a clear error rather than a silent accept.
const PUSH_SERVICE_HOSTS = [
  "fcm.googleapis.com",
  "push.apple.com",
  "push.services.mozilla.com",
  "notify.windows.com",
];

export function isAllowedPushEndpoint(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  // A push service has no use for credentials in the URL, and a port other
  // than 443 is how an endpoint would aim at something that isn't one.
  if (url.username || url.password) return false;
  if (url.port && url.port !== "443") return false;
  const host = url.hostname.toLowerCase();
  return PUSH_SERVICE_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

// A short, stable, non-reversible tag for an endpoint. The device list is
// rendered on the server, which must not put the endpoint on the page, but the
// browser has to be able to say "that one is me": it hashes its own endpoint
// the same way and compares. Eight hex characters is enough to tell one
// member's few devices apart and reveals nothing about the endpoint.
export async function endpointFingerprint(endpoint: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return [...new Uint8Array(digest)]
    .slice(0, 4)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

const MAX_LABEL = 80;

// "iPhone · Home Screen app", "Windows · Chrome". Only a label to help a
// member recognise a row, so it is deliberately approximate. Whether the app is
// installed can't be read from a user agent, so the browser says so itself.
export function describeDevice(userAgent: string | null | undefined, installed: boolean): string {
  const ua = userAgent ?? "";
  const device = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /CrOS/.test(ua)
          ? "Chromebook"
          : /Macintosh|Mac OS X/.test(ua)
            ? "Mac"
            : /Windows/.test(ua)
              ? "Windows"
              : /Linux/.test(ua)
                ? "Linux"
                : "Unknown device";

  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\//.test(ua)
      ? "Opera"
      : /SamsungBrowser/.test(ua)
        ? "Samsung Internet"
        : /Firefox\/|FxiOS/.test(ua)
          ? "Firefox"
          : /Chrome\/|CriOS/.test(ua)
            ? "Chrome"
            : /Safari\//.test(ua)
              ? "Safari"
              : null;

  const how = installed ? "Home Screen app" : browser;
  return (how ? `${device} · ${how}` : device).slice(0, MAX_LABEL);
}
