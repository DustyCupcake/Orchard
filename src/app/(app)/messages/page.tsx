import { redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { getViewerClock } from "@/lib/view-clock";
import { getViewingContext } from "@/lib/view-as";
import { canInitiateCycle, listCycles } from "@/lib/cycles";
import Link from "next/link";
import {
  isAnnouncementTaskHolder,
  listMessagesForReading,
  listMyAnnouncementCycles,
  listMyCoordinatedBranches,
  listMyHeldTasksForMessaging,
} from "@/lib/messages";
import { BUTTON_PRIMARY, CARD } from "@/components/ui/kit";
import { ContentView } from "@/components/content/ContentView";
import FlashBanner from "@/components/ui/FlashBanner";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";

export const dynamic = "force-dynamic";

const SCOPE_LABEL: Record<string, string> = {
  branch: "Branch",
  task_holders: "Task holders",
  arrival_window: "Arrival window",
  cycle: "Event roster",
  community: "Community announcement",
};

function describeScope(scope: string, scopeRef: unknown, cycleNameById: Map<string, string>): string {
  if (scope === "arrival_window") {
    const ref = scopeRef as { start?: string; end?: string };
    return `${SCOPE_LABEL[scope]}: ${ref.start ?? "?"} – ${ref.end ?? "?"}`;
  }
  if (scope === "cycle") {
    const ref = scopeRef as { cycleId?: string; segments?: string[] };
    const name = ref.cycleId ? (cycleNameById.get(ref.cycleId) ?? "?") : "?";
    const segments = (ref.segments ?? []).join(" + ");
    return `${SCOPE_LABEL[scope]}: ${name}${segments ? ` — ${segments}` : ""}`;
  }
  return SCOPE_LABEL[scope] ?? scope;
}

// The messages log (docs/plans/community-voice-plan.md §5.3): every message this
// member may see, each rendered for them. Writing one is its own screen,
// /messages/new, reached from the one action in the header.
export default async function MessagesPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) {
    redirect(await loginUrl());
  }

  const clock = await getViewerClock();
  const { error, notice } = await searchParams;

  const [coordinatedBranches, heldTasks, canArrivalWindow, canAnnounce, myAnnouncementCycles, allCycles, messages] =
    await Promise.all([
      listMyCoordinatedBranches(viewing),
      listMyHeldTasksForMessaging(viewing),
      canInitiateCycle(viewing),
      isAnnouncementTaskHolder(viewing),
      listMyAnnouncementCycles(viewing),
      listCycles(viewing),
      listMessagesForReading(viewing),
    ]);
  const cycleNameById = new Map(allCycles.map((c) => [c.id, c.name] as const));
  const canWrite =
    coordinatedBranches.length > 0 || heldTasks.length > 0 || canArrivalWindow || canAnnounce || myAnnouncementCycles.length > 0;

  return (
    <Page width="content">
      <PageHeader
        title="Messages"
        description="Announcements are here for everyone; a message to a group is here for its writer and the people it went to."
        actions={
          canWrite ? (
            <Link href="/messages/new" className={BUTTON_PRIMARY}>
              Write a message
            </Link>
          ) : undefined
        }
      />
      <FlashBanner error={error} notice={notice} />

      {messages.length === 0 && <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">Nothing sent yet.</p>}
      <div className="flex flex-col gap-2">
        {messages.map(({ row, text }) => (
          <article key={row.id} className={CARD}>
            <h2 className="text-[length:var(--text-body)] font-medium text-[var(--text)]">{text.subject}</h2>
            <p className="mt-0.5 text-[length:var(--text-meta)] text-[var(--text-muted)]">
              {describeScope(row.scope, row.scopeRef, cycleNameById)} · from {row.senderName} · {clock.dateTime(row.sentAt)}
            </p>
            <div className="mt-2">
              {text.format === "content" ? (
                <ContentView blocks={text.blocks} values={text.values} terms={text.terms} />
              ) : (
                <p className="whitespace-pre-wrap text-[length:var(--text-body)] text-[var(--text)]">{text.body}</p>
              )}
            </div>
          </article>
        ))}
      </div>
    </Page>
  );
}
