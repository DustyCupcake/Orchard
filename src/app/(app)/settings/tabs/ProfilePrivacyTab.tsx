import Link from "next/link";
import type {
  consentPurpose as consentPurposeTable,
  profileQuestion as profileQuestionTable,
  traitAxis as traitAxisTable,
} from "@/db/schema";
import { KITCHEN_SIGNAL_LABELS } from "@/lib/profile-questions/questions";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { BUTTON_SECONDARY } from "@/components/ui/kit";
import { SettingsPanel, SettingsRow, SettingsSection } from "../ui";
import { deleteConsentPurposeAction } from "../actions";
import { audienceLine, type NameMaps, type Rule } from "../question-audience";
import KitchenQuestionsPanel from "../KitchenQuestionsPanel";

const GUIDE = "https://github.com/DustyCupcake/Orchard/blob/main/docs/running-orchard-responsibly.md";

// The most content-heavy tab on the screen, and the one that most needed
// breaking up: four quite different mechanisms (questions, axes, access
// rules, consent purposes) were four `18px` headings inside one
// `gap-8` column, so a reader looking for "who can read this field" had
// to scroll past every trait axis to find out. Each is now its own
// section with its own explanation of what it's for and what happens if
// you get it wrong — the explanations were already written and good, they
// were just competing for the same visual weight as the controls.
//
// Note what is *not* here any more, and the four columns of it are the
// other half of this: naming a Sensitive-data column as a rule's target,
// marking a question restricted after the fact, the "add a group
// afterwards is a no-op" ordering note, and the demographic indicator
// category. All four were consequences of the fixed `member` columns, and
// they went when the columns did (migration 0080). What replaces them is
// one decision at creation time — restricted, with its audience, in the
// same form — on the question's own screen.
export default function ProfilePrivacyTab({
  profileQuestions,
  traitAxes,
  rules,
  consentPurposes,
  authorized,
  mayCopyData,
  currentPhases,
  kitchenEnabled,
  questionLabelById,
  ruleTaskNameById,
  tierNameById,
}: {
  profileQuestions: (typeof profileQuestionTable.$inferSelect)[];
  traitAxes: (typeof traitAxisTable.$inferSelect)[];
  rules: Rule[];
  consentPurposes: (typeof consentPurposeTable.$inferSelect)[];
  /** Whether the reader is an Admin, who is offered the ways to change things. */
  authorized: boolean;
  /** Whether the reader holds the Admins task, rather than standing in for it. */
  mayCopyData: boolean;
  // The phase names of the event this member is currently looking at, so
  // a phase-scoped question for a phase this event doesn't have can say
  // so instead of sitting in the list looking broken.
  currentPhases: Set<string>;
  // Whether the Kitchen module is on, which is when its dietary
  // questions are worth setting up.
  kitchenEnabled: boolean;
  questionLabelById: Map<string, string>;
  ruleTaskNameById: Map<string, string>;
  tierNameById: Map<string, string>;
}) {
  const maps: NameMaps = { ruleTaskNameById, tierNameById };
  return (
    <div className="flex flex-col gap-10">
      {kitchenEnabled && <KitchenQuestionsPanel questions={profileQuestions} />}
      <ProfileQuestionsSection
        profileQuestions={profileQuestions}
        rules={rules}
        maps={maps}
        authorized={authorized}
        currentPhases={currentPhases}
      />
      <TraitAxesSection traitAxes={traitAxes} authorized={authorized} />
      <ConsentPurposesSection
        consentPurposes={consentPurposes}
        authorized={authorized}
        questionLabelById={questionLabelById}
      />
      <SettingsSection
        id="data-copies"
        title="Copies of a member's data"
        description="Every member can download their own data from Profile → Privacy and consent. For somebody who asks and can't sign in, whoever holds the Admins task can make a smaller copy, of what the app shows every member."
        action={mayCopyData && <AddLink href="/settings/data-copy">Copy a member&rsquo;s data</AddLink>}
      >
        {null}
      </SettingsSection>
      <SettingsSection
        id="erasure"
        title="Erase a person's data"
        description="Members can leave by themselves, from Profile → Privacy and consent. For anybody else who asks, such as somebody who applied, wrote to you or can't sign in, whoever holds the Admins task can find and erase what is kept about them."
        action={mayCopyData && <AddLink href="/settings/erase">Erase a person&rsquo;s data</AddLink>}
      >
        {null}
      </SettingsSection>
      <SettingsSection
        id="data-duties"
        title="What the law asks of you"
        description={
          <>
            For the community&rsquo;s board and whoever runs the server: agreements with the companies you use, what to do when data leaks,
            and how to answer requests. Read{" "}
            <a href={GUIDE} target="_blank" rel="noopener noreferrer" className="text-[var(--accent-1)] hover:underline">
              Running Orchard responsibly
            </a>
            .
          </>
        }
      >
        {null}
      </SettingsSection>
    </div>
  );
}

