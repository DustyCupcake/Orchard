import Link from "next/link";
import { redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { getViewingContext } from "@/lib/view-as";
import { getViewerClock } from "@/lib/view-clock";
import {
  CATEGORIES,
  GROUPS,
  PUSH_PRESETS,
  getPushConfig,
  listPushDevices,
  loadMemberPreferences,
} from "@/lib/notifications";
import { Banner, BUTTON_PRIMARY, BUTTON_SECONDARY, CheckField } from "@/components/ui/kit";
import PushDeviceCard, { type DeviceRow } from "./PushDeviceCard";
import { applyNotificationPreset, saveNotificationPreferences } from "./actions";

export const dynamic = "force-dynamic";

// A member's own notification settings (docs/plans/push-notifications-plan.md).
// Self-service and never gated by anything, like the rest of /profile.
//
// Devices belong to a person, not to the community, so while View-as is on
// this shows the *viewed* member's page with the device list withheld and every
// control disabled: an admin looking at someone's profile has no business
// reading which phones they own, and the routes refuse the write anyway.
export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string }>;
}) {
  const { saved } = await searchParams;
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

  const prefs = await loadMemberPreferences(viewing.id);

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
          Your Dashboard always shows everything, whatever you tick here. These choices are only about what nudges you
          toward it.
        </p>

        {saved && (
          <div className="mt-3">
            <Banner tone="success">Saved.</Banner>
          </div>
        )}

        {viewingAsSomeoneElse && (
          <p className="mt-3 text-[length:var(--text-meta)] text-[var(--text-muted)]">
            You&rsquo;re viewing this as someone else, so this is read-only.
          </p>
        )}

        <form action={applyNotificationPreset} className="mt-4">
          <fieldset disabled={viewingAsSomeoneElse} className="min-w-0 border-0 p-0">
            <legend className="mb-1.5 text-[length:var(--text-meta)] text-[var(--text-muted)]">
              Ring my phone or computer for&hellip;
            </legend>
            <div className="flex flex-wrap gap-2">
              {PUSH_PRESETS.map((preset) => (
                <button key={preset.key} type="submit" name="preset" value={preset.key} className={BUTTON_SECONDARY}>
                  {preset.label}
                </button>
              ))}
            </div>
          </fieldset>
        </form>

        {devices.length === 0 && !viewingAsSomeoneElse && (
          <p className="mt-3 text-[length:var(--text-meta)] text-[var(--text-muted)]">
            Push only reaches a device you&rsquo;ve turned notifications on for, above. Your choices are kept either way.
          </p>
        )}

        <form action={saveNotificationPreferences} className="mt-4">
          <fieldset disabled={viewingAsSomeoneElse} className="min-w-0 border-0 p-0">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
                  <th scope="col" className="pb-1.5 font-medium">
                    <span className="sr-only">Notification</span>
                  </th>
                  <th scope="col" className="w-14 pb-1.5 text-center font-medium">
                    Push
                  </th>
                  <th scope="col" className="w-14 pb-1.5 text-center font-medium">
                    Email
                  </th>
                </tr>
              </thead>
              {GROUPS.map((group) => {
                const rows = CATEGORIES.filter((c) => c.group === group.key);
                if (rows.length === 0) return null;
                return (
                  <tbody key={group.key} className="border-t border-[var(--border)]">
                    <tr>
                      <th
                        scope="rowgroup"
                        colSpan={3}
                        className="pb-1 pt-3 text-left text-[length:var(--text-meta)] font-semibold uppercase tracking-wide text-[var(--text-muted)]"
                      >
                        {group.label}
                      </th>
                    </tr>
                    {rows.map((category) => (
                      <tr key={category.key} className="align-top">
                        <th scope="row" className="py-2 pr-3 text-left font-normal">
                          <span className="block text-[length:var(--text-body)] text-[var(--text)]">
                            {category.label}
                          </span>
                          <span className="block text-[length:var(--text-meta)] text-[var(--text-muted)]">
                            {category.description}
                            {category.emailRequired &&
                              " You are always emailed about this one, because there is a reply window and the email has the answers in it."}
                          </span>
                        </th>
                        <td className="py-2 text-center">
                          <input
                            type="checkbox"
                            name={`pref:${category.key}:push`}
                            defaultChecked={prefs.matrix[category.key].push}
                            aria-label={`${category.label}: push`}
                          />
                        </td>
                        <td className="py-2 text-center">
                          {category.noEmail ? (
                            <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]" title="This is only ever a push">
                              &mdash;
                            </span>
                          ) : category.emailRequired ? (
                            <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">Always</span>
                          ) : (
                            <input
                              type="checkbox"
                              name={`pref:${category.key}:email`}
                              defaultChecked={prefs.matrix[category.key].email}
                              aria-label={`${category.label}: email`}
                            />
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                );
              })}
            </table>

            <div className="mt-4 flex flex-col gap-2 border-t border-[var(--border)] pt-4">
              <CheckField
                label="Email me the things I've ticked above"
                name="emailNotificationsEnabled"
                defaultChecked={prefs.emailNotificationsEnabled}
              />
              <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
                Switch this off and none of the email boxes above apply: nothing is emailed to you except what has a reply window running.
              </p>
              <CheckField
                label="Hide details on my lock screen"
                name="hideNotificationDetails"
                defaultChecked={prefs.hideNotificationDetails}
              />
              <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
                A notification then only says that something needs your attention, so nobody who glances at your phone
                reads what it is about.
              </p>
            </div>

            <button type="submit" className={`${BUTTON_PRIMARY} mt-4 w-fit`}>
              Save
            </button>
          </fieldset>
        </form>
      </section>
    </main>
  );
}
