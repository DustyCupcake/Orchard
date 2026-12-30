import { notFound } from "next/navigation";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { NotFoundError } from "@/lib/errors";
import { getViewerClock } from "@/lib/view-clock";
import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { db } from "@/db";
import { branch, member } from "@/db/schema";
import { getViewingContext } from "@/lib/view-as";
import { getWikiPage, listWikiPages } from "@/lib/wiki-pages";
import CloseDialogWhenDone from "@/components/ui/CloseDialogWhenDone";
import { Field } from "@/components/ui/Form";
import Modal from "@/components/ui/Modal";
import SelectField from "@/components/ui/SelectField";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { Banner, BUTTON_PRIMARY, BUTTON_SECONDARY, CARD, INPUT, Tag } from "@/components/ui/kit";
import { editWikiPageAction, markDuplicateAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function WikiPageDetail({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) {
    redirect(await loginUrl());
  }

  const clock = await getViewerClock();

  const { id } = await params;
  const { error } = await searchParams;

  let wiki;
  try {
    wiki = await getWikiPage(viewing, id);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const { page, revisions, alsoAskedAs } = wiki;
  const [branchRow, otherPages, members] = await Promise.all([
    page.branchId ? db.select().from(branch).where(eq(branch.id, page.branchId)).then((r) => r[0]) : null,
    listWikiPages(viewing),
    db.select().from(member).where(eq(member.communityId, viewing.communityId)),
  ]);
  const memberNameById = new Map(members.map((m) => [m.id, m.name]));
  const currentContent = revisions[0]?.content ?? null;
  const duplicateCandidates = otherPages.filter((p) => p.id !== page.id);

  return (
    <Page width="form">
      <PageHeader
        back={{ href: "/documentation", label: "Library" }}
        title={
          <span className="flex flex-wrap items-center gap-2">
            {page.title}
            {page.questionPending && <Tag tone="warning">unanswered</Tag>}
          </span>
        }
        description={branchRow?.name ?? "General"}
      />

      {error && (
        <div className="mb-4">
          <Banner tone="danger">{error}</Banner>
        </div>
      )}

      {alsoAskedAs.length > 0 && (
        <p className="mt-1 text-[length:var(--text-body)] text-[var(--text-muted)]">
          Also asked as: {alsoAskedAs.map((p) => p.title).join(", ")}
        </p>
      )}

      <section className="mt-6">
        {currentContent ? (
          <div className={CARD}>
            <p className="whitespace-pre-wrap text-[length:var(--text-body)] text-[var(--text)]">{currentContent}</p>
            <p className="mt-2 text-[length:var(--text-meta)] text-[var(--text-muted)]">
              Last edited by {memberNameById.get(revisions[0].editedBy) ?? "—"} on{" "}
              {clock.dateTime(revisions[0].editedAt)}
            </p>
          </div>
        ) : (
          <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
            No answer yet — be the first to write one up, or mark this as a duplicate of an
            existing page below.
          </p>
        )}

        <form action={editWikiPageAction} className="mt-3 flex flex-col gap-2">
          <input type="hidden" name="pageId" value={page.id} />
          <textarea
            name="content"
            rows={5}
            required
            defaultValue={currentContent ?? ""}
            placeholder={page.questionPending ? "Write the answer…" : "Edit the page…"}
            className={INPUT}
          />
          <button type="submit" className={`${BUTTON_PRIMARY} w-fit`}>
            {page.questionPending ? "Post answer" : "Save edit"}
          </button>
        </form>

        {revisions.length > 1 && (
          <details className="mt-2">
            <summary className="cursor-pointer text-[length:var(--text-body)] text-[var(--accent-1)]">
              Revision history ({revisions.length})
            </summary>
            <ul className="mt-2 flex flex-col gap-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
              {revisions.slice(1).map((rev) => (
                <li key={rev.id}>
                  {memberNameById.get(rev.editedBy) ?? "—"} —{" "}
                  {clock.dateTime(rev.editedAt)}: {rev.content}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      {page.questionPending && duplicateCandidates.length > 0 && (
        <div className="mt-6">
          <Modal trigger="Mark as a duplicate…" triggerClassName={BUTTON_SECONDARY} title="This already exists elsewhere">
            <form action={markDuplicateAction} className="flex flex-col gap-4">
              <CloseDialogWhenDone />
              <input type="hidden" name="pageId" value={page.id} />
              <Field id="duplicate-of" label="Which page already answers this?">
                <SelectField name="duplicateOfPageId" required className={INPUT}>
                  <option value="" disabled>
                    Pick a page
                  </option>
                  {duplicateCandidates.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </SelectField>
              </Field>
              <SubmitButton className={`${BUTTON_PRIMARY} w-fit`}>Mark as duplicate</SubmitButton>
            </form>
          </Modal>
        </div>
      )}
    </Page>
  );
}
