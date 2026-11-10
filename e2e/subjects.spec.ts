import { expect, test, type Page } from "@playwright/test";
import { ensureAccounts, LUCA, logOut, PARENT, signIn, signInHere, SOFIA } from "./helpers";

test.describe.configure({ mode: "serial" });

function studentSection(page: Page, name: string) {
  return page.getByRole("region", { name });
}

async function addSubject(page: Page, student: string, s: { name: string; cycle: string; level: string; notes?: string }) {
  const section = studentSection(page, student);
  // The add panel is a <details>: open it only if it isn't open already.
  if (!(await section.locator('[name="name"]').isVisible())) {
    await section.getByText(`Add a subject for ${student}`).click();
  }
  await section.locator('[name="name"]').fill(s.name);
  await section.locator('[name="cycle"]').selectOption(s.cycle);
  await section.locator('[name="level"]').selectOption(s.level);
  if (s.notes) await section.locator('[name="notes"]').fill(s.notes);
  await section.getByRole("button", { name: "Add subject" }).click();
  await expect(section.getByRole("list", { name: `${student}'s subjects` }).getByText(s.name, { exact: true })).toBeVisible();
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await ensureAccounts(page);
  await page.close();
});

test("the parent adds subjects for each student, with validation", async ({ page }) => {
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);

  // Validation: empty form shows field errors.
  const luca = studentSection(page, LUCA.name);
  await luca.getByText(`Add a subject for ${LUCA.name}`).click();
  await luca.getByRole("button", { name: "Add subject" }).click();
  await expect(luca.getByText("Enter a subject name")).toBeVisible();
  await expect(luca.getByText("Choose a level")).toBeVisible();

  await addSubject(page, LUCA.name, { name: "Maths", cycle: "Junior Cycle", level: "Higher", notes: "Exam in June" });
  await addSubject(page, LUCA.name, { name: "Geography", cycle: "Junior Cycle", level: "Common" });
  await addSubject(page, SOFIA.name, { name: "Biology", cycle: "Leaving Cert", level: "Higher" });

  await expect(luca.getByRole("listitem").filter({ hasText: "Maths" })).toContainText("Junior Cycle · Higher");
  await expect(luca.getByText("Exam in June")).toBeVisible();
});

test("the parent renames a subject and changes its level", async ({ page }) => {
  await signIn(page, PARENT.name, PARENT.password);
  await page.getByRole("link", { name: "Edit Maths" }).click();
  await expect(page).toHaveURL(/\/admin\/subjects\/\d+$/);
  await expect(page.getByText(new RegExp(`^For ${LUCA.name}`))).toBeVisible();

  // Next keeps recently visited pages mounted but hidden, so scope to the edit form.
  const form = page.locator("form", { has: page.getByRole("button", { name: "Save changes" }) });
  await form.locator('[name="name"]').fill("Mathematics");
  await form.locator('[name="level"]').selectOption("Ordinary");
  await form.getByRole("button", { name: "Save changes" }).click();

  await expect(page).toHaveURL(/\/admin$/);
  const luca = studentSection(page, LUCA.name);
  await expect(luca.getByText("Mathematics", { exact: true })).toBeVisible();
  await expect(luca.getByText("Junior Cycle · Ordinary")).toBeVisible();
});

test("the parent archives a subject", async ({ page }) => {
  await signIn(page, PARENT.name, PARENT.password);
  const luca = studentSection(page, LUCA.name);
  await luca.getByRole("button", { name: "Archive Geography" }).click();

  await expect(luca.getByRole("list", { name: `${LUCA.name}'s subjects` }).getByText("Geography")).toHaveCount(0);
  await luca.getByText("Archived (1)").click();
  await expect(luca.getByRole("button", { name: "Restore Geography" })).toBeVisible();
});

test("a student sees only their own active subjects", async ({ page }) => {
  // Start as the parent on the same tab, so we can check nothing of the
  // parent's page survives logout (Next keeps visited pages in memory).
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page.getByText("Exam in June")).toBeVisible();
  await logOut(page);

  await signInHere(page, LUCA.name, LUCA.pin);
  await expect(page).toHaveURL(/\/learn$/);

  const mine = page.getByRole("list", { name: "My subjects" });
  // Other test files add more subjects for Luca, so check by name rather than by count.
  await expect(mine.getByText("Mathematics")).toBeVisible();
  await expect(page.getByText("Geography")).toHaveCount(0); // archived
  await expect(page.getByText("Biology")).toHaveCount(0); // Sofia's
  await expect(page.getByText("Exam in June")).toHaveCount(0); // parent's notes stay private

  // A student can't open the parent's edit page either.
  await page.goto("/admin/subjects/1");
  await expect(page).toHaveURL(/\/learn$/);
  await logOut(page);
});
