import Link from "next/link";
import { redirect } from "next/navigation";
import { CARD, INPUT, LABEL } from "@/components/ui/kit";
import { Field } from "@/components/ui/Form";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { canInitiateCycle } from "@/lib/cycles";
import { loginUrl } from "@/lib/login-destination";
import {
  isAnnouncementTaskHolder,
  listMyAnnouncementCycles,
  listMyCoordinatedBranches,
  listMyHeldTasksForMessaging,
  messageFieldKeys,
} from "@/lib/messages";
import { publicAppUrl } from "@/lib/public-url";
import { getViewingContext } from "@/lib/view-as";
import { getLiveVoice } from "@/lib/voice";
import { emailLook } from "@/lib/voice/theme";
import MessageForm from "./MessageForm";

export const dynamic = "force-dynamic";

// Writing a message (docs/plans/community-voice-plan.md §5): one screen per
// audience, each with the one composer. /messages itself is the log, and links
// here (docs/ui-guidelines.md §4: a form with a preview is its own screen).

type Audience = "branch" | "task_holders" | "arrival_window" | "cycle" | "community";

const AUDIENCE: Record<Audience, { title: string; choose: string; description: string; sendLabel: string; who: string }> = {
  branch: {
    title: "Message a branch",
    choose: "A branch you coordinate",
    description: "Goes to everyone in the branch you choose.",
    sendLabel: "Send to the branch",
    who: "Everyone in the branch you chose",
  },
  task_holders: {
    title: "Message the people holding a task with you",
    choose: "Everyone holding a task with you",
    description: "Goes to everyone else holding the task you choose.",
    sendLabel: "Send to the co-holders",
    who: "Everyone else holding the task",
  },
  arrival_window: {
    title: "Message people arriving in a window",
    choose: "People arriving in a window",
    description: "Goes to everyone marked coming or maybe for the current event whose arrival date falls in these dates.",
    sendLabel: "Send to the arrivals",
    who: "Everyone arriving in those dates",
  },
  cycle: {
    title: "Message an event roster",
    choose: "An event roster",
    description:
      "Goes to members who've said they're coming, maybe, or both, for the event you choose. The two groups often need different messages.",
    sendLabel: "Send to the roster",
    who: "The people on the roster you chose",
  },
  community: {
    title: "Send an announcement",
    choose: "Everyone: an announcement",
    description: "Goes to every member of the community. One text for everyone, so it can't name each person.",
    sendLabel: "Send the announcement",
    who: "Every member",
  },
};

