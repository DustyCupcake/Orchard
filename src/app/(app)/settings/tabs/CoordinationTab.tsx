import type { community as communityTable } from "@/db/schema";
import { SettingsGroup, SettingsSection, TextField, ToggleField } from "../ui";
import {
  updateCoordinationTimingsAction,
  updateIndicatorSettingsAction,
  updateResponseTrackingAction,
} from "../actions";

export default function CoordinationTab({ community }: { community: typeof communityTable.$inferSelect }) {
  return (
    <div className="flex flex-col gap-8">
      <SettingsSection
        id="deadlines"
        title="Deadlines"
        description="How long somebody gets before a thing is somebody else's problem. Every one of these is a *quiet* default, not a deadline: nothing is refused when a clock runs out, it just stops being held by the person it was waiting on."
      >
        <SettingsGroup
          id="response-windows"
          action={updateCoordinationTimingsAction}
          submitLabel="Save deadlines"
          title="Response windows"
          stateLabel="How long a conflict report can be overdue, and the two response windows for nominations and call summaries"
          state={
            <>
              A conflict report is overdue after {community.conflictAckWindowHours}h · a task
              nomination goes back after {pluralDays(community.taskNominationResponseDays)} · a
              published call summary counts as unread after {pluralDays(community.callSummaryReadWindowDays)}
              {" "}· a holder confirms they are still doing a task every{" "}
              {pluralMonths(community.defaultConfirmationPeriodMonths)} (where a task asks for it) · a holder
              goes back to the community for endorsement once {community.workObjectionThreshold} members
              raise a concern about their work (the round asks for {community.objectionRoundThreshold}{" "}
              endorsement{community.objectionRoundThreshold === 1 ? "" : "s"} unless the task sets its own) · a
              pause on a holder&rsquo;s grants lifts by itself after {pluralDays(community.grantPauseMaxDays)}
            </>
          }
          description="All counted from the moment the thing was sent. The conflict window is in hours because it is a working-hours judgement; the other two are in days, because they are read by a person between other things."
        >
          <TextField
            label="Acknowledge a conflict report within (hours)"
            name="conflictAckWindowHours"
            type="number"
            defaultValue={community.conflictAckWindowHours}
            hint="After this, the report is shown as overdue on the conflict team's page. It is never escalated by the clock."
          />
          <TextField
            label="Answer a task nomination within (days)"
            name="taskNominationResponseDays"
            type="number"
            defaultValue={community.taskNominationResponseDays}
            hint="Pass the deadline by and the assignment goes back to Unclaimed — no penalty either way."
          />
          <TextField
            label="A call summary waits this long before counting as unread (days)"
            name="callSummaryReadWindowDays"
            type="number"
            defaultValue={community.callSummaryReadWindowDays}
            hint="How long before a published summary appears as something you haven't read."
          />
          <TextField
            label="Task holders confirm they are still doing it every (months)"
            name="defaultConfirmationPeriodMonths"
            type="number"
            defaultValue={community.defaultConfirmationPeriodMonths}
            hint="Only for tasks a curator has set to ask for confirmation, and each task can have its own period. Holders are reminded a month before and on the day; a miss means they keep the task but lose what it grants, and it opens up for others."
          />
          <TextField
            label="Concerns about the work that send a holder back for endorsement"
            name="workObjectionThreshold"
            type="number"
            defaultValue={community.workObjectionThreshold}
            hint="Any member can raise a concern about a holder, with a reason, at any time. This many about the same holder's work and the community is asked whether it still backs them; they keep the task and what it grants until that round closes. Concerns about conduct or safety never count here: they go to the conflict team."
          />
          <TextField
            label="Endorsements an endorsement round asks for, when the task has no threshold of its own"
            name="objectionRoundThreshold"
            type="number"
            defaultValue={community.objectionRoundThreshold}
            hint="Never less than 1. A task with its own endorsement threshold uses that instead (also never less than 1)."
          />
          <TextField
            label="The most days a pause on a holder's grants can last"
            name="grantPauseMaxDays"
            type="number"
            defaultValue={community.grantPauseMaxDays}
            hint="Whoever handles a concern about conduct can pause what a holder's task grants. After this many days the pause lifts by itself (the handlers are reminded three days before), so a pause cannot outlast everyone able to lift it. A real admin can also lift one at any time."
          />
        </SettingsGroup>
      </SettingsSection>

      <SettingsSection
        id="response-tracking"
        title="Response tracking"
        description="Reads a pattern of engagement across every surface where a member can act — offers, questions, messages, summaries — and puts it in their profile rather than in anybody's dashboard."
      >
        <SettingsGroup
          id="pattern-thresholds"
          action={updateResponseTrackingAction}
          submitLabel="Save thresholds"
          title="When a pattern is a pattern"
        stateLabel="The two engagement thresholds: when a single response is worth noticing, and when responses count as a pattern"
          state={
            <>
              Worth noticing at {community.engagementSoftFlagThreshold} missed responses · shown to
              the member themselves at {community.engagementPatternThreshold}. One response can
              never cross both.
            </>
          }
          description="The thresholds are a ladder: one response is ordinary, a few is worth noticing, more is a pattern. A single engagement event can never cross both bars on its own."
        >
          <TextField
            label="Noted at"
            name="engagementSoftFlagThreshold"
            type="number"
            defaultValue={community.engagementSoftFlagThreshold}
            hint="This many responses and it's quietly worth noticing."
          />
          <TextField
            label="Surfaced as a pattern at"
            name="engagementPatternThreshold"
            type="number"
            defaultValue={community.engagementPatternThreshold}
            hint="This many and the member sees it in their own profile. It's their number, about them, and nobody is told."
          />
        </SettingsGroup>
      </SettingsSection>

      <SettingsSection
        id="indicators"
        title="Indicators"
        description="Community indicators are the patterns the data shows about who takes part — never published about a person, never gated, and shown on /members. This one setting is only about whether a single event's figures may be broken out."
      >
        <SettingsGroup
          id="event-breakout"
          action={updateIndicatorSettingsAction}
          submitLabel="Save indicator settings"
          title="Breaking out a single event"
          stateLabel="Whether the member directory and its indicators narrow to one event at a time"
          state={
            community.cycleIndicatorsEnabled
              ? "On — an event in view describes the people coming to it, and nobody else"
              : "Off — the directory and the indicators are only ever shown for the community as a whole"
          }
          description="An event population is both small and identifiable: you know exactly who's coming, so '1 in 8' is one person rather than a rounding error. This is the community's own lever against that. It takes effect on /members, which already follows the event in view — off, the charts stay community-wide even inside one event, and say so."
        >
          <ToggleField
            label="Break indicators out per event"
            name="cycleIndicatorsEnabled"
            defaultChecked={community.cycleIndicatorsEnabled}
            hint="Off, /members shows the whole community and its indicators cover everyone. On, an event in view shows only the people coming to it, with the indicators describing that same group."
          />
          {/* The "never below this many members" floor that used to sit
              here is gone, and not because this is a tidier screen. It
              guarded breaking an indicator out for one event when the
              attendee count was small; but an indicator is now an
              aggregate of public questions only, so its breakdown is
              derivable from the per-person public answers and the
              participation list, and the floor guarded nothing that
              wasn't already visible. Its one remaining catch — a declined
              answer in a small population, where "1 of 3" identifies who
              didn't say — is a consequence of *counting declines* rather
              than of the floor, so dropping the floor had to drop the
              thing it guarded with it, or it would have dropped a guard
              without dropping what it guarded. See
              drizzle/0081_indicator_consent_collapse.sql, which drops the
              column and says the same thing at the place the decision
              belongs. */}
        </SettingsGroup>
      </SettingsSection>
    </div>
  );
}

function pluralMonths(n: number): string {
  return n === 1 ? "month" : `${n} months`;
}

/** "1 day" / "3 days", for a state line. A bare "3" next to a setting
 *  whose unit is the whole point would be the same unreadable number the
 *  label used to hide behind a wrong unit. */
function pluralDays(n: number): string {
  return n === 1 ? "1 day" : `${n} days`;
}
