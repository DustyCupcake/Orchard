import { db } from "@/db";
import { member } from "@/db/schema";
import type { cycle } from "@/db/schema";
import { pushOfKind } from "../email/push";
import { notify } from "../notifications/dispatch";
import { sendOwedEmail } from "../email/delivery";
import { formatEventDates } from "../event-dates";
import { membersOf } from "../members/current";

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
    const members = await db.select({ id: member.id }).from(member).where(membersOf(opened.communityId));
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
        sendOwedEmail({ communityId: opened.communityId, kind: "event_opened", memberId, address, params: { cycleId: opened.id } }),
    });
  } catch (err) {
    console.error("[notifyEventOpened] could not notify", err);
    return null;
  }
}
