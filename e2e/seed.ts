import { eq } from "drizzle-orm";
import { db } from "@/db";
import { branch, community, member, memberIdentity, shiftOccurrence, shiftSeries } from "@/db/schema";
import { createForm } from "@/lib/forms";
import { updateCommunity } from "@/lib/settings";
import { holdAdminsTask, insertTask, withApplicationOnlyLanes } from "../tests/helpers";
import { MEMBERS, SHIFT_TITLE, TASK_TITLE } from "./people";

// The community the browser tests run in. Written to a new, empty database.
async function seed() {
  const [c] = await db.insert(community).values({ name: "Orchard Town" }).returning();
  const [fruit] = await db.insert(branch).values({ communityId: c.id, name: "Fruit" }).returning();

  const people = new Map<string, typeof member.$inferSelect>();
  for (const { name, email } of Object.values(MEMBERS)) {
    // Past the first-login walkthrough, which has its own tests.
    const [row] = await db
      .insert(member)
      .values({ communityId: c.id, name, gettingStartedShownAt: new Date(), profileConfirmedAt: new Date() })
      .returning();
    await db.insert(memberIdentity).values({ memberId: row.id, provider: "magic_link", loginEmail: email });
    people.set(email, row);
  }
  const admin = people.get(MEMBERS.admin.email)!;
  await holdAdminsTask(admin, fruit.id);

  await insertTask(c.id, fruit.id, admin.id, { title: TASK_TITLE });

  await withApplicationOnlyLanes(c.id);
  const form = await createForm(admin, {
    title: "Application",
    audience: "public",
    fields: [
      { key: "name", label: "Your name", responseType: "text", required: true, isNameField: true },
      { key: "email", label: "Your email", responseType: "text", required: true, isEmailField: true },
      { key: "why", label: "Why do you want to join?", responseType: "text", required: false },
    ],
  });
  await updateCommunity(admin, {
    modulesEnabled: ["shifts", "recruitment"],
    recruitmentApplicationFormId: form.id,
  });

  const [series] = await db
    .insert(shiftSeries)
    .values({ communityId: c.id, title: SHIFT_TITLE, defaultCapacity: 2, createdBy: admin.id, confirmedAt: new Date() })
    .returning();
  const startsAt = new Date(Date.now() + 26 * 60 * 60 * 1000);
  await db
    .insert(shiftOccurrence)
    .values({ seriesId: series.id, startsAt, endsAt: new Date(startsAt.getTime() + 2 * 60 * 60 * 1000) });

  await db.update(community).set({ foundingBootstrap: false }).where(eq(community.id, c.id));
}

seed().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
