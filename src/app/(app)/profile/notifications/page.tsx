import Link from "next/link";
import { redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { getViewingContext } from "@/lib/view-as";
import { getViewerClock } from "@/lib/view-clock";
import { getPushConfig, listPushDevices } from "@/lib/notifications";
import PushDeviceCard, { type DeviceRow } from "./PushDeviceCard";

export const dynamic = "force-dynamic";

// A member's own notification settings (docs/plans/push-notifications-plan.md).
// Self-service and never gated by anything, like the rest of /profile.
//
// Devices belong to a person, not to the community, so while View-as is on
// this shows the *viewed* member's page with the device list withheld and every
// control disabled: an admin looking at someone's profile has no business
// reading which phones they own, and the routes refuse the write anyway.
export default async function NotificationsPage() {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) {
    redirect(await loginUrl());
  }

  const clock = await getViewerClock();
  const viewingAsSomeoneElse = real.id !== viewing.id;
  const devices: DeviceRow[] = viewingAsSomeoneElse
    ? []
    : (await listPushDevices(viewing)).map((d) => ({
        id: d.id,
        label: d.label,
        fingerprint: d.fingerprint,
        failing: d.failing,
        addedOn: clock.date(d.createdAt),
        lastNotifiedOn: d.lastUsedAt ? clock.date(d.lastUsedAt) : null,
      }));

  return (
    <main className="mx-auto max-w-[480px] px-6 py-10 md:px-12 md:py-14">
      <Link href="/profile" className="text-[length:var(--text-meta)] text-[var(--accent-1)]">
        &larr; Back to your profile
      </Link>
      <h1 className="mt-2 text-[length:var(--text-display)] font-semibold leading-tight text-[var(--text)]">
        Notifications
      </h1>
      <p className="mt-2 text-[length:var(--text-body)] text-[var(--text-muted)]">
        A notification is a nudge toward something already waiting for you on your Dashboard. It never holds anything
        that you couldn&rsquo;t find there.
      </p>

      <section className="mt-6">
        <h2 className="mb-3 text-[length:var(--text-title)] font-semibold text-[var(--text)]">This device</h2>
        <PushDeviceCard configured={getPushConfig() !== null} devices={devices} readOnly={viewingAsSomeoneElse} />
        <p className="mt-3 text-[length:var(--text-meta)] text-[var(--text-muted)]">
          Signing out turns notifications off on the device you sign out of, so the next person to use it
          doesn&rsquo;t see yours.
        </p>
      </section>

      <section className="mt-8">
        <h2 className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">What you get</h2>
        <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
          Choosing which things ring you comes next. Until then this page only sets up your devices and can send a test:
          nothing else in Orchard sends a push yet, and email still follows the setting on your profile.
        </p>
      </section>
    </main>
  );
}
