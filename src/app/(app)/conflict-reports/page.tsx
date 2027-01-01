import { eq } from "drizzle-orm";
import { getViewerClock } from "@/lib/view-clock";
import { redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { db } from "@/db";
import { member } from "@/db/schema";
import { getViewingContext } from "@/lib/view-as";
import { getCommunity } from "@/lib/settings";
import {
  isConflictManagementSetUp,
  isConflictTeamMember,
  listConflictReportExclusions,
  listConflictReports,
  listConflictTeamMemberIds,
} from "@/lib/conflict";
import { BUTTON_PRIMARY, BUTTON_SECONDARY, CARD, INPUT, Tag } from "@/components/ui/kit";
import {
  acknowledgeConflictReportAction,
  escalateConflictReportAction,
  recusePeerAction,
  recuseSelfAction,
  deleteConflictReportAction,
  resolveConflictReportAction,
} from "./actions";
import { requestTime } from "@/lib/request-time";
import { getObjectionForConflictReport } from "@/lib/tasks";
import { pauseHolderGrantsAction, resumeHolderGrantsAction } from "@/app/(app)/tasks/[id]/actions";
import Link from "next/link";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import CloseDialogWhenDone from "@/components/ui/CloseDialogWhenDone";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import EmptyState from "@/components/ui/EmptyState";
import FlashBanner from "@/components/ui/FlashBanner";
import { Field } from "@/components/ui/Form";
import Modal from "@/components/ui/Modal";
import Section from "@/components/ui/Section";
import { SubmitButton } from "@/components/ui/SubmitButton";
import SelectField from "@/components/ui/SelectField";

export const dynamic = "force-dynamic";

export default async function ConflictReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) {
    redirect(await loginUrl());
  }

  const clock = await getViewerClock();

  const { error, notice } = await searchParams;

  const communityRow = await getCommunity(viewing);
  const moduleOn = await isConflictManagementSetUp(communityRow.id);

  const [isTeamMember, teamMemberIds, reports, communityMembers] = await Promise.all([
    moduleOn ? isConflictTeamMember(viewing) : false,
    moduleOn ? listConflictTeamMemberIds(viewing.communityId) : [],
    moduleOn ? listConflictReports(viewing) : [],
    db.select().from(member).where(eq(member.communityId, viewing.communityId)),
  ]);
  const memberNameById = new Map(communityMembers.map((m) => [m.id, m.name]));
  const excludableMembers = teamMemberIds
    .filter((id) => id !== viewing.id)
    .map((id) => ({ id, name: memberNameById.get(id) ?? "—" }));

  // A report that began as a concern about a task holder (plan §2.8): the handler can
  // pause that holder's grants from here. Only returned to someone who may settle it.
  const objectionByReport = new Map<string, Awaited<ReturnType<typeof getObjectionForConflictReport>>>();
  await Promise.all(
    reports.map(async (r) => {
      objectionByReport.set(r.id, await getObjectionForConflictReport(viewing, r.id, real.id));
    }),
  );

  const exclusionsByReport = new Map<string, { memberId: string; addedBy: string }[]>();
  await Promise.all(
    reports.map(async (r) => {
      const rows = await listConflictReportExclusions(viewing, r.id);
      exclusionsByReport.set(r.id, rows);
    }),
  );

  return (
    <Page
      width="content"
      header={
        <PageHeader
          title="Conflict management"
          description={
            moduleOn
              ? "Only you and whoever handles it can see a report, unless you choose to escalate it."
              : undefined
          }
          actions={
            moduleOn && (
              <Link href="/conflict-reports/new" className={BUTTON_PRIMARY}>
                File a report
              </Link>
            )
          }
        />
      }
    >
      <FlashBanner error={error} notice={notice} />

      {!moduleOn && (
        <EmptyState>
          Conflict management isn&rsquo;t set up for this community yet. An Admins holder can choose the conflict team&rsquo;s
          task in Settings.
        </EmptyState>
      )}

      {moduleOn && (
        <>
          <Section title="Reports">
            {reports.length === 0 && <EmptyState>Nothing visible to you right now.</EmptyState>}

            <div className="flex flex-col gap-3">
              {reports.map((r) => {
                const exclusions = exclusionsByReport.get(r.id) ?? [];
                const recusable = excludableMembers.filter((m) => !exclusions.some((e) => e.memberId === m.id));
                const isReporter = r.reportedBy === viewing.id;
                const isPointOfContact = r.acknowledgedBy === viewing.id;
                const overdue =
                  !r.acknowledgedAt &&
                  requestTime() - new Date(r.createdAt).getTime() > communityRow.conflictAckWindowHours * 3600_000;

                return (
                  <div key={r.id} className={CARD}>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
                        Reported by {memberNameById.get(r.reportedBy) ?? "—"} —{" "}
                        {clock.dateTime(r.createdAt)}
                      </p>
                      {r.escalated && <Tag tone="warning">escalated</Tag>}
                      {overdue && <Tag tone="danger">overdue for acknowledgment</Tag>}
                    </div>
                    {r.description && <p className="mt-2 whitespace-pre-line text-[length:var(--text-body)] text-[var(--text)]">{r.description}</p>}

                    {(() => {
                      const o = objectionByReport.get(r.id);
                      if (!o) return null;
                      return (
                        <div className="mt-2 rounded-[var(--radius-md)] border border-[var(--border)] p-3">
                          <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">
                            About {o.holderName} as a holder of{" "}
                            <Link href={`/tasks/${o.taskId}`} className="text-[var(--accent-1)] hover:underline">{o.taskTitle}</Link>.
                            {" "}You can pause what the task grants them (they keep the task) until this is resolved.
                          </p>
                          {o.paused ? (
                            <form action={resumeHolderGrantsAction} className="mt-2 flex flex-wrap items-center gap-2">
                              <Tag tone="danger">grants paused</Tag>
                              <input type="hidden" name="taskId" value={o.taskId} />
                              <input type="hidden" name="objectionId" value={o.id} />
                              <button type="submit" className={BUTTON_SECONDARY}>Resume their grants</button>
                            </form>
                          ) : (
                            <div className="mt-2">
                              <Modal
                                trigger={<>Pause {o.holderName}&rsquo;s grants</>}
                                triggerClassName={BUTTON_SECONDARY}
                                title={`Pause ${o.holderName}'s grants?`}
                                description="They keep the task. What it lets them do stops until the report is resolved or you resume it."
                              >
                                <form action={pauseHolderGrantsAction} className="flex flex-col gap-4">
                                  <CloseDialogWhenDone />
                                  <input type="hidden" name="taskId" value={o.taskId} />
                                  <input type="hidden" name="objectionId" value={o.id} />
                                  <Field id={`pause-${r.id}`} label="Why">
                                    <input type="text" name="reason" required className={INPUT} />
                                  </Field>
                                  <SubmitButton className={`${BUTTON_PRIMARY} w-fit`}>Pause grants</SubmitButton>
                                </form>
                              </Modal>
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {exclusions.length > 0 && (
                      <p className="mt-2 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                        Excluded: {exclusions.map((e) => memberNameById.get(e.memberId) ?? "—").join(", ")}
                      </p>
                    )}

                    {!r.acknowledgedAt && <p className="mt-2 text-[length:var(--text-body)] text-[var(--text-muted)]">Not yet acknowledged.</p>}
                    {r.acknowledgedAt && !r.resolvedAt && (
                      <p className="mt-2 text-[length:var(--text-body)] text-[var(--text-muted)]">
                        Point of contact: {memberNameById.get(r.acknowledgedBy!) ?? "—"}
                      </p>
                    )}
                    {r.resolvedAt && (
                      <p className="mt-2 text-[length:var(--text-body)] text-[var(--success)]">Resolved: {r.resolutionNote}</p>
                    )}

                    <div className="mt-3 flex flex-wrap gap-2">
                      {isTeamMember && !r.acknowledgedAt && (
                        <form action={acknowledgeConflictReportAction}>
                          <input type="hidden" name="reportId" value={r.id} />
                          <SubmitButton className={BUTTON_SECONDARY}>Acknowledge — I&rsquo;ll take this</SubmitButton>
                        </form>
                      )}

                      {isPointOfContact && !r.resolvedAt && (
                        <Modal trigger="Mark resolved" triggerClassName={BUTTON_SECONDARY} title="Mark this report resolved">
                          <form action={resolveConflictReportAction} className="flex flex-col gap-4">
                            <CloseDialogWhenDone />
                            <input type="hidden" name="reportId" value={r.id} />
                            <Field id={`resolution-${r.id}`} label="Resolution note" hint="Shown on the report to everyone who can see it.">
                              <textarea name="resolutionNote" rows={3} required className={INPUT} />
                            </Field>
                            <SubmitButton className={`${BUTTON_PRIMARY} w-fit`}>Mark resolved</SubmitButton>
                          </form>
                        </Modal>
                      )}

                      {isTeamMember && r.resolvedAt && (
                        <ConfirmDialog
                          trigger="Delete"
                          triggerClassName={BUTTON_SECONDARY}
                          title="Delete this report?"
                          confirmLabel="Delete the report"
                          action={deleteConflictReportAction}
                          fields={{ reportId: r.id }}
                        >
                          For when somebody asks for it. The report and how it was resolved are gone for everyone, including whoever
                          reported it. This can&rsquo;t be undone.
                        </ConfirmDialog>
                      )}

                      {isReporter && !r.escalated && (
                        <ConfirmDialog
                          trigger="Escalate to the whole team"
                          triggerClassName={BUTTON_SECONDARY}
                          title="Escalate this report?"
                          confirmLabel="Escalate"
                          action={escalateConflictReportAction}
                          fields={{ reportId: r.id }}
                        >
                          Everyone on the conflict team will see it, except anyone left out. This can&rsquo;t be undone.
                        </ConfirmDialog>
                      )}

                      {isTeamMember && (
                        <ConfirmDialog
                          trigger="Recuse myself"
                          triggerClassName={BUTTON_SECONDARY}
                          title="Recuse yourself?"
                          confirmLabel="Recuse myself"
                          action={recuseSelfAction}
                          fields={{ reportId: r.id }}
                        >
                          You will no longer see this report. This can&rsquo;t be undone.
                        </ConfirmDialog>
                      )}

                      {isTeamMember && recusable.length > 0 && (
                        <Modal
                          trigger="Recuse a teammate"
                          triggerClassName={BUTTON_SECONDARY}
                          title="Recuse a teammate"
                          description="They will no longer see this report. This can't be undone."
                        >
                          <form action={recusePeerAction} className="flex flex-col gap-4">
                            <CloseDialogWhenDone />
                            <input type="hidden" name="reportId" value={r.id} />
                            <Field id={`recuse-${r.id}`} label="Teammate">
                              <SelectField name="memberId" required className={INPUT}>
                                <option value="" disabled>
                                  Pick a teammate
                                </option>
                                {recusable.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.name}
                                  </option>
                                ))}
                              </SelectField>
                            </Field>
                            <SubmitButton className={`${BUTTON_PRIMARY} w-fit`}>Recuse them</SubmitButton>
                          </form>
                        </Modal>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </Section>
        </>
      )}
    </Page>
  );
}
