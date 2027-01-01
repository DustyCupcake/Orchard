import { and, eq, gt, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import { db } from "@/db";
import { community, inputRound, member, question, questionResponse, task } from "@/db/schema";
import { notify } from "../notifications/dispatch";
import { getCurrentRound } from "./rounds";
import { membersOf } from "../members/current";

// Two pushes around an input round, both opt-in (the round is for everyone, so
// it is not a direct ask) and both only a doorbell for the page where the
// questions are. docs/plans/push-notifications-plan.md (§14).

const MS_PER_HOUR = 60 * 60 * 1000;
// How long before the next cutoff the "about to close" push goes out.
export const ROUND_CLOSING_LEAD_MS = 24 * MS_PER_HOUR;

const ROUNDS_URL = "/input-rounds";

async function communityMemberIds(communityId: string): Promise<string[]> {
  const rows = await db.select({ id: member.id }).from(member).where(membersOf(communityId));
  return rows.map((r) => r.id);
}

// The cutoff job just bundled the queue into a new round: tell the community it
// is open. Called by `resolveInputRounds` and never throws (`notify` doesn't).
export async function notifyRoundOpened(communityId: string, roundId: string, questionCount: number) {
  await notify({
    category: "input_round_open",
    recipientIds: await communityMemberIds(communityId),
    push: {
      title: "A new round of questions is open",
      body: questionCount === 1 ? "There is 1 question to answer, if you'd like to." : `There are ${questionCount} questions to answer, if you'd like to.`,
      url: ROUNDS_URL,
      tag: `round:${roundId}`,
    },
  });
}

// A round "closes" only when the next one replaces it, and a cutoff with nothing
// queued makes no round at all, so a round with nothing waiting behind it is not
// about to close and nobody is told it is. Where something is waiting and the
// next cutoff is under a day away, once per round, anyone who has not answered
// a single one of its questions (that they didn't ask themselves) is nudged.
// Answering any is "having answered": every question is independently optional,
// and a member who answered what they could has done what the round asks.
//
// The marker is claimed in the UPDATE that checks it, before anything is sent,
// so two overlapping runs can't both send and a failed send isn't retried every
// five minutes. It reuses the opening push's tag, so on a device still showing
// that one it replaces it.
export async function remindInputRoundClosing(): Promise<{ checked: number; reminded: number }> {
  const now = new Date();
  const soon = new Date(now.getTime() + ROUND_CLOSING_LEAD_MS);

  const due = await db
    .select({ id: community.id })
    .from(community)
    .where(
      and(
        isNotNull(community.nextInputRoundCutoffAt),
        gt(community.nextInputRoundCutoffAt, now),
        lte(community.nextInputRoundCutoffAt, soon),
      ),
    );

  let reminded = 0;
  for (const c of due) {
    const round = await getCurrentRound(c.id);
    if (!round || round.closingRemindedAt) continue;

    const [waiting] = await db
      .select({ id: question.id })
      .from(question)
      .innerJoin(task, eq(question.taskId, task.id))
      .where(and(isNull(question.roundId), eq(task.communityId, c.id)))
      .limit(1);
    if (!waiting) continue;

    const [claimed] = await db
      .update(inputRound)
      .set({ closingRemindedAt: now })
      .where(and(eq(inputRound.id, round.id), isNull(inputRound.closingRemindedAt)))
      .returning({ id: inputRound.id });
    if (!claimed) continue;

    const questions = await db.select({ id: question.id, askedBy: question.askedBy }).from(question).where(eq(question.roundId, round.id));
    if (questions.length === 0) continue;
    const answered = await db
      .select({ memberId: questionResponse.memberId })
      .from(questionResponse)
      .where(
        inArray(
          questionResponse.questionId,
          questions.map((q) => q.id),
        ),
      );
    const answeredBy = new Set(answered.map((r) => r.memberId));

    const recipientIds = (await communityMemberIds(c.id)).filter(
      (id) => !answeredBy.has(id) && questions.some((q) => q.askedBy !== id),
    );
    if (recipientIds.length === 0) continue;

    await notify({
      category: "input_round_closing",
      recipientIds,
      push: {
        title: "This round of questions closes within a day",
        body: "You haven't answered any of them yet, if you'd like to.",
        url: ROUNDS_URL,
        tag: `round:${round.id}`,
      },
    });
    reminded++;
  }

  return { checked: due.length, reminded };
}
