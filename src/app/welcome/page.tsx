import { redirect } from "next/navigation";

// /welcome became the first step of the getting-started walkthrough
// (docs/plans/getting-started-plan.md §3). Kept as a redirect because older
// emails and bookmarks still point here.
export default function WelcomePage() {
  redirect("/getting-started/about");
}
