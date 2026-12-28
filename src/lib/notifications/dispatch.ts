import { db } from "@/db";
import { community } from "@/db/schema";
import { resolvePrimaryEmail } from "../contact-methods";
import { getCategory, type CategoryKey } from "./catalogue";
import { resolveChannelsFor } from "./preferences";
import { getPushConfig } from "./push-config";
import { sendPushToMember, type PushSendOptions } from "./push-send";

// The one place that decides *whether* a member hears about something, and by
// which channel. What the email says stays in mailer.ts and what a push says is
// written by the caller; this only applies the member's choices, the actor
// exclusion and the lock-screen rule. See docs/plans/push-notifications-plan.md
// (D5, D7).

export type NotifyInput = {
  category: CategoryKey;
  recipientIds: string[];
  // The member who caused this. Never told about their own action.
  actorId?: string | null;
  push: {
    title: string;
    body: string;
    // A same-origin path that already shows the thing. A push is a doorbell,
    // not a feed: nothing is in it that isn't on that page.
    url: string;
    // Collapses a repeat of the same thing on the same device into one.
    tag?: string;
  };
  // Sends this member's email. Called only for members whose email is on for
  // the category and who have a reachable address, which is resolved here, so
  // every email goes to the one address the member chose for delivery.
  email?: (to: { memberId: string; address: string }) => Promise<unknown>;
  pushOptions?: PushSendOptions;
};

export type NotifyResult = {
  // Members who had at least one push accepted by a push service.
  pushed: number;
  // Members whose email went at the first attempt.
  emailed: number;
  // Everyone reached by at least one of the two, for a caller that has to tell
  // its own user who could and couldn't be told (asking people to vouch).
  reachedIds: string[];
};

const GENERIC_TITLE = "Something needs your attention";
// A lock-screen push that hides its details names the community, never the
// platform (community-voice plan §3.6): the community is the one writing.
async function genericBody(): Promise<string> {
  try {
    const [row] = await db.select({ name: community.name }).from(community).limit(1);
    if (row?.name.trim()) return `Open ${row.name.trim()} to see what.`;
  } catch {
    // Falls through: the push still goes out, just without the name.
  }
  return "Open the app to see what.";
}

// Best-effort, and called after the change it announces has been committed: a
// notification is not a transaction, so nothing in here throws into the caller
// and one member's failure never costs another theirs.
export async function notify(input: NotifyInput): Promise<NotifyResult> {
  const result: NotifyResult = { pushed: 0, emailed: 0, reachedIds: [] };
  const reached = new Set<string>();
  try {
    const category = getCategory(input.category);
    if (!category) {
      console.error(`[notify] unknown category ${input.category}`);
      return result;
    }
    const recipientIds = [...new Set(input.recipientIds)].filter((id) => id !== input.actorId);
    if (recipientIds.length === 0) return result;

    const channels = await resolveChannelsFor(recipientIds, category);
    const pushConfigured = getPushConfig() !== null;
    const fallbackBody = pushConfigured ? await genericBody() : "";

    await Promise.allSettled(
      recipientIds.map(async (memberId) => {
        const want = channels.get(memberId);
        if (!want) return;

        const jobs: Promise<void>[] = [];

        if (want.push && pushConfigured) {
          const generic = category.lockScreen === "generic" || want.hideDetails;
          jobs.push(
            sendPushToMember(
              memberId,
              {
                title: generic ? GENERIC_TITLE : input.push.title,
                body: generic ? fallbackBody : input.push.body,
                url: input.push.url,
                tag: input.push.tag,
              },
              input.pushOptions,
            ).then((r) => {
              if (r.sent > 0) {
                result.pushed += 1;
                reached.add(memberId);
              }
            }),
          );
        }

        if (want.email && input.email) {
          const sendEmail = input.email;
          jobs.push(
            (async () => {
              const address = await resolvePrimaryEmail(memberId);
              if (!address) return;
              const outcome = await sendEmail({ memberId, address });
              // Not reached yet: it is tried again (src/lib/email/delivery.ts).
              if (outcome === "retrying" || outcome === "failed") return;
              result.emailed += 1;
              reached.add(memberId);
            })(),
          );
        }

        const settled = await Promise.allSettled(jobs);
        for (const s of settled) {
          if (s.status === "rejected") {
            console.error(`[notify] ${category.key}: a send failed`, s.reason);
          }
        }
      }),
    );
  } catch (err) {
    console.error("[notify] could not notify", err);
  }
  result.reachedIds = [...reached];
  return result;
}
