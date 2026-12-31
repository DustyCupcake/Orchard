import Link from "next/link";
import { listOwnContactMethods, isEmailContactMethod, CONTACT_METHOD_VISIBILITIES } from "@/lib/contact-methods";
import { listOwnMemberLanguages, MEMBER_LANGUAGE_LEVELS } from "@/lib/member-languages";
import { getMyAccompaniment } from "@/lib/accompaniment";
import SelectField from "@/components/ui/SelectField";
import { Banner, BUTTON_PRIMARY, BUTTON_SECONDARY, INPUT, LABEL } from "@/components/ui/kit";
import { nextHrefAfter } from "@/lib/getting-started";
import { PrivacyLine } from "@/components/privacy/PrivacyLine";
import WalkthroughFrame from "../WalkthroughFrame";
import { loadWalkthrough, SAVED_MESSAGES } from "../context";
import { completeProfileSetupAction } from "./actions";
import { applyPrefilledAnswersAction } from "../actions";
import PrefilledAnswersReview from "../PrefilledAnswersReview";
import { listOnceEverAnswers } from "@/lib/profile-questions";

export const dynamic = "force-dynamic";

const VISIBILITY_LABELS: Record<string, string> = {
  everyone: "Everyone in the community can see this",
  task_or_group_mates: "Only people I share a task or group with",
  emergency_only: "Emergency only",
};

const LANGUAGE_LEVEL_LABELS: Record<string, string> = {
  basic: "Basic",
  conversational: "Conversational",
  fluent: "Fluent",
  native: "Native",
};

