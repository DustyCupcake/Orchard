"use server";

import { ZodError } from "zod";
import { redirect } from "next/navigation";
import { requireMember as requireRealMember } from "@/lib/api";
import { assertNotViewingAs } from "@/lib/view-as";
import { AppError } from "@/lib/errors";
import { answerSharedInterviewOffer, linkArrivalsManually, sharedInterviewInput } from "@/lib/recruitment/pairs";
import { setMyAccompanimentOffer } from "@/lib/accompaniment-offers";
import { revalidatePath } from "next/cache";

async function requireMember() {
  const actor = await requireRealMember();
  await assertNotViewingAs();
  return actor;
}

function redirectWithError(err: unknown): never {
  if (err instanceof ZodError) {
    redirect(`/recruitment?error=${encodeURIComponent(err.issues[0]?.message ?? "Invalid input")}`);
  }
  if (err instanceof AppError) {
    redirect(`/recruitment?error=${encodeURIComponent(err.message)}`);
  }
  throw err;
}

// §2.8's joint interview. An offer, answered — never applied
// automatically, which is the whole reason it is a form with two buttons
// rather than a side effect of the pair being accepted. The decline path
// is recorded too, so a community reading these records later can tell
// "never asked" from "asked and said no", which is a real difference
// when the next pair comes along.
export async function answerSharedInterviewAction(formData: FormData) {
  const actor = await requireMember();
  try {
    const input = sharedInterviewInput.parse({
      pairId: String(formData.get("pairId") ?? ""),
      accept: formData.get("accept") === "1",
    });
    await answerSharedInterviewOffer(actor, input);
  } catch (err) {
    redirectWithError(err);
  }
  redirect("/recruitment");
}

// §2.8's manual route: the team links two people it knows are coming together. It waits for
// one of them to confirm on their own page — the team's word is not theirs.
export async function linkArrivalsAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await linkArrivalsManually(actor, {
      firstArrivalId: String(formData.get("firstArrivalId") ?? ""),
      secondArrivalId: String(formData.get("secondArrivalId") ?? ""),
    });
  } catch (err) {
    redirectWithError(err);
  }
  redirect("/recruitment");
}

// How many newcomers this member could accompany at an event
// (docs/plans/getting-started-plan.md D8). The walkthrough asks the same.
export async function setAccompanimentOfferAction(formData: FormData) {
  const actor = await requireMember();
  try {
    await setMyAccompanimentOffer(actor, String(formData.get("cycleId") ?? ""), Number(formData.get("capacity")));
  } catch (err) {
    redirectWithError(err);
  }
  revalidatePath("/", "layout");
  redirect("/recruitment?offerSaved=1#accompanying");
}
