"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { getCurrentMember } from "@/lib/session";
import { AppError } from "@/lib/errors";
import {
  claimFoundingTasks,
  computeFoundingSetup,
  createSetupTasks,
  type SetupClaimKey,
  type SetupStepKey,
} from "@/lib/founding-setup";
import { PERMISSION_MODULE_KEYS, type PermissionModuleKey } from "@/lib/permissions";
import { setBranchPermissionLinks } from "@/lib/branch-permission-modules";
import { createBranch, listBranches, requireAdmins, updateCommunity, updateCommunityInput } from "@/lib/settings";
import { createCycle, listCycles } from "@/lib/cycles";
import { checkboxGroup, checkboxOf, defined, text } from "../(app)/settings/form-values";

// The founding setup's writes (docs/plans/permissions-overhaul-plan.md §4.1).
// Each does what the Settings screen's own action for the same thing does,
// through the same library call and the same gate (requireAdmins, which the
// founder passes in a new community, src/lib/founder.ts), then moves on: to
// the next step if this one is now done, or back here saying what is still
// missing. Errors come back to the page they came from as `?error=`.

async function requireMember() {
  const current = await getCurrentMember();
  if (!current) redirect("/login");
  return current;
}

function withParam(href: string, key: string, value: string) {
  return `${href}${href.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;
}

function errorMessage(err: unknown): string | null {
  if (err instanceof ZodError) return err.issues[0]?.message ?? "Invalid input";
  if (err instanceof AppError) return err.message;
  return null;
}

const ORDER: SetupStepKey[] = ["basics", "organisation", "modules", "who_holds", "claim"];
const PAGE: Record<SetupStepKey, string> = {
  basics: "/setup/basics",
  organisation: "/setup/organisation",
  modules: "/setup/modules",
  who_holds: "/setup/who-holds",
  claim: "/setup/claim",
};

/** After saving `key`: the next page if the step is now done, else the same page. */
async function afterSave(key: SetupStepKey, saved: string): Promise<never> {
  const current = await requireMember();
  const setup = await computeFoundingSetup(current);
  const step = setup.steps.find((s) => s.key === key);
  revalidatePath("/setup", "layout");
  revalidatePath("/settings");
  if (step && !step.done) redirect(withParam(PAGE[key], "saved", saved));
  const next = ORDER[ORDER.indexOf(key) + 1];
  redirect(withParam(next ? PAGE[next] : "/setup/review", "saved", saved));
}

async function guarded(back: string, fn: () => Promise<void>) {
  try {
    await fn();
  } catch (err) {
    const message = errorMessage(err);
    if (message) redirect(withParam(back, "error", message));
    throw err;
  }
}

// Step 1. Name, time zone and how dates read. (A community language is not a
// setting yet, so it is not asked.)
export async function saveBasicsAction(formData: FormData) {
  const actor = await requireMember();
  await guarded("/setup/basics", async () => {
    await requireAdmins(actor);
    await updateCommunity(
      actor,
      updateCommunityInput.parse(
        defined({
          name: text(formData, "name") || undefined,
          timeZone: text(formData, "timeZone") || null,
          defaultDateDisplayMode: (text(formData, "defaultDateDisplayMode") || undefined) as "exact" | "period" | undefined,
        }),
      ),
    );
  });
  await afterSave("basics", "basics");
}

// Step 2. New branches, the events switch, the first event and the
// membership model.
export async function saveOrganisationAction(formData: FormData) {
  const actor = await requireMember();
  await guarded("/setup/organisation", async () => {
    await requireAdmins(actor);
    const existing = new Set((await listBranches(actor)).map((b) => b.name.trim().toLowerCase()));
    for (const raw of formData.getAll("newBranch").map(String)) {
      const name = raw.trim();
      if (!name || existing.has(name.toLowerCase())) continue;
      existing.add(name.toLowerCase());
      await createBranch(actor, { name });
    }
    const cyclesEnabled = checkboxOf(formData, "cyclesEnabled");
    await updateCommunity(
      actor,
      updateCommunityInput.parse(
        defined({
          cyclesEnabled,
          membershipModel: (text(formData, "membershipModel") || undefined) as "cohort" | "rolling" | "fixed" | undefined,
        }),
      ),
    );
    const eventName = text(formData, "eventName");
    if (cyclesEnabled && eventName && (await listCycles(actor)).length === 0) {
      await createCycle(actor, {
        source: "blank",
        name: eventName,
        startDate: text(formData, "eventStart") || null,
        endDate: text(formData, "eventEnd") || null,
      });
    }
  });
  await afterSave("organisation", "organisation");
}

// Step 3. Which modules are on.
export async function saveModulesAction(formData: FormData) {
  const actor = await requireMember();
  await guarded("/setup/modules", async () => {
    await requireAdmins(actor);
    await updateCommunity(actor, updateCommunityInput.parse({ modulesEnabled: checkboxGroup(formData, "modulesEnabled") }));
  });
  await afterSave("modules", "modules");
}

// Step 4a. Create the chosen preset tasks. Every preset row posts its key in
// `preset`; the ones ticked "create" are in `include`, endorsement in
// `endorsed`, the confirmation seam in `confirmation`.
export async function createSetupTasksAction(formData: FormData) {
  const actor = await requireMember();
  let createdCount = 0;
  await guarded("/setup/who-holds", async () => {
    await requireAdmins(actor);
    const include = new Set(formData.getAll("include").map(String));
    const endorsed = new Set(formData.getAll("endorsed").map(String));
    const confirmation = new Set(formData.getAll("confirmation").map(String));
    const choices = [...include].map((key) => ({
      key,
      endorsed: endorsed.has(key),
      confirmation: confirmation.has(key),
    }));
    const created = await createSetupTasks(actor, text(formData, "homeBranchId"), choices);
    createdCount = created.length;
  });
  await afterSave("who_holds", createdCount > 0 ? "tasks" : "nothing");
}

// Step 4b. One branch's links. Same call as Settings → Access & permissions.
export async function saveSetupBranchLinksAction(formData: FormData) {
  const actor = await requireMember();
  await guarded("/setup/who-holds", async () => {
    await requireAdmins(actor);
    const moduleKeys = formData
      .getAll("moduleKeys")
      .map(String)
      .filter((k): k is PermissionModuleKey => (PERMISSION_MODULE_KEYS as readonly string[]).includes(k));
    await setBranchPermissionLinks(actor, text(formData, "branchId"), moduleKeys);
  });
  revalidatePath("/setup", "layout");
  redirect(withParam("/setup/who-holds", "saved", "links"));
}

// Step 5. Claim Admins and/or community coordination.
export async function claimFoundingTasksAction(formData: FormData) {
  const actor = await requireMember();
  const keys = formData
    .getAll("claim")
    .map(String)
    .filter((k): k is SetupClaimKey => k === "admin" || k === "community_coordination");
  await guarded("/setup/claim", async () => {
    await requireAdmins(actor);
    await claimFoundingTasks(actor, keys);
  });
  revalidatePath("/dashboard");
  revalidatePath("/board");
  await afterSave("claim", "claim");
}
