import { publicAppUrl } from "../public-url";

// docs/plans/push-notifications-plan.md, D10. Read from the environment at
// runtime rather than baked in at build: this app ships one Docker image to
// every deployment, and a NEXT_PUBLIC_ value is inlined when that image is
// built. The public key reaches the browser through /api/push/public-key.
//
// These two keys are not interchangeable with anything else. A browser's push
// subscription is bound to the public key it was created with, so replacing
// the pair silently orphans every subscription: members would have to turn
// notifications back on, device by device. Generate once (npm run push:keys),
// keep them in .env next to SESSION_SECRET, and back them up with it.
export type PushConfig = {
  publicKey: string;
  privateKey: string;
  // An https: URL or mailto: address the push services can contact about this
  // sender (RFC 8292).
  subject: string;
};

function subjectFromEnvironment(): string {
  const explicit = process.env.VAPID_SUBJECT?.trim();
  if (explicit) return explicit;

  // The address the community already mails from, unless it is still the
  // placeholder the mailer defaults to.
  const from = process.env.SMTP_FROM?.match(/<([^>]+)>|^\s*(\S+@\S+)\s*$/);
  const address = (from?.[1] ?? from?.[2])?.trim();
  if (address && !address.endsWith("@example.com")) return `mailto:${address}`;

  const appUrl = publicAppUrl();
  if (appUrl.startsWith("https://")) return appUrl;

  // A developer's machine: the push services of a local browser don't check.
  return "mailto:orchard@localhost";
}

// null means push is off on this server, which is a normal state (a community
// that hasn't generated keys) and not an error: the profile says so, and
// nothing else changes.
export function getPushConfig(): PushConfig | null {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject: subjectFromEnvironment() };
}
