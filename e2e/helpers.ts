import { expect, type Page } from "@playwright/test";

export const PARENT = { name: "Angelo", password: "parent-pass-1" };
export const LUCA = { name: "Luca", year: "3rd Year", pin: "1234" };
export const SOFIA = { name: "Sofia", year: "5th Year", password: "sofia-pass-1" };

/** Run first-time setup if this database has no accounts yet. */
export async function ensureAccounts(page: Page) {
  await page.goto("/setup");
  // The page either shows the setup form (no accounts yet) or redirects in the
  // browser once it has streamed in (accounts exist), so wait for whichever comes first.
  const showsForm = await Promise.race([
    page.locator('[name="parent.displayName"]').waitFor().then(() => true),
    page.waitForURL(/\/(login|admin|learn)$/).then(() => false),
  ]);
  if (!showsForm) return;

  await page.locator('[name="parent.displayName"]').fill(PARENT.name);
  await page.locator('[name="parent.password"]').fill(PARENT.password);
  await page.locator('[name="parent.confirmPassword"]').fill(PARENT.password);
  await page.locator('[name="students.0.displayName"]').fill(LUCA.name);
  await page.locator('[name="students.0.schoolYear"]').selectOption(LUCA.year);
  await page.locator('[name="students.0.secret"]').fill(LUCA.pin);
  await page.locator('[name="students.1.displayName"]').fill(SOFIA.name);
  await page.locator('[name="students.1.schoolYear"]').selectOption(SOFIA.year);
  await page.locator('[name="students.1.secretKind"][value="password"]').check();
  await page.locator('[name="students.1.secret"]').fill(SOFIA.password);
  await page.getByRole("button", { name: "Create accounts" }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await logOut(page);
}

export async function signIn(page: Page, name: string, secret: string) {
  await page.goto("/login");
  await signInHere(page, name, secret);
}

/** Sign in from the login screen already on the page, like a real user after logout. */
export async function signInHere(page: Page, name: string, secret: string) {
  const tile = page.getByRole("button", { name: new RegExp(`^${name}`) });
  const secretInput = page.locator('input[name="secret"]');
  // Right after a page load the tiles may render before React has attached
  // their click handlers, so retry the tap until the PIN/password field shows.
  await expect(async () => {
    await tile.click();
    await expect(secretInput).toBeVisible({ timeout: 1000 });
  }).toPass();
  await secretInput.fill(secret);
  await page.getByRole("button", { name: "Sign in" }).click();
}

export async function logOut(page: Page) {
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login$/);
}

/** Alerts inside the page (Next.js also renders an empty route-announcer alert). */
export function pageAlert(page: Page) {
  return page.locator("main").getByRole("alert");
}

/** Choose files once the uploader is ready (it stays disabled until the page is interactive). */
export async function chooseFiles(page: Page, files: Parameters<Page["setInputFiles"]>[1]) {
  const input = page.locator('input[type="file"]');
  await expect(input).toBeEnabled();
  await input.setInputFiles(files);
}

/** Log out from any page (not every page has a Log out button). */
export async function logOutViaRequest(page: Page) {
  await page.request.post("/logout", { maxRedirects: 0 });
}
