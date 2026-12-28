import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  accompaniment,
  admission,
  community,
  cycle,
  grantPause,
  member,
  outboundMessage,
  task,
  taskAssignment,
  taskNomination,
} from "@/db/schema";
import { attentionReasonText, waitingCountText, type Duty } from "../attention/compute";
import { dutyHref } from "../attention/duty-links";
import { formatExactDate } from "../dates";
import { formatEventDates } from "../event-dates";
import type { CategoryKey } from "../notifications/catalogue";
import { publicAppUrl } from "../public-url";
import type { EmailKindId } from "./kinds";

// Making an owed email again from what its row holds (community-voice plan §4.4,
// step E4). One function per kind, used for the first attempt and every later one,
// so a retry can't say something the first attempt didn't. Domain modules and the
// mailer are imported when needed, because most of them send emails themselves.

/** What each kind's row holds besides who it is to. Ids and plain facts only: never a token, a link or a text. */
export type EmailParams = {
  task_nomination: { nominationId: string };
  nomination_reminder: { nominationId: string };
  // `due`: the day the confirmation falls due.
  task_confirmation_upcoming: { taskId: string; due: string };
  task_confirmation_due: { taskId: string; due: string };
  // `count`: how many were waiting when it was sent.
  duty_waiting: { taskId: string; duty: Duty; count: number };
  held_task_flagged: { taskId: string };
  backstop_hard_flag: { taskId: string };
  support_request: { aboutArrivalId: string; askerId: string };
  accompanier_named: { accompanimentId: string; holderId: string };
  event_opened: { cycleId: string };
  member_message: { messageId: string; repliesToWriter: boolean };
  admission_received: Record<never, never>;
  admission_accepted: { signInInvited: boolean; accompaniment: boolean };
  interview_invited: Record<never, never>;
  interview_confirmed: Record<never, never>;
  asked_for_more: { application: boolean; interview: boolean };
} & Record<ObjectionNotice, ObjectionParams>;

export type ObjectionNotice = Extract<EmailKindId, `objection_${string}`>;
// `conflictReport`: the notice leads to the conflict reports, not to the task.
export type ObjectionParams = { taskId: string; conflictReport?: boolean; pauseEnd?: string };

export type OwedKind = keyof EmailParams;

/**
 * Kinds that are never owed. The credentials expire, and asking again is the
 * person's own act. The other two are sent while somebody waits for the answer:
 * that screen says whether it went, and keeps its own record.
 */
export type NeverOwed = Exclude<EmailKindId, OwedKind>;
export const NEVER_OWED: Record<NeverOwed, true> = {
  login_link: true,
  email_verification: true,
  member_invite: true,
  admission_declined: true,
};

export type Rebuilt = {
  // Resolves to the mailer's "sent" or "logged".
  send: () => Promise<unknown>;
  // True when it is no longer worth sending. Only a later attempt asks: the first
  // is sent because something has just happened.
  stale?: boolean;
  // For a kind sent under more than one category: this one's.
  category?: CategoryKey;
  // Run once it has been accepted.
  after?: () => Promise<unknown>;
};

type To = { address: string; memberId: string | null; arrivalId: string | null; owedSince: Date };
// Null when what it was about is gone.
type Rebuild<K extends OwedKind> = (params: EmailParams[K], to: To) => Promise<Rebuilt | null>;

const DAY_MS = 86_400_000;
const mailer = () => import("../mailer");

async function nameOf(memberId: string): Promise<string | null> {
  const [row] = await db.select({ name: member.name }).from(member).where(eq(member.id, memberId));
  return row?.name ?? null;
}

async function communityName(communityId: string, otherwise = "the community"): Promise<string> {
  const [row] = await db.select({ name: community.name }).from(community).where(eq(community.id, communityId));
  return row?.name ?? otherwise;
}

async function taskRow(taskId: string) {
  const [row] = await db.select({ id: task.id, title: task.title, status: task.status }).from(task).where(eq(task.id, taskId));
  return row ?? null;
}

