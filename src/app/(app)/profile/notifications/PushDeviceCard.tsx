"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Banner, BUTTON_GHOST, BUTTON_PRIMARY, BUTTON_SECONDARY, CARD } from "@/components/ui/kit";
import { endpointFingerprint } from "@/lib/notifications/push-endpoints";
import { isIOS, isStandalone, pushIsSupported, urlBase64ToUint8Array } from "@/lib/push-client";

export type DeviceRow = {
  id: string;
  label: string;
  fingerprint: string;
  failing: boolean;
  // Formatted on the server with the member's own clock: a client-side
  // toLocaleDateString would render with a different locale or zone than the
  // server did and fail hydration.
  addedOn: string;
  lastNotifiedOn: string | null;
};

// Where this browser is, and so what the card offers. "loading" is the first
// render on both server and client, so the page hydrates identically and only
// then reads the browser.
type Status =
  | "loading"
  | "not-configured"
  | "unsupported"
  | "needs-install"
  | "blocked"
  | "off"
  | "on"
  | "stale";

const META = "text-[length:var(--text-meta)] text-[var(--text-muted)]";
const BODY = "text-[length:var(--text-body)] text-[var(--text)]";

// The browser's own refusals read like "Registration failed - permission denied",
// which means nothing to a member. The common causes are a private window (Chrome
// has no push there) or a browser whose push service is switched off.
function describeEnableError(err: unknown): string {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "AbortError" || name === "InvalidStateError") {
    return "This browser wouldn't set up notifications. If you're in a private window, push isn't available there; otherwise check the browser's notification settings and try again.";
  }
  return err instanceof Error ? err.message : "Something went wrong turning notifications on.";
}

