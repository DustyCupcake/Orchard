import { redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { getViewingContext } from "@/lib/view-as";
import { CONTACT_METHOD_VISIBILITIES, isEmailContactMethod, listOwnContactMethods, resolvePrimaryEmail } from "@/lib/contact-methods";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import Section from "@/components/ui/Section";
import FlashBanner from "@/components/ui/FlashBanner";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import EmptyState from "@/components/ui/EmptyState";
import { Field } from "@/components/ui/Form";
import { SubmitButton } from "@/components/ui/SubmitButton";
import SelectField from "@/components/ui/SelectField";
import { BUTTON_GHOST, BUTTON_PRIMARY, BUTTON_SECONDARY, CARD, INPUT } from "@/components/ui/kit";
import {
  confirmContactMethodVerificationAction,
  createContactMethodAction,
  deleteContactMethodAction,
  requestContactMethodVerificationAction,
  setPrimaryContactMethodAction,
  updateContactMethodAction,
} from "../actions";
import FailedEmails from "../../recruitment/undelivered/FailedEmails";
import { listMyFailedEmails } from "@/lib/email/failures";
import { getViewerClock } from "@/lib/view-clock";
import { CONTACT_VISIBILITY_LABELS, PROFILE_BACK } from "../labels";

export const dynamic = "force-dynamic";

function VisibilityOptions() {
  return (
    <>
      {CONTACT_METHOD_VISIBILITIES.map((v) => (
        <option key={v} value={v}>
          {CONTACT_VISIBILITY_LABELS[v]}
        </option>
      ))}
    </>
  );
}

// Contact methods: who sees each one, and which address the community's
// email goes to. Also where the emailed confirmation link lands (?verify=).
export default async function ProfileContactPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; notice?: string; verify?: string; sent?: string; verified?: string }>;
}) {
  const { real, viewing, viewAs } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());
  const { error, notice, verify, sent, verified } = await searchParams;

  const [ownContactMethods, deliveryAddress, failedEmails, clock] = await Promise.all([
    listOwnContactMethods(viewing),
    resolvePrimaryEmail(viewing.id),
    listMyFailedEmails(viewing),
    getViewerClock(),
  ]);
  // Compared against the resolved value rather than "is there a primary
  // row", because a primary that lost its verification falls back too — and
  // such a member is on the login address exactly as a member who never
  // chose one is, so they deserve the same sentence.
  const primaryRow = ownContactMethods.find((m) => m.isPrimary);
  const deliveryAddressIsLogin = !primaryRow || primaryRow.value !== deliveryAddress;

  return (
    <Page
      width="content"
      header={
        <PageHeader
          title="Contact methods"
          back={PROFILE_BACK}
          description={
            <>
              Your email goes to <strong className="font-semibold text-[var(--text)]">{deliveryAddress ?? "no address yet"}</strong>
              {deliveryAddressIsLogin && " — the address you sign in with. Add another below and point your email at it instead."}
            </>
          }
        />
      }
    >
      <FlashBanner error={error} notice={sent || verified ? "done" : notice}>
        {sent
          ? "Check that inbox for a link to confirm the address."
          : verified
            ? "Confirmed. That address is now yours to point your email at."
            : undefined}
      </FlashBanner>

      {/* The confirmation step, rendered from the ?verify= link in the
          emailed message. A button rather than a mutation on render, so a
          link preview can't spend the token. */}
      {verify && (
        <form action={confirmContactMethodVerificationAction} className={`mb-6 flex flex-wrap items-center gap-2 ${CARD}`}>
          <input type="hidden" name="token" value={verify} />
          <span className="flex-1 text-[length:var(--text-body)] text-[var(--text)]">
            Confirm this address to make it the one your email goes to.
          </span>
          <SubmitButton className={BUTTON_PRIMARY}>Confirm this address</SubmitButton>
        </form>
      )}

      {failedEmails.length > 0 && (
        <Section
          id="undelivered"
          title="Emails that didn't reach you"
          description="Check that the address above is right and still works, then have them sent again. What they were about is also in the app."
        >
          <div className={CARD}>
            <FailedEmails list="mine" failed={failedEmails} clock={clock} canAct={!viewAs} dealtWith="I don't need them" />
          </div>
        </Section>
      )}

      <Section
        title="Your contact methods"
        description={
          <>
            You control who sees each one. &ldquo;Emergency only&rdquo; means any member can activate Emergency access to reveal it when
            needed — both of you get notified, and every activation is logged.
          </>
        }
      >
        {ownContactMethods.length === 0 ? (
          <EmptyState>No contact methods yet. Add one below so people can reach you.</EmptyState>
        ) : (
          <ul className="flex flex-col gap-2">
            {ownContactMethods.map((m) => {
              const emailish = isEmailContactMethod(m);
              return (
                <li key={m.id} className={CARD}>
                  <form action={updateContactMethodAction} className="flex flex-wrap items-end gap-2">
                    <input type="hidden" name="id" value={m.id} />
                    <label className="flex w-28 flex-col gap-1">
                      <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">Kind</span>
                      <input type="text" name="type" defaultValue={m.type} className={INPUT} />
                    </label>
                    <label className="flex min-w-[180px] flex-1 flex-col gap-1">
                      <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">Address or number</span>
                      <input type="text" name="value" defaultValue={m.value} className={INPUT} />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">Who can see it</span>
                      <SelectField name="visibility" defaultValue={m.visibility} className={INPUT}>
                        <VisibilityOptions />
                      </SelectField>
                    </label>
                    <SubmitButton className={BUTTON_SECONDARY}>Save</SubmitButton>
                  </form>

                  {/* Verification and the primary choice are per-row and only
                      offered on rows that could actually be one, rather than
                      as a column of controls that mostly say "not available". */}
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {m.isPrimary && (
                      <span className="text-[length:var(--text-meta)] text-[var(--success)]">Your email goes here</span>
                    )}
                    {emailish && !m.verifiedAt && (
                      <form action={requestContactMethodVerificationAction}>
                        <input type="hidden" name="id" value={m.id} />
                        <SubmitButton className={BUTTON_GHOST}>Confirm this address</SubmitButton>
                      </form>
                    )}
                    {emailish && m.verifiedAt && !m.isPrimary && (
                      <form action={setPrimaryContactMethodAction}>
                        <input type="hidden" name="id" value={m.id} />
                        <SubmitButton className={BUTTON_GHOST}>Send my email here</SubmitButton>
                      </form>
                    )}
                    {/* No Delete on the primary: the lib refuses it, and a
                        control that exists only to be rejected is worse than
                        its absence. The state is stated instead. */}
                    {!m.isPrimary && (
                      <span className="ml-auto">
                        <ConfirmDialog
                          trigger="Delete"
                          triggerClassName={BUTTON_GHOST}
                          title={`Delete ${m.value}?`}
                          confirmLabel="Delete contact method"
                          action={deleteContactMethodAction}
                          fields={{ id: m.id }}
                        >
                          Nobody will see it on your page any more.
                        </ConfirmDialog>
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <Section title="Add a contact method">
        <form action={createContactMethodAction} className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
            <Field id="new-type" label="Kind" hint="email, phone, telegram…">
              <input type="text" name="type" required className={INPUT} />
            </Field>
            <Field id="new-value" label="Address or number">
              <input type="text" name="value" required className={INPUT} />
            </Field>
          </div>
          <Field id="new-visibility" label="Who can see it">
            <SelectField name="visibility" defaultValue="everyone" className={INPUT}>
              <VisibilityOptions />
            </SelectField>
          </Field>
          <div>
            <SubmitButton className={BUTTON_PRIMARY}>Add</SubmitButton>
          </div>
        </form>
      </Section>
    </Page>
  );
}