export default async function NewMessagePage({ searchParams }: { searchParams: Promise<{ to?: string }> }) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());
  const { to } = await searchParams;

  const [branches, heldTasks, canWindow, canAnnounce, rosterCycles] = await Promise.all([
    listMyCoordinatedBranches(viewing),
    listMyHeldTasksForMessaging(viewing),
    canInitiateCycle(viewing),
    isAnnouncementTaskHolder(viewing),
    listMyAnnouncementCycles(viewing),
  ]);
  const available: Audience[] = [
    ...(branches.length > 0 ? (["branch"] as const) : []),
    ...(heldTasks.length > 0 ? (["task_holders"] as const) : []),
    ...(canWindow ? (["arrival_window"] as const) : []),
    ...(rosterCycles.length > 0 ? (["cycle"] as const) : []),
    ...(canAnnounce ? (["community"] as const) : []),
  ];

  const audience = available.find((a) => a === to) ?? (available.length === 1 ? available[0] : null);
  if (!audience) {
    return (
      <Page width="form">
        <PageHeader title="Write a message" description="Who is it for?" back={{ href: "/messages", label: "Messages" }} />
        {available.length === 0 ? (
          <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
            You can&rsquo;t send to anyone at the moment. Coordinating a branch, holding a task with someone, being able
            to start an event, or holding an announcement task each lets you write to the people it covers.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {available.map((a) => (
              <li key={a}>
                <Link href={`/messages/new?to=${a}`} className={`${CARD} block hover:bg-[var(--surface-sunken)]`}>
                  <span className="text-[length:var(--text-body)] font-medium text-[var(--text)]">{AUDIENCE[a].choose}</span>
                  <span className="mt-0.5 block text-[length:var(--text-meta)] text-[var(--text-muted)]">{AUDIENCE[a].description}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Page>
    );
  }

  const voice = await getLiveVoice(viewing.communityId);
  const copy = AUDIENCE[audience];
  const announcement = audience === "community";
  const fields = messageFieldKeys(audience);
  const sampleName = "Dana";
  const repliesGoTo = voice.replyTo.trim() || voice.contactAddress.trim() || null;

  return (
    <Page width="form">
      <PageHeader
        title={copy.title}
        description={copy.description}
        back={{ href: available.length > 1 ? "/messages/new" : "/messages", label: available.length > 1 ? "Who it's for" : "Messages" }}
      />
      <MessageForm
        scope={audience}
        sendLabel={copy.sendLabel}
        repliesGoTo={repliesGoTo}
        audience={<AudienceFields audience={audience} branches={branches} heldTasks={heldTasks} rosterCycles={rosterCycles} />}
        composer={{
          fields,
          bodyHint: announcement
            ? "Everyone gets the same text."
            : "Each person gets their own copy; write {name} where their name should go.",
          sampleValues: { writer: viewing.name, community: voice.communityName, ...(announcement ? {} : { name: sampleName }) },
          baseUrl: publicAppUrl(),
          terms: voice.words,
          envelope: {
            kind: "member_message",
            sender: voice.sender,
            communityName: voice.communityName,
            signature: voice.signature,
            contactLine: voice.contactLine,
            look: emailLook(voice, publicAppUrl()),
            writer: viewing.name,
            category: announcement ? "community_announcement" : "targeted_message",
            toLabel: announcement ? "Every member" : `Each person, by name (${sampleName} in this example)`,
          },
          pushTitle: announcement ? `Announcement from ${viewing.name}` : `Message from ${viewing.name}`,
          arrival: (
            <>
              Sent as {voice.sender}, written by you: the footer says &ldquo;Written by {viewing.name} for {voice.communityName}&rdquo;.{" "}
              {copy.who} can read it under Messages, gets a notification if they turned those on, and an email if they
              have email on for {announcement ? "announcements" : "messages"}.
            </>
          ),
        }}
      />
    </Page>
  );
}

function AudienceFields({
  audience,
  branches,
  heldTasks,
  rosterCycles,
}: {
  audience: Audience;
  branches: { id: string; name: string }[];
  heldTasks: { id: string; title: string }[];
  rosterCycles: { id: string; name: string }[];
}) {
  switch (audience) {
    case "branch":
      return (
        <Field id="msg-branch" label="Branch">
          <select id="msg-branch" name="branchId" required className={INPUT}>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </Field>
      );
    case "task_holders":
      return (
        <Field id="msg-task" label="Task">
          <select id="msg-task" name="taskId" required className={INPUT}>
            {heldTasks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>
        </Field>
      );
    case "arrival_window":
      return (
        <div className="flex flex-wrap gap-4">
          <label className="flex flex-col gap-1">
            <span className={LABEL}>Arriving from</span>
            <input type="date" name="start" required className={`${INPUT} w-fit`} />
          </label>
          <label className="flex flex-col gap-1">
            <span className={LABEL}>To</span>
            <input type="date" name="end" required className={`${INPUT} w-fit`} />
          </label>
        </div>
      );
    case "cycle":
      return (
        <>
          <Field id="msg-cycle" label="Event">
            <select id="msg-cycle" name="cycleId" required className={INPUT}>
              {rosterCycles.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <fieldset className="flex flex-wrap gap-4">
            <legend className={`${LABEL} mb-1`}>Who on the roster</legend>
            <label className="flex items-center gap-1.5 text-[length:var(--text-body)] text-[var(--text)]">
              <input type="checkbox" name="segments" value="coming" defaultChecked />
              Coming
            </label>
            <label className="flex items-center gap-1.5 text-[length:var(--text-body)] text-[var(--text)]">
              <input type="checkbox" name="segments" value="maybe" defaultChecked />
              Maybe
            </label>
          </fieldset>
        </>
      );
    case "community":
      return null;
  }
}