export default function PushDeviceCard({
  configured,
  devices,
  readOnly,
}: {
  configured: boolean;
  devices: DeviceRow[];
  readOnly: boolean;
}) {
  const router = useRouter();
  const [status, setStatus] = useState<Status>("loading");
  const [fingerprint, setFingerprint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  // Read the browser: can it do push, has it been asked, and does it already
  // hold a subscription that the server knows about? Returns the answer rather
  // than setting state, so the effect below only ever sets it from a callback.
  const detect = useCallback(async (): Promise<{ status: Status; fingerprint: string | null }> => {
    if (!configured) return { status: "not-configured", fingerprint: null };
    if (isIOS() && !isStandalone()) return { status: "needs-install", fingerprint: null };
    if (!pushIsSupported()) return { status: "unsupported", fingerprint: null };
    if (Notification.permission === "denied") return { status: "blocked", fingerprint: null };

    // Registered on every visit, not only on enable: an updated worker file is
    // picked up here, and `ready` below needs a registration to exist.
    await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) return { status: "off", fingerprint: null };

    const mine = await endpointFingerprint(subscription.endpoint);
    // The browser has a subscription the server has lost (it was removed from
    // another device, or on sign-out elsewhere): reconnecting re-registers it.
    return { status: devices.some((d) => d.fingerprint === mine) ? "on" : "stale", fingerprint: mine };
  }, [configured, devices]);

  useEffect(() => {
    let cancelled = false;
    detect()
      .then((result) => {
        if (cancelled) return;
        setStatus(result.status);
        setFingerprint(result.fingerprint);
      })
      .catch(() => {
        if (!cancelled) setStatus("unsupported");
      });
    return () => {
      cancelled = true;
    };
  }, [detect]);

  async function enable() {
    setBusy(true);
    setNotice(null);
    try {
      // First, and before anything is awaited: Safari only honours the prompt
      // inside the tap that asked for it.
      if (Notification.permission === "default") {
        const answer = await Notification.requestPermission();
        if (answer !== "granted") {
          setStatus(answer === "denied" ? "blocked" : "off");
          return;
        }
      }

      const keyResponse = await fetch("/api/push/public-key", { credentials: "same-origin" });
      if (!keyResponse.ok) throw new Error("Push isn't set up on this server yet.");
      const { publicKey } = (await keyResponse.json()) as { publicKey: string };

      const registration = await navigator.serviceWorker.ready;
      const applicationServerKey = urlBase64ToUint8Array(publicKey);
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
      }

      const response = await fetch("/api/push/subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ ...subscription.toJSON(), installed: isStandalone() }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        // Don't leave the browser holding a subscription the server refused.
        await subscription.unsubscribe().catch(() => undefined);
        throw new Error(body.error ?? "The server couldn't register this device.");
      }

      setNotice({ tone: "success", text: "Notifications are on for this device." });
      router.refresh();
    } catch (err) {
      setNotice({ tone: "danger", text: describeEnableError(err) });
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    setNotice(null);
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await fetch("/api/push/subscriptions", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
        await subscription.unsubscribe();
      }
      setNotice({ tone: "success", text: "Notifications are off for this device." });
      router.refresh();
    } catch {
      setNotice({ tone: "danger", text: "Couldn't turn notifications off. Try again." });
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    setBusy(true);
    setNotice(null);
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (!subscription) throw new Error("This device isn't subscribed.");
      const response = await fetch("/api/push/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ endpoint: subscription.endpoint }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "The test didn't go through.");
      setNotice({ tone: "success", text: "Sent. It should show up on this device in a few seconds." });
      router.refresh();
    } catch (err) {
      setNotice({ tone: "danger", text: err instanceof Error ? err.message : "The test didn't go through." });
    } finally {
      setBusy(false);
    }
  }

  async function removeDevice(id: string) {
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch(`/api/push/subscriptions/${id}`, { method: "DELETE", credentials: "same-origin" });
      if (!response.ok) throw new Error();
      router.refresh();
    } catch {
      setNotice({ tone: "danger", text: "Couldn't remove that device. Try again." });
    } finally {
      setBusy(false);
    }
  }

  const others = devices.filter((d) => d.fingerprint !== fingerprint);

  return (
    <div className="flex flex-col gap-4">
      {notice && <Banner tone={notice.tone}>{notice.text}</Banner>}

      <div className={CARD}>
        {status === "loading" && <p className={META}>Checking this device…</p>}

        {status === "not-configured" && (
          <p className={BODY}>
            Push notifications aren&rsquo;t set up on this server yet. Whoever runs it needs to add the notification keys
            first; nothing changes for you until then.
          </p>
        )}

        {status === "unsupported" && (
          <p className={BODY}>
            This browser can&rsquo;t receive push notifications. Try Chrome, Edge, Firefox or Safari, or open Orchard from
            your phone&rsquo;s home screen.
          </p>
        )}

        {status === "needs-install" && (
          <div className="flex flex-col gap-2">
            <p className={BODY}>On iPhone and iPad, notifications only work once Orchard is on your Home Screen.</p>
            <ol className={`${BODY} list-decimal pl-5`}>
              <li>Open this page in Safari and tap the Share button.</li>
              <li>Choose &ldquo;Add to Home Screen&rdquo;, then Add.</li>
              <li>Open Orchard from the new icon and come back to this page.</li>
            </ol>
          </div>
        )}

        {status === "blocked" && (
          <p className={BODY}>
            Notifications are blocked for Orchard on this device. A page can&rsquo;t ask again once that happens: allow
            them in your browser&rsquo;s site settings (or, on a phone, in the system Settings under Notifications), then
            come back here.
          </p>
        )}

        {(status === "off" || status === "stale") && (
          <div className="flex flex-col gap-3">
            <p className={BODY}>
              {status === "stale"
                ? "This device was signed out of notifications. Reconnect it to get them again."
                : "Notifications are off on this device."}
            </p>
            <button type="button" onClick={enable} disabled={busy || readOnly} className={`${BUTTON_PRIMARY} w-fit`}>
              {status === "stale" ? "Reconnect this device" : "Turn on notifications on this device"}
            </button>
          </div>
        )}

        {status === "on" && (
          <div className="flex flex-col gap-3">
            <p className={BODY}>Notifications are on for this device.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={sendTest} disabled={busy || readOnly} className={BUTTON_SECONDARY}>
                Send a test notification
              </button>
              <button type="button" onClick={disable} disabled={busy || readOnly} className={BUTTON_GHOST}>
                Turn off on this device
              </button>
            </div>
          </div>
        )}

        {readOnly && <p className={`${META} mt-3`}>You can look but not change these while viewing as someone else.</p>}
      </div>

      {others.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-[length:var(--text-body)] font-semibold text-[var(--text)]">
            {status === "on" ? "Your other devices" : "Your devices"}
          </h3>
          {others.map((d) => (
            <div key={d.id} className={`flex flex-wrap items-center gap-2 ${CARD}`}>
              <div className="min-w-0 flex-1">
                <div className={BODY}>{d.label}</div>
                <div className={META}>
                  Added {d.addedOn} · last notified {d.lastNotifiedOn ?? "never"}
                  {d.failing && <span className="text-[var(--warning)]"> · not reaching this device</span>}
                </div>
              </div>
              <button type="button" onClick={() => removeDevice(d.id)} disabled={busy || readOnly} className={BUTTON_GHOST}>
                Remove
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
