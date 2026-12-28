import { eq } from "drizzle-orm";
import { db } from "@/db";
import { community, member } from "@/db/schema";
import type { cycle } from "@/db/schema";
import { pushOfKind } from "../email/push";
import { notify } from "../notifications/dispatch";
import { sendEventOpenedEmail } from "../mailer";
import { publicAppUrl } from "../public-url";
import { formatEventDates } from "../event-dates";

type CycleRow = typeof cycle.$inferSelect;

// docs/plans/getting-started-plan.md slice C. An event opening is what puts new
// steps on everyone's getting-started checklist, so everyone hears about it once,
// by push and email as their notification settings say (`new_event`). Sent from
// the three places an event is created (blank, cloned, from a task pack), after
// the transaction that made it, so it is "once" by construction: there is no
// other way for an event to open. The person who opened it is not told.
//
// "Everyone" rather than "whoever is in its joining or returning window": the
// checklist itself asks every member about every open event (slice A as built),
// and the two must agree on who has something to do.
//
// Best-effort: notify() never throws, and nothing here is worth failing the
// event's creation over.
export async function notifyEventOpened(opened: CycleRow, actorId: string | null) {
  try {
    const [[communityRow], members] = await Promise.all([
      db.select({ name: community.name }).from(community).where(eq(community.id, opened.communityId)),
      db.select({ id: member.id }).from(member).where(eq(member.communityId, opened.communityId)),
    ]);
    const path = `/getting-started/event/${opened.id}`;
    const dates = formatEventDates(opened.startDate, opened.endDate);
    return await notify({
      category: "new_event",
      recipientIds: members.map((m) => m.id),
      actorId,
      push: {
        ...(await pushOfKind(opened.communityId, "event_opened", { event: opened.name, event_dates: dates ? ` (${dates})` : "" })),
        url: path,
        tag: `event-opened:${opened.id}`,
      },
      email: ({ address, memberId }) =>
        sendEventOpenedEmail(address, {
          memberId,
          communityName: communityRow?.name ?? "your community",
          eventName: opened.name,
          dates,
          url: `${publicAppUrl()}${path}`,
        }),
    });
  } catch (err) {
    console.error("[notifyEventOpened] could not notify", err);
    return null;
  }
}