async function loadNomination(id: string) {
  const [nomination] = await db.select().from(taskNomination).where(eq(taskNomination.id, id));
  if (!nomination) return null;
  const [about, nominator] = await Promise.all([taskRow(nomination.taskId), nameOf(nomination.nominatedBy)]);
  if (!about) return null;
  return {
    nomination,
    title: about.title,
    nominator: nominator ?? "Someone",
    stale: nomination.status !== "pending" || nomination.respondByDeadline <= new Date(),
  };
}

const confirmation =
  (due: boolean): Rebuild<"task_confirmation_upcoming" | "task_confirmation_due"> =>
  async (params, to) => {
    const about = await taskRow(params.taskId);
    if (!about || !to.memberId) return null;
    const memberId = to.memberId;
    const [seat] = await db
      .select({ lastConfirmedAt: taskAssignment.lastConfirmedAt, lapsedAt: taskAssignment.confirmationLapsedAt })
      .from(taskAssignment)
      .where(and(eq(taskAssignment.taskId, params.taskId), eq(taskAssignment.memberId, memberId)));
    return {
      stale: !seat || seat.lapsedAt !== null || seat.lastConfirmedAt > to.owedSince || about.status === "done",
      send: async () =>
        (await mailer()).sendTaskConfirmationEmail(to.address, {
          memberId,
          taskTitle: about.title,
          dueLabel: params.due,
          due,
          taskUrl: `${publicAppUrl()}/tasks/${about.id}`,
        }),
    };
  };

const objection =
  (kind: ObjectionNotice): Rebuild<ObjectionNotice> =>
  async (params, to) => {
    const about = await taskRow(params.taskId);
    if (!about || !to.memberId) return null;
    const memberId = to.memberId;
    let stale = false;
    if (kind === "objection_grants_paused") {
      const [pause] = await db
        .select({ taskId: grantPause.taskId })
        .from(grantPause)
        .where(and(eq(grantPause.taskId, about.id), eq(grantPause.memberId, memberId)));
      stale = !pause;
    }
    if (params.pauseEnd) stale = params.pauseEnd < new Date().toISOString().slice(0, 10);
    return {
      stale,
      send: async () =>
        (await mailer()).sendEmailOfKind(
          to.address,
          kind,
          {
            task: about.title,
            task_link: params.conflictReport ? "/conflict-reports" : `/tasks/${about.id}`,
            ...(params.pauseEnd ? { pause_end: params.pauseEnd } : {}),
          },
          { memberId, logFallback: `objection notice (${kind}) for ${to.address}` },
        ),
    };
  };

async function loadArrival(to: To) {
  if (!to.arrivalId) return null;
  const [arrival] = await db.select().from(admission).where(eq(admission.id, to.arrivalId));
  if (!arrival) return null;
  const { admissionLink } = await import("../recruitment/admission");
  return {
    arrival,
    // Settled one way or another: nothing is still being asked of them.
    settled: Boolean(arrival.admittedMemberId || arrival.declinedAt || arrival.withdrawnAt),
    common: { name: arrival.name, communityName: await communityName(arrival.communityId), statusUrl: admissionLink(arrival.token) },
  };
}

