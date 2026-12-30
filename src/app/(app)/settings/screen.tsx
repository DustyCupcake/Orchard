import type { ReactNode } from "react";
import { notFound, redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { isAdmin } from "@/lib/settings";
import { getViewingContext } from "@/lib/view-as";
import FlashBanner from "@/components/ui/FlashBanner";
import Page, { type PageWidth } from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { TABS, type TabKey } from "./tabs";
import { ReadOnlyNote } from "./ui";

/** Who is looking at a settings edit screen. Any member may read one; adding something new is for Admins. */
export async function loadSettingsScreen({ adminOnly = false }: { adminOnly?: boolean } = {}) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());
  const authorized = await isAdmin(viewing);
  if (adminOnly && !authorized) notFound();
  return { viewing, authorized };
}

/** Where a settings edit screen goes back to: its section on its tab. */
export function settingsHref(tab: TabKey, anchor?: string) {
  return `/settings?tab=${tab}${anchor ? `#${anchor}` : ""}`;
}

export function SettingsScreen({
  title,
  description,
  tab,
  anchor,
  width = "form",
  authorized,
  error,
  notice,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  tab: TabKey;
  anchor?: string;
  width?: PageWidth;
  authorized: boolean;
  error?: string;
  notice?: string;
  children: ReactNode;
}) {
  return (
    <Page
      width={width}
      header={
        <PageHeader
          title={title}
          description={description}
          back={{ href: settingsHref(tab, anchor), label: TABS.find((t) => t.key === tab)!.label }}
        />
      }
    >
      <FlashBanner error={error} notice={notice} />
      <ReadOnlyNote authorized={authorized} />
      {/* The same read-only mechanism as /settings: one attribute that
          reaches every control. The actions still check. */}
      <fieldset disabled={!authorized} className="mt-6 min-w-0 first:mt-0">
        {children}
      </fieldset>
    </Page>
  );
}
