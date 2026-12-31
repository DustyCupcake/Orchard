import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { MEMBERS, SHIFT_TITLE, TASK_TITLE } from "./people";

// The few paths that must work for Orchard to be usable at all, through a real
// browser and a production build. Rules and edge cases belong in tests/, which
// is faster and says more when it fails: add here only what a test there can't
// see, such as a button that isn't wired to anything.

/** The newest login link for an address. With no mail provider set, the app
 *  writes the link to its log. */
async function loginLink(email: string): Promise<string> {
  let link: string | undefined;
  await expect
    .poll(() => {
      const log = readFileSync(process.env.E2E_APP_LOG!, "utf8");
      link = log.split(`magic link for ${email}:\n`).at(-1)?.split("\n")[0];
      return link;
    })
    .toMatch(/^http.*token=/);
  return link!;
}

async function askForLink(page: Page, email: string): Promise<string> {
  await page.getByPlaceholder("you@example.com").fill(email);
  await page.getByRole("button", { name: "Send login link" }).click();
  await expect(page.getByText("Check your email for a login link")).toBeVisible();
  return loginLink(email);
}

async function signIn(page: Page, { email }: { email: string }) {
  await page.goto("/login");
  await page.goto(await askForLink(page, email));
  await expect(page).toHaveURL(/\/dashboard/);
}

test("a member signs in, lands on the page they asked for, and the link works once", async ({ page, browser }) => {
  await page.goto("/shifts");
  await expect(page).toHaveURL(/\/login\?next=/);
  const link = await askForLink(page, MEMBERS.login.email);
  await page.goto(link);
  await expect(page).toHaveURL(/\/shifts/);

  const elsewhere = await browser.newPage();
  await elsewhere.goto(link);
  await expect(elsewhere).toHaveURL(/\/login\?.*error=invalid_or_expired/);
  await elsewhere.close();
});

test("a visitor applies to join, and gets a private page to follow it", async ({ page }) => {
  await page.goto("/apply");
  await page.getByLabel("Your name").fill("Nour New");
  await page.getByLabel("Your email").fill("nour@example.com");
  await page.getByLabel("Why do you want to join?").fill("I like trees");
  await page.getByRole("button", { name: "Submit application" }).click();
  await expect(page).toHaveURL(/\/admission\/[^/]+\?applied=1/);
  await expect(page.getByRole("heading").first()).toBeVisible();
});

test("a member claims a task from the board", async ({ page }) => {
  await signIn(page, MEMBERS.claimer);
  await page.goto("/board");
  await page.getByRole("link", { name: TASK_TITLE }).first().click();
  await expect(page).toHaveURL(/\/tasks\//);
  await page.getByRole("button", { name: "Claim", exact: true }).first().click();
  await expect(page.getByRole("button", { name: "Claim", exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("main").getByText(MEMBERS.claimer.name).first()).toBeVisible();
});

test("a member signs up for a shift and withdraws", async ({ page }) => {
  await signIn(page, MEMBERS.shifts);
  await page.goto("/shifts");
  await expect(page.getByText(SHIFT_TITLE).first()).toBeVisible();
  await page.getByRole("button", { name: "Sign up", exact: true }).first().click();
  await page.getByRole("button", { name: "Withdraw", exact: true }).first().click();
  await expect(page.getByRole("button", { name: "Sign up", exact: true }).first()).toBeVisible();
});

test("only an admin gets the form that changes settings", async ({ page, browser }) => {
  await signIn(page, MEMBERS.plain);
  await page.goto("/settings/tiers/new");
  // By its words: the page streams, so the status is already 200 by then.
  await expect(page.getByRole("heading", { name: "Not found" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create tier" })).toHaveCount(0);

  // The same address as an admin, so the check above can't pass because the
  // page moved.
  const context = await browser.newContext();
  const admin = await context.newPage();
  await signIn(admin, MEMBERS.admin);
  await admin.goto("/settings/tiers/new");
  await expect(admin.getByRole("button", { name: "Create tier" })).toBeEnabled();
  await context.close();
});