function ProfileQuestionsSection({
  profileQuestions,
  rules,
  maps,
  authorized,
  currentPhases,
}: {
  profileQuestions: (typeof profileQuestionTable.$inferSelect)[];
  rules: Rule[];
  maps: NameMaps;
  /** Whether the reader is an Admin, who is offered the ways to change things. */
  authorized: boolean;
  currentPhases: Set<string>;
}) {
  // One index rather than a filter per card: a community has a handful of
  // restricted questions and a couple of dozen cards, and the audience line
  // is on every collapsed card, so this is computed once for all of them.
  const rulesByQuestion = new Map<string, Rule[]>();
  for (const r of rules) {
    const list = rulesByQuestion.get(r.questionId);
    if (list) list.push(r);
    else rulesByQuestion.set(r.questionId, [r]);
  }
  const cardProps = (q: typeof profileQuestionTable.$inferSelect) => ({
    question: q,
    rules: rulesByQuestion.get(q.id) ?? [],
    maps,
    authorized,
  });
  // Archived questions are not part of the standing/per-event lists
  // below — they get their own consolidated group at the end of the
  // section instead, so the main flow is the questions that are still
  // being asked. `page.tsx` loads them with `includeArchived: true`.
  const archivedQuestions = profileQuestions.filter((q) => q.archivedAt !== null);

  return (
    <SettingsSection
      id="profile-questions"
      title="Profile questions"
      description="Standing facts about a member — once-ever (an emergency contact), per-event, or tied to one phase name. Everyone's outstanding questions are answered at /questions, which is also where a member lands after saying they're coming to an event."
      action={authorized && <AddLink href="/settings/questions/new">Add a question</AddLink>}
    >
      {profileQuestions.length === 0 ? (
        <SettingsPanel title="This community has no questions yet">
          <p className="max-w-[620px] text-[length:var(--text-body)] text-[var(--text-muted)]">
            There is a suggested set to start from: who someone is, what they can do, and a few answers
            the whole community must not read. You choose which to keep before anything is added.
          </p>
          {authorized && (
            <Link href="/settings/questions/starter" className={`${BUTTON_SECONDARY} w-fit`}>
              Review the starter set
            </Link>
          )}
        </SettingsPanel>
      ) : null}

      {/* The general mechanics are long and true and nobody needs them on
          every visit, so they live behind a disclosure. Previously they
          were three paragraphs of wall text above the questions, which is
          what made this section feel like a wall rather than a list. The
          per-category blurbs below carry only what is specific to that
          category. */}
      <SettingsPanel>
        <details>
          <summary className="cursor-pointer text-[length:var(--text-body)] font-medium text-[var(--accent-1)]">
            How privacy and consent work for these questions
          </summary>
          <div className="mt-2 flex max-w-[720px] flex-col gap-2">
            <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
              A question is either <strong>readable by the whole community</strong> or{" "}
              <strong>restricted</strong>, and which one it is gets decided once, when it is created.
              It can&rsquo;t be flipped afterwards, because un-restricting a question would make every
              answer given so far readable by everyone — including answers people gave while it was
              restricted to a smaller group. No confirmation makes that a setting rather than a
              disclosure, so the remedy is to archive the question and add it again.
            </p>
            <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
              A restricted question&rsquo;s audience is a list of <strong>rules</strong>, and anyone who
              satisfies any one of them may read it — a named Tier, the holder of one task, or anyone
              holding a particular permission. You can see and change that list on the question itself,
              under &ldquo;Who can read this&rdquo;.
            </p>
            <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
              Adding a rule is a <strong>widening</strong>, and widening asks the people already
              affected rather than helping itself to their answers: a new rule reaches only answers
              given from the moment it exists. Everyone who had already answered is told and asked
              whether to extend sharing, and until each of them says yes their answer stays with the
              audience that already had it. Removing a rule is the opposite and needs nobody&rsquo;s
              agreement.
            </p>
            <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
              <strong>Emergency access is an override, not a permission.</strong> Answering a question
              marked for it is the consent — there is no separate box, and the only way to refuse is
              not to answer. Anyone can activate emergency mode on another member&rsquo;s page, which is
              how a crisis gets read; every such read is written to a log, and unlike reading inside a
              permission someone granted, it is not silent.
            </p>
            <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
              <strong>Publishing</strong> is only possible on a public question, and only for one that
              is asked once, isn&rsquo;t free text, and offers &ldquo;prefer not to say&rdquo;. It shows a
              proportion or a distribution on the community page, never anyone&rsquo;s individual answer —
              and that adds nothing a reader couldn&rsquo;t already work out by reading the answers one at
              a time, which is why it needs no separate consent.
            </p>
          </div>
        </details>
      </SettingsPanel>

      <SettingsPanel>
        <details>
          <summary className="cursor-pointer text-[length:var(--text-body)] font-medium text-[var(--accent-1)]">
            How answering, required questions and &ldquo;prefer not to say&rdquo; work
          </summary>
          <div className="mt-2 flex max-w-[720px] flex-col gap-2">
            <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
              Marking one <strong>required</strong> means anyone who hasn&rsquo;t answered it yet
              gets a count on their Dashboard until they do — so reserve it for what you genuinely
              can&rsquo;t run the event without. &ldquo;I don&rsquo;t know yet&rdquo; counts as an
              answer, but add a <strong>needed by</strong> date if you need a real answer by a real
              time: past that date the deferral stops counting and the question comes back. Leave it
              blank for a standing fact like an emergency contact, where a deferral should really be
              permanent.
            </p>
            <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
              The two &ldquo;not answering&rdquo; buttons are deliberately different.{" "}
              <strong>Allow &ldquo;I don&rsquo;t know yet&rdquo;</strong> is on by default and means
              &ldquo;ask me again later&rdquo;.{" "}
              <strong>Allow &ldquo;prefer not to say&rdquo;</strong> is off by default and means{" "}
              <em>this question is optional for everyone</em> — turning it on makes the question stop
              being required in practice, because picking it is a permanent, unchased answer. Turn it
              on for questions about someone&rsquo;s own identity or circumstances, and leave it off
              for questions the community genuinely needs a real answer to from everyone.
            </p>
            <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
              A question per event is asked again each time, so it lives in the event section below
              rather than here. A phase-scoped question with &ldquo;feeds capacity signal&rdquo; on
              powers the Coordination view&rsquo;s fitted-ask flags and non-response list for
              whichever event phase matches its name.
            </p>
          </div>
        </details>
      </SettingsPanel>

      {/* Two sections, because a question is one of two things and the
          distinction is a consent boundary rather than a filing
          preference. Grouped by where the question is asked rather than by
          what it's about: the standing questions in one place, the
          per-event ones in another, under whichever category they belong
          to. A "demographic" group is deliberately absent — publication
          is a capability of a public question rather than a third kind of
          question, because an aggregate of answers everyone can already
          read individually discloses nothing the underlying data doesn't
          already say. */}
      {(["public", "restricted"] as const).map((category) => {
        const blurb =
          category === "public"
            ? "Readable by the whole Community. A once-ever question of these can also be published as a collective figure on the community page — a proportion or a distribution, never anybody's individual answer — as long as it isn't free text and offers “prefer not to say”."
            : "Not readable by the whole Community. Whoever you named as the audience can read it, and so can the person who answered. This is chosen when the question is created and can't be changed afterwards, because un-restricting it later would make every answer so far readable by everyone.";
        // Archived questions are excluded here — they live in the
        // consolidated ArchivedQuestionsSection at the bottom of the
        // section, not scattered through the standing and per-event
        // lists next to the questions they are no longer about.
        const inCategory = profileQuestions.filter((q) => !q.archivedAt && q.sensitive === (category === "restricted"));
        const standing = inCategory.filter((q) => q.scope === "once_ever");
        const eventScoped = inCategory.filter((q) => q.scope !== "once_ever");
        // A phase question is asked during a phase of the current event, so
        // if the current event has no phase of that name it is a question
        // nobody will be asked this time round. Listing it flat alongside
        // the ones that are live is how a question on "Build" ends up
        // looking broken rather than dormant, so it goes under "for other
        // events".
        const live = eventScoped.filter(
          (q) => q.scope !== "phase" || currentPhases.has((q.phaseNameHint ?? "").toLowerCase()),
        );
        const hidden = eventScoped.filter((q) => !live.includes(q));

        // A plain grouping, not a card: what this holds is a list of cards,
        // and a card around a list of cards reads as one more object on the
        // shelf rather than as a heading for the ones below it. The count
        // stays — it is what tells a reader whether the section is worth
        // scrolling.
        return (
          <section key={category} className="mt-2">
            <h3 className="text-[length:var(--text-heading)] font-medium text-[var(--text)]">
              {category === "public" ? "Public" : "Restricted"} ({inCategory.length})
            </h3>
            <p className="mt-0.5 max-w-[720px] text-[length:var(--text-meta)] leading-relaxed text-[var(--text-muted)]">
              {blurb}
            </p>

            {inCategory.length === 0 && <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">None yet.</p>}

            <div className="mt-1 flex flex-col gap-1.5">
              {standing.map((q) => (
                <QuestionCard key={q.id} {...cardProps(q)} />
              ))}
            </div>

            {eventScoped.length > 0 && (
              <div className="mt-3">
                <p className="text-[length:var(--text-meta)] font-medium text-[var(--text-muted)]">
                  Asked again for each event
                </p>
                <div className="mt-1.5 flex flex-col gap-1.5">
                  {live.map((q) => (
                    <QuestionCard key={q.id} {...cardProps(q)} />
                  ))}
                </div>
                {hidden.length > 0 && (
                  <details className="mt-1.5">
                    <summary className="cursor-pointer text-[length:var(--text-meta)] text-[var(--accent-1)]">
                      {hidden.length} more for other events
                    </summary>
                    <div className="mt-1.5 flex flex-col gap-1.5">
                      {hidden.map((q) => (
                        <QuestionCard key={q.id} {...cardProps(q)} />
                      ))}
                    </div>
                  </details>
                )}
              </div>
            )}
          </section>
        );
      })}

      <ArchivedQuestionsSection archivedQuestions={archivedQuestions} cardProps={cardProps} />
    </SettingsSection>
  );
}

function TraitAxesSection({
  traitAxes,
  authorized,
}: {
  traitAxes: (typeof traitAxisTable.$inferSelect)[];
  authorized: boolean;
}) {
  return (
    <SettingsSection
      id="trait-axes"
      title="Trait axes"
      description="Bipolar scales — 'wants direction' ↔ 'wants independence' — set on both members (their own preference) and tasks (a proposer's suggestion, reviewed at activation), and compared by proximity to rank onboarding's task suggestions."
      action={authorized && <AddLink href="/settings/trait-axes/new">Add a trait axis</AddLink>}
    >
      <SettingsPanel>
        <p className="max-w-[620px] text-[length:var(--text-body)] text-[var(--text-muted)]">
          An axis is a surfacing signal, not a score: never shown as a number and never a hard
          requirement. &ldquo;Surface during onboarding&rdquo; keeps the first-session screen short — an
          axis left unchecked is still settable any time at /profile.
        </p>
      </SettingsPanel>

      {traitAxes.map((a) => (
        <SettingsRow
          key={a.id}
          title={`${a.highLabel} ↔ ${a.lowLabel}`}
          href={`/settings/trait-axes/${a.id}`}
          authorized={authorized}
          muted={a.archivedAt !== null}
          tags={a.archivedAt && <Fact>archived</Fact>}
        >
          {a.optionLabels.length > 0
            ? `${a.optionLabels.length} labelled positions instead of a slider`
            : "a slider between the two ends"}{" "}
          · {a.askAtOnboarding ? "asked during onboarding" : "not asked during onboarding"} · key <code>{a.key}</code>
        </SettingsRow>
      ))}
    </SettingsSection>
  );
}

function ConsentPurposesSection({
  consentPurposes,
  authorized,
  questionLabelById,
}: {
  consentPurposes: (typeof consentPurposeTable.$inferSelect)[];
  authorized: boolean;
  questionLabelById: Map<string, string>;
}) {
  return (
    <SettingsSection
      id="consent-purposes"
      title="Consent purposes"
      description="One row per distinct purpose needing a member's consent. Ordinary operational processing gets no row at all."
      action={authorized && <AddLink href="/settings/consent-purposes/new">Add a purpose</AddLink>}
    >
      <SettingsPanel>
        <p className="max-w-[620px] text-[length:var(--text-body)] text-[var(--text-muted)]">
          Pin a purpose to one profile question and it becomes the read path&rsquo;s gate: once set,
          a member cannot answer that question at all without agreeing, and their answer stops being
          visible to anyone else the moment they withdraw. A gated question also reports how many
          members have agreed, because &ldquo;0 of 12&rdquo; reads identically whether nobody answered
          or nobody consented.
        </p>
        <p className="max-w-[620px] text-[length:var(--text-body)] text-[var(--text-muted)]">
          This is a separate decision from an access rule, and the two answer different questions. A
          rule says <em>who in this community may read it</em> — the kitchen team, a wellbeing Tier. A
          purpose says <em>whether the member agreed to it being read at all</em>. A question can be
          restricted to the kitchen while every member still has to tick a box before the kitchen sees
          anything.
        </p>
      </SettingsPanel>

      {consentPurposes.length === 0 && <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">No purposes yet.</p>}
      {consentPurposes.map((p) => (
        <div
          key={p.id}
          className="flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-3"
        >
          <div className="flex-1">
            <span className="text-[length:var(--text-body)] font-medium text-[var(--text)]">{p.label}</span>{" "}
            <code className="text-[length:var(--text-meta)] text-[var(--text-muted)]">{p.key}</code>
            {p.gatesQuestionId && (
              <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
                {" "}
                &mdash; gates &ldquo;{questionLabelById.get(p.gatesQuestionId) ?? "a question that has been archived or removed"}&rdquo;
              </span>
            )}
            {p.requiresExplicit && <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]"> (explicit)</span>}
            <div className="text-[length:var(--text-meta)] text-[var(--text-muted)]">{p.noticeText}</div>
          </div>
          {authorized && (
            <ConfirmDialog
              trigger="Delete"
              triggerClassName={BUTTON_SECONDARY}
              title={`Delete “${p.label}”?`}
              confirmLabel="Delete purpose"
              action={deleteConsentPurposeAction}
              fields={{ purposeId: p.id }}
            >
              This can&rsquo;t be undone.
            </ConfirmDialog>
          )}
        </div>
      ))}
    </SettingsSection>
  );
}

/** One profile question: the facts about it, and the way to its own screen. */
function QuestionCard({ question: q, rules, maps, authorized }: {
  question: typeof profileQuestionTable.$inferSelect;
  rules: Rule[];
  maps: NameMaps;
  authorized: boolean;
}) {
  const options = (q.options ?? []) as string[];
  return (
    <SettingsRow
      title={q.label}
      href={`/settings/questions/${q.id}`}
      authorized={authorized}
      muted={q.archivedAt !== null}
      tags={
        <>
          {q.sensitive && <Fact>restricted</Fact>}
          {q.emergencyAccess && <Fact>emergency access</Fact>}
          {q.publishedAsIndicator && <Fact>published</Fact>}
          {q.kitchenSignal && <Fact>tells the kitchen about {KITCHEN_SIGNAL_LABELS[q.kitchenSignal]}</Fact>}
          {q.required && <Fact>required</Fact>}
          {q.archivedAt && <Fact>archived</Fact>}
          <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
            {q.scope === "once_ever"
              ? "asked once"
              : q.scope === "per_cycle"
                ? "asked per event"
                : `asked in the ${q.phaseNameHint} phase`}
          </span>
        </>
      }
    >
      {audienceLine(q, rules, maps)}
      {options.length > 0 && <span className="block">Choices: {options.join(", ")}</span>}
    </SettingsRow>
  );
}

type QuestionCardProps = Parameters<typeof QuestionCard>[0];

/** The consolidated archive of profile questions, at the end of the
 *  Profile questions section.
 *
 *  Archived questions are still cards with their facts, their past
 *  answers and their Unarchive action — the same `QuestionCard` the
 *  active lists use, so nothing about a question changes when it is
 *  archived and unarchived, and the group is collapsed by default so
 *  the section's main flow stays the questions that are still being
 *  asked. The count is on the summary for the same reason the section
 *  headings carry counts: it is what tells a reader whether there is
 *  anything here worth opening. */
function ArchivedQuestionsSection({
  archivedQuestions,
  cardProps,
}: {
  archivedQuestions: (typeof profileQuestionTable.$inferSelect)[];
  cardProps: (q: typeof profileQuestionTable.$inferSelect) => QuestionCardProps;
}) {
  if (archivedQuestions.length === 0) return null;
  return (
    <details className="mt-4">
      <summary className="cursor-pointer text-[length:var(--text-body)] font-medium text-[var(--text)]">
        Archived questions ({archivedQuestions.length})
      </summary>
      <div className="mt-3 flex flex-col gap-1.5">
        {archivedQuestions.map((q) => (
          <QuestionCard key={q.id} {...cardProps(q)} />
        ))}
      </div>
      <p className="mt-3 text-[length:var(--text-meta)] leading-relaxed text-[var(--text-muted)]">
        Archiving keeps the question and its past answers, and stops it being asked. Unarchive any of
        them here to bring it back.
      </p>
    </details>
  );
}

function AddLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className={BUTTON_SECONDARY}>
      {children}
    </Link>
  );
}

function Fact({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-[var(--radius-md)] bg-[var(--surface-sunken)] px-1.5 py-0.5 text-[length:var(--text-micro)] text-[var(--text-muted)]">
      {children}
    </span>
  );
}
