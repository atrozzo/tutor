import { expect, test, type Page } from "@playwright/test";
import { ensureAccounts, PARENT, signIn, SOFIA } from "./helpers";

// The national curriculum catalogue: Maths topics written from the DfE documents.
test.describe.configure({ mode: "serial" });

async function asParent(page: Page) {
  await ensureAccounts(page);
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);
}

test("the parent adds GCSE Higher Maths topics from the national curriculum, then publishes them", async ({ page }) => {
  await asParent(page);
  const section = page.getByRole("region", { name: SOFIA.name });
  await section.getByText(`Add a subject for ${SOFIA.name}`).click();
  await section.locator('[name="name"]').fill("GCSE Maths");
  await section.locator('[name="cycle"]').selectOption("GCSE");
  await section.locator('[name="level"]').selectOption("Higher");
  await section.getByRole("button", { name: "Add subject" }).click();
  await section.getByRole("link", { name: "Edit GCSE Maths" }).click();
  await expect(page).toHaveURL(/\/admin\/subjects\/\d+$/);
  await page.getByRole("link", { name: "Manage topics →" }).click();
  await expect(page).toHaveURL(/\/topics$/);

  // No files yet: the catalogue is open, grouped by strand, with the source and licence.
  const catalogue = page.getByRole("region", { name: "National curriculum" });
  await expect(catalogue).toContainText("GCSE Maths (DfE subject content)");
  await expect(catalogue.getByRole("group", { name: "Algebra" })).toBeVisible();
  await expect(catalogue.getByRole("link", { name: "Open Government Licence v3.0" })).toBeVisible();
  await expect(page.getByText("Or upload program material with readable text")).toBeVisible();

  // Higher tier: Higher-only topics are offered and marked.
  await expect(catalogue.getByLabel("Sine rule, cosine rule and area of any triangle (Higher only)")).toBeVisible();
  await catalogue.getByLabel("Quadratic equations", { exact: true }).check();
  await catalogue.getByLabel("Sine rule, cosine rule and area of any triangle (Higher only)").check();
  await catalogue.getByRole("button", { name: "Add ticked topics as drafts" }).click();

  const topics = page.getByRole("list", { name: "Topics" });
  await expect(topics.getByRole("listitem", { name: "Topic 1: Quadratic equations" })).toContainText("Solve quadratics with the quadratic formula");
  await expect(topics.getByRole("listitem", { name: "Topic 1: Quadratic equations" })).toContainText(
    "Source: GCSE Maths (DfE subject content) (no uploaded material)",
  );
  await expect(topics.getByRole("listitem", { name: "Topic 2: Sine rule, cosine rule and area of any triangle" })).toContainText("Draft");
  // Added topics are ticked and can't be added twice (the list is folded once there are topics).
  await catalogue.getByText(/Add topics from the national curriculum/).click();
  await expect(catalogue.getByLabel("Quadratic equations · added", { exact: true })).toBeDisabled();
  await expect(catalogue.getByLabel("Quadratic equations · added", { exact: true })).toBeChecked();
  await expect(catalogue).toContainText(/37 of 39 not added yet/);

  await page.getByRole("button", { name: "Publish 2 topics" }).click();
  await expect(topics.getByRole("listitem", { name: "Topic 1: Quadratic equations" })).toContainText("Published");

  // Tidy up: archive the subject so later specs see Sofia's subjects as before.
  await page.goto("/admin");
  await page.getByRole("region", { name: SOFIA.name }).getByRole("button", { name: "Archive GCSE Maths" }).click();
  await expect(page.getByRole("region", { name: SOFIA.name }).getByText("Archived (1)")).toBeVisible();
});
