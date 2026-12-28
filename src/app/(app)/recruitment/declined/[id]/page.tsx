import { notFound, redirect } from "next/navigation";
import { CARD } from "@/components/ui/kit";
import FlashBanner from "@/components/ui/FlashBanner";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { renderContentText } from "@/lib/content";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import { loginUrl } from "@/lib/login-destination";
import { publicAppUrl } from "@/lib/public-url";
import { getDeclineView, type DeclineView } from "@/lib/recruitment/decline-message";
import { getViewingContext } from "@/lib/view-as";
import { getViewerClock } from "@/lib/view-clock";
import { getLiveVoice } from "@/lib/voice";
import { emailLook } from "@/lib/voice/theme";
import DeclineForm from "./DeclineForm";

export const dynamic = "force-dynamic";

// Telling a declined person, as the community (docs/plans/community-voice-plan.md
// §5.2, step C1). Reached from the to-do list, the Recruitment page and the
// application. Until someone tells them it is the composer; afterwards, how they
// were told and by whom.

export default async function DeclinedPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  const { real, viewing, viewAs } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());
  const { id } = await params;
  const { notice } = await searchParams;

  let view: DeclineView;
  try {
    view = await getDeclineView(viewing, id);
  } catch (err) {
    if (err instanceof ForbiddenError) redirect("/dashboard");
    if (err instanceof NotFoundError) notFound();
    throw err;
  }
  const [voice, clock] = await Promise.all([getLiveVoice(viewing.communityId), getViewerClock()]);
  const { arrival, told } = view;

  return (
    <Page width="form">
      <PageHeader
        title={told ? `${arrival.name} has been told` : `Tell ${arrival.name}`}
        description={
          told
            ? undefined
            : `${arrival.name} wasn't accepted${arrival.declinedAt ? ` (${clock.date(arrival.declinedAt)})` : ""}. Tell them as the community, in your own words: it stays on the joining to-do list until someone does.`
        }
        back={{ href: "/recruitment", label: "Recruitment" }}
      />
      <FlashBanner notice={notice} />

      {told ? (
        <Told told={told} name={arrival.name} community={voice.communityName} terms={voice.words} clock={clock} />
      ) : viewAs ? (
        <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">Viewing as someone else, nothing can be sent.</p>
      ) : (
        <DeclineForm
          arrivalId={arrival.id}
          name={arrival.name}
          composer={{
            fields: { subject: "decline.subject", body: "decline.body" },
            subjectDefault: view.subjectDefault,
            bodyDefault: view.bodyDefault,
            bodyRows: 10,
            bodyHint: "Starts from the community's own starting point, set under Settings → Recruitment. Change it as you see fit.",
            sampleValues: {
              name: arrival.name,
              community: voice.communityName,
              page_link: `${publicAppUrl()}/admission/their-own-link`,
            },
            baseUrl: publicAppUrl(),
            terms: voice.words,
            envelope: {
              kind: "admission_declined",
              sender: voice.sender,
              communityName: voice.communityName,
              signature: voice.signature,
              contactLine: voice.contactLine,
              look: emailLook(voice, publicAppUrl()),
              toLabel: `${arrival.name} <${arrival.email}>`,
            },
            arrival: (
              <>
                Sent to {arrival.email} as {voice.sender}, signed by the community, not by you. Their page link is
                their own; the one shown here is a sample.
              </>
            ),
          }}
        />
      )}
    </Page>
  );
}

function Told({
  told,
  name,
  community,
  terms,
  clock,
}: {
  told: NonNullable<DeclineView["told"]>;
  name: string;
  community: string;
  terms: Record<string, string>;
  clock: Awaited<ReturnType<typeof getViewerClock>>;
}) {
  const when = clock.dateTime(told.at);
  if (told.how === "before") {
    return (
      <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
        Declined before the community&rsquo;s decline message existed, so there is no record of how they were told.
      </p>
    );
  }
  if (told.how === "handled" || !told.subject || !told.body) {
    return (
      <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
        {told.by ?? "Someone"} marked {name} as told another way on {when}. Nothing was sent.
      </p>
    );
  }
  // The message as they read it, with their own page link left as a description: it is theirs alone.
  const values = { name, community, page_link: "(their own page)" };
  let subject = told.subject;
  let body = told.body;
  try {
    subject = renderContentText("decline.subject", told.subject, values, { terms });
    body = renderContentText("decline.body", told.body, values, { terms });
  } catch {
    // Checked when it was sent; if a later change to the field refuses it, show it as written.
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
        {told.by ?? "Someone"} sent this on {when}:
      </p>
      <div className={CARD}>
        <p className="text-[length:var(--text-body)] font-medium text-[var(--text)]">{subject}</p>
        <p className="mt-2 whitespace-pre-wrap break-words text-[length:var(--text-body)] text-[var(--text)]">{body}</p>
      </div>
    </div>
  );
}