const REBUILDS: { [K in OwedKind]: Rebuild<K> } = {
  async task_nomination(params, to) {
    const found = await loadNomination(params.nominationId);
    if (!found || !to.memberId) return null;
    const { issueNominationLinks, retireNominationLinks } = await import("../tasks/nominations");
    const memberId = to.memberId;
    let kept: string[] = [];
    return {
      stale: found.stale,
      send: async () => {
        // The answer links are single-use tokens stored only as hashes, so each
        // attempt makes its own.
        const links = await issueNominationLinks(found.nomination);
        kept = links.tokens;
        return (await mailer()).sendTaskNominationEmail(to.address, {
          memberId,
          nominatorName: found.nominator,
          taskTitle: found.title,
          message: found.nomination.message,
          // What is left of the window, which on the first attempt is all of it.
          responseDays: Math.max(1, Math.ceil((found.nomination.respondByDeadline.getTime() - Date.now()) / DAY_MS)),
          acceptUrl: links.acceptUrl,
          declineUrl: links.declineUrl,
          notNowUrl: links.notNowUrl,
        });
      },
      // Only now: an earlier attempt that seemed to fail may have arrived, and its
      // links have to work until there are others.
      after: () => retireNominationLinks(params.nominationId, kept),
    };
  },

  async nomination_reminder(params, to) {
    const found = await loadNomination(params.nominationId);
    if (!found || !to.memberId) return null;
    const memberId = to.memberId;
    return {
      stale: found.stale,
      send: async () =>
        (await mailer()).sendNominationReminderEmail(to.address, {
          memberId,
          nominatorName: found.nominator,
          taskTitle: found.title,
          dashboardUrl: `${publicAppUrl()}/dashboard`,
        }),
    };
  },

  task_confirmation_upcoming: confirmation(false),
  task_confirmation_due: confirmation(true),

  async duty_waiting(params, to) {
    const [about] = await db
      .select({ id: task.id, title: task.title, status: task.status, cycleId: task.cycleId })
      .from(task)
      .where(eq(task.id, params.taskId));
    if (!about || !to.memberId) return null;
    const memberId = to.memberId;
    const { isStillWaitingOn } = await import("../attention/notices");
    return {
      stale: about.status === "done" || !(await isStillWaitingOn(memberId, about.id, params.duty)),
      send: async () =>
        (await mailer()).sendDutyWaitingEmail(to.address, {
          memberId,
          taskTitle: about.title,
          waiting: waitingCountText(params.duty, params.count),
          listUrl: dutyHref(params.duty, about),
        }),
    };
  },

  // Says why the task is flagged now, which on a later attempt may be a newer reason.
  async held_task_flagged(params, to) {
    const [about] = await db
      .select({ id: task.id, title: task.title, status: task.status, attentionLevel: task.attentionLevel, attentionReason: task.attentionReason })
      .from(task)
      .where(eq(task.id, params.taskId));
    if (!about || !to.memberId) return null;
    const reason = attentionReasonText(about, formatExactDate);
    if (!reason) return null;
    const memberId = to.memberId;
    const [seat] = await db
      .select({ memberId: taskAssignment.memberId })
      .from(taskAssignment)
      .where(and(eq(taskAssignment.taskId, about.id), eq(taskAssignment.memberId, memberId), eq(taskAssignment.isShadow, false)));
    return {
      stale: !seat || about.status === "done" || about.attentionLevel === "ok",
      send: async () =>
        (await mailer()).sendHeldTaskFlaggedEmail(to.address, { memberId, taskTitle: about.title, reason, taskUrl: `/tasks/${about.id}` }),
    };
  },

  async backstop_hard_flag(params, to) {
    const about = await taskRow(params.taskId);
    if (!about || !to.memberId) return null;
    const memberId = to.memberId;
    const [holder] = await db
      .select({ memberId: taskAssignment.memberId })
      .from(taskAssignment)
      .where(and(eq(taskAssignment.taskId, about.id), eq(taskAssignment.isShadow, false), eq(taskAssignment.isOutgoing, false)))
      .limit(1);
    return {
      stale: Boolean(holder) || about.status === "done",
      send: async () =>
        (await mailer()).sendBackstopHardFlagEmail(to.address, { memberId, taskTitle: about.title, taskUrl: `/tasks/${about.id}` }),
    };
  },

  async support_request(params, to) {
    const [about] = await db.select().from(admission).where(eq(admission.id, params.aboutArrivalId));
    const asker = await nameOf(params.askerId);
    if (!about || !asker || !to.memberId) return null;
    const memberId = to.memberId;
    const { supportLink } = await import("../recruitment/support");
    return {
      stale: Boolean(about.admittedMemberId || about.declinedAt || about.withdrawnAt),
      send: async () =>
        (await mailer()).sendSupportRequestEmail(to.address, {
          memberId,
          askerName: asker,
          communityName: await communityName(about.communityId),
          supportUrl: supportLink(about.supportToken),
        }),
    };
  },

  async accompanier_named(params, to) {
    const [row] = await db.select().from(accompaniment).where(eq(accompaniment.id, params.accompanimentId));
    const holder = await nameOf(params.holderId);
    if (!row || !holder || !to.memberId) return null;
    const [seat] = await db
      .select({ memberId: taskAssignment.memberId })
      .from(taskAssignment)
      .where(and(eq(taskAssignment.taskId, row.taskId), eq(taskAssignment.memberId, params.holderId), eq(taskAssignment.isShadow, false)));
    const newcomer = await nameOf(to.memberId);
    return {
      stale: row.endedAt !== null || !seat,
      send: async () =>
        (await mailer()).sendAccompanierNamedEmail(to.address, {
          name: newcomer ?? "there",
          communityName: await communityName(row.communityId),
          accompanierName: holder,
          dashboardUrl: `${publicAppUrl()}/dashboard`,
        }),
    };
  },

  async event_opened(params, to) {
    const [opened] = await db.select().from(cycle).where(eq(cycle.id, params.cycleId));
    if (!opened || !to.memberId) return null;
    const memberId = to.memberId;
    return {
      stale: opened.closedAt !== null,
      send: async () =>
        (await mailer()).sendEventOpenedEmail(to.address, {
          memberId,
          communityName: await communityName(opened.communityId, "your community"),
          eventName: opened.name,
          dates: formatEventDates(opened.startDate, opened.endDate),
          url: `${publicAppUrl()}/getting-started/event/${opened.id}`,
        }),
    };
  },

  async member_message(params, to) {
    const [message] = await db.select().from(outboundMessage).where(eq(outboundMessage.id, params.messageId));
    if (!message || !to.memberId) return null;
    const { messageEmailFor } = await import("../messages");
    const mail = await messageEmailFor(message, to.memberId, params.repliesToWriter);
    return { category: mail.category, send: async () => (await mailer()).sendOutboundMessageEmail(to.address, mail) };
  },

  async admission_received(_params, to) {
    const found = await loadArrival(to);
    if (!found) return null;
    return { stale: found.settled, send: async () => (await mailer()).sendAdmissionReceivedEmail(to.address, found.common) };
  },

  async admission_accepted(params, to) {
    const found = await loadArrival(to);
    if (!found) return null;
    return {
      send: async () =>
        (await mailer()).sendAdmissionAcceptedEmail(to.address, { ...found.common, ...params, loginUrl: `${publicAppUrl()}/login` }),
    };
  },

  async interview_invited(_params, to) {
    const found = await loadArrival(to);
    if (!found) return null;
    return {
      stale: found.settled || found.arrival.interviewScheduledAt !== null,
      send: async () => (await mailer()).sendInterviewInviteEmail(to.address, found.common),
    };
  },

  async interview_confirmed(_params, to) {
    const found = await loadArrival(to);
    if (!found) return null;
    const { interviewAppointment } = await import("../recruitment/interviews");
    const appointment = await interviewAppointment(found.arrival);
    if (!appointment) return null;
    return {
      stale: found.settled || appointment.start <= new Date(),
      send: async () =>
        (await mailer()).sendInterviewConfirmedEmail(to.address, {
          ...found.common,
          whenText: appointment.whenText,
          companions: appointment.companions,
        }),
    };
  },

  async asked_for_more(params, to) {
    const found = await loadArrival(to);
    if (!found) return null;
    return { stale: found.settled, send: async () => (await mailer()).sendAskedForMoreEmail(to.address, { ...found.common, ...params }) };
  },

  objection_round_opened: objection("objection_round_opened"),
  objection_round_on_you: objection("objection_round_on_you"),
  objection_round_endorsed: objection("objection_round_endorsed"),
  objection_round_not_endorsed: objection("objection_round_not_endorsed"),
  objection_round_seated: objection("objection_round_seated"),
  objection_grants_paused: objection("objection_grants_paused"),
  objection_grants_back_expired: objection("objection_grants_back_expired"),
  objection_grants_back_lifted: objection("objection_grants_back_lifted"),
  objection_grants_back_settled: objection("objection_grants_back_settled"),
  objection_to_handle: objection("objection_to_handle"),
  objection_pause_lifted: objection("objection_pause_lifted"),
  objection_pause_expiring: objection("objection_pause_expiring"),
};

export const OWED_KINDS = Object.keys(REBUILDS) as OwedKind[];

export function isOwedKind(id: string): id is OwedKind {
  return Object.hasOwn(REBUILDS, id);
}

export function rebuildEmail(kind: OwedKind, params: unknown, to: To): Promise<Rebuilt | null> {
  return (REBUILDS[kind] as Rebuild<OwedKind>)(params as EmailParams[OwedKind], to);
}