// The name the profile already holds, offered as an editable default
// rather than a blank field. Four of the five ways into this app derive a
// Member's name from something that isn't a name — an email local part, an
// IdP claim, a name an inviter guessed — and all of them land here with
// that value already in `member.name`. Showing it pre-filled (and required)
// means the common case is one keystroke to fix "t.doe" into "Toby" and
// the uncommon case is deleting a suggestion. The alternative, a blank
// field, is worse: it makes the member remember and retype a name we
// already had, and makes the required-validation error a punishment for
// doing exactly the thing we want.
export default async function AboutStepPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const { current, community, gs } = await loadWalkthrough();
  const { error, saved } = await searchParams;

  const [contactMethods, languages, accompaniment, prefilledAnswers] = await Promise.all([
    listOwnContactMethods(current),
    listOwnMemberLanguages(current),
    getMyAccompaniment(current.id),
    listOnceEverAnswers(current, { surface: "onboarding" }),
  ]);

  const emailMethods = contactMethods.filter(isEmailContactMethod);
  const otherMethods = contactMethods.filter((m) => !isEmailContactMethod(m));

  // Languages are only *asked for* if the member has none. An applicant
  // whose application was tagged to carry them has already given this
  // answer, and re-asking would be the exact "typed it twice" failure the
  // application's profile-question mapping exists to avoid.
  const askForLanguages = languages.length === 0;

  return (
    <WalkthroughFrame
      gs={gs}
      current={{ key: "about", cycleId: null }}
      communityName={community.name}
      title="Your name and contact details"
      intro={
        <p>
          What {community.name} should call you, and who can see how to reach you. Only a name is needed, and you can
          change all of it later on your profile.
        </p>
      }
      saved={saved ? SAVED_MESSAGES[saved] ?? null : null}
      error={error ?? null}
    >
      {accompaniment && !accompaniment.endedAt && (
        <div>
          <Banner tone="success">
            {accompaniment.accompanier
              ? `${accompaniment.accompanier.name} will accompany you: someone you can ask questions of and check in with while you find your feet.`
              : `Someone from ${community.name} will be named to accompany you: a person you can ask questions of and check in with while you find your feet.`}{" "}
            You&rsquo;ll see who on your dashboard, and you can ask for someone else there if it isn&rsquo;t a good fit.
          </Banner>
        </div>
      )}

      <form action={completeProfileSetupAction} className="flex flex-col gap-5">
        <fieldset className="flex flex-col gap-2">
          <legend className={LABEL}>What should we call you?</legend>
          <input
            type="text"
            name="name"
            defaultValue={current.name}
            required
            maxLength={120}
            autoComplete="nickname"
            className={INPUT}
          />
          <p className="text-[length:var(--text-micro)] text-[var(--text-muted)]">
            The name everyone else sees. A first name, a nickname, whatever you actually go by.
          </p>
        </fieldset>

        {emailMethods.length > 0 && (
          <fieldset className="flex flex-col gap-2">
            <legend className={LABEL}>Your email</legend>
            {emailMethods.map((m) => (
              <div key={m.id} className="flex flex-col gap-1">
                <input type="hidden" name={`type_${m.id}`} value={m.type} />
                <input type="hidden" name={`value_${m.id}`} value={m.value} />
                <p className="text-[length:var(--text-meta)] text-[var(--text)]">{m.value}</p>
                <SelectField
                  name={`visibility_${m.id}`}
                  defaultValue={m.visibility}
                  className={INPUT}
                  aria-label={`Who can see ${m.value}`}
                >
                  {CONTACT_METHOD_VISIBILITIES.map((v) => (
                    <option key={v} value={v}>
                      {VISIBILITY_LABELS[v]}
                    </option>
                  ))}
                </SelectField>
              </div>
            ))}
            <p className="text-[length:var(--text-micro)] text-[var(--text-muted)]">
              This is where {community.name} sends your mail, so it stays on your account whatever you
              choose here. The visibility controls who can <em>read</em> it. Add another way to reach you
              below.
            </p>
          </fieldset>
        )}

        <fieldset className="flex flex-col gap-2">
          <legend className={LABEL}>Another way to reach you (optional)</legend>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              name="newType"
              placeholder="phone, telegram…"
              className={`${INPUT} w-40`}
              aria-label="Type of contact method"
            />
            <input
              type="text"
              name="newValue"
              placeholder="value"
              className={`${INPUT} min-w-[160px] flex-1`}
              aria-label="Contact method value"
            />
          </div>
          <SelectField
            name="newVisibility"
            defaultValue="everyone"
            className={INPUT}
            aria-label="Who can see this contact method"
          >
            {CONTACT_METHOD_VISIBILITIES.map((v) => (
              <option key={v} value={v}>
                {VISIBILITY_LABELS[v]}
              </option>
            ))}
          </SelectField>
        </fieldset>

        {otherMethods.length > 0 && (
          <fieldset className="flex flex-col gap-2">
            <legend className={LABEL}>Contact methods you already had</legend>
            {otherMethods.map((m) => (
              <div key={m.id} className="flex flex-col gap-1">
                <input type="hidden" name={`type_${m.id}`} value={m.type} />
                <input type="hidden" name={`value_${m.id}`} value={m.value} />
                <p className="text-[length:var(--text-meta)] text-[var(--text)]">
                  {m.type}: {m.value}
                </p>
                <SelectField
                  name={`visibility_${m.id}`}
                  defaultValue={m.visibility}
                  className={INPUT}
                  aria-label={`Who can see ${m.type} ${m.value}`}
                >
                  {CONTACT_METHOD_VISIBILITIES.map((v) => (
                    <option key={v} value={v}>
                      {VISIBILITY_LABELS[v]}
                    </option>
                  ))}
                </SelectField>
              </div>
            ))}
          </fieldset>
        )}

        {askForLanguages && (
          <fieldset className="flex flex-col gap-2">
            <legend className={LABEL}>What languages do you speak?</legend>
            <p className="text-[length:var(--text-micro)] text-[var(--text-muted)]">
              Used to offer you tasks that need an interpreter, and to check a task&rsquo;s language
              requirement is met. Leave blank if you&rsquo;d rather not say.
            </p>
            {[0, 1].map((i) => (
              <div key={i} className="flex flex-wrap gap-2">
                <input
                  type="text"
                  name="language"
                  placeholder="language"
                  className={`${INPUT} min-w-[140px] flex-1`}
                  aria-label={`Language ${i + 1}`}
                />
                <SelectField name="languageLevel" defaultValue="conversational" className={INPUT} aria-label={`Level for language ${i + 1}`}>
                  {MEMBER_LANGUAGE_LEVELS.map((l) => (
                    <option key={l} value={l}>
                      {LANGUAGE_LEVEL_LABELS[l]}
                    </option>
                  ))}
                </SelectField>
              </div>
            ))}
          </fieldset>
        )}

        <label className="flex items-start gap-2 text-[length:var(--text-meta)] text-[var(--text)]">
          <input type="checkbox" name="emailNotificationsEnabled" defaultChecked className="mt-0.5" />
          <span>
            Email me about things that need my attention — a task I&rsquo;m holding, someone waiting on
            an answer, a shift coming up.
          </span>
        </label>

        <PrivacyLine />
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className={BUTTON_PRIMARY}>
            Save and continue
          </button>
          {/* Moves on without saving; the step stays on the checklist. */}
          <Link href={nextHrefAfter(gs, "about", null)} className={BUTTON_SECONDARY}>
            Do this later
          </Link>
        </div>
      </form>

      {/* Answers carried over from an application, to check rather than
          retype. Its own form, so it saves without moving on. */}
      {prefilledAnswers.length > 0 && (
        <PrefilledAnswersReview answers={prefilledAnswers} action={applyPrefilledAnswersAction} />
      )}
    </WalkthroughFrame>
  );
}
