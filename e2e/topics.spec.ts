import { expect, test, type Page } from "@playwright/test";
import { chooseFiles, ensureAccounts, logOutViaRequest, LUCA, PARENT, signIn } from "./helpers";

// The app talks to a local stand-in for the Claude API (e2e/mock-anthropic.mjs),
// which plans two topics per document: first half and second half of its blocks.
test.describe.configure({ mode: "serial" });

const MATERIAL = [
  "Rivers shape the landscape through erosion, transport and deposition along their course.",
  "In the upper course, vertical erosion forms V-shaped valleys, waterfalls and rapids.",
  "Glaciers carved corries, aretes and U-shaped valleys during the last Ice Age in Ireland.",
  "Coastal processes create sea stacks, arches, beaches and spits around the Irish coast.",
]
  .map((p) => `${p} ${"More detail about this part of the course. ".repeat(6)}`)
  .join("\n\n");

let topicsUrl = "";

async function asParent(page: Page) {
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);
}

async function lucaSees(page: Page, text: string) {
  await signIn(page, LUCA.name, LUCA.pin);
  await expect(page).toHaveURL(/\/learn$/);
  const card = page.getByRole("list", { name: "My subjects" }).getByRole("listitem").filter({ hasText: "Geography" });
  await expect(card).toContainText(text);
}

function topicList(page: Page) {
  return page.getByRole("list", { name: "Topics" });
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await ensureAccounts(page);
  await asParent(page);
  const section = page.getByRole("region", { name: LUCA.name });
  await section.getByText(`Add a subject for ${LUCA.name}`).click();
  await section.locator('[name="name"]').fill("Geography");
  await section.locator('[name="cycle"]').selectOption("Junior Cycle");
  await section.locator('[name="level"]').selectOption("Higher");
  await section.getByRole("button", { name: "Add subject" }).click();
  await section.getByRole("link", { name: "Edit Geography" }).click();
  await expect(page).toHaveURL(/\/admin\/subjects\/\d+$/);
  await chooseFiles(page, { name: "Geography syllabus.txt", mimeType: "text/plain", buffer: Buffer.from(MATERIAL) });
  await expect(page.getByRole("list", { name: "Uploaded files" })).toContainText("Text ready", { timeout: 15_000 });
  await page.getByRole("link", { name: "Manage topics →" }).click();
  await expect(page).toHaveURL(/\/topics$/);
  topicsUrl = new URL(page.url()).pathname;
  await page.close();
});

test("the AI plans ordered draft topics, each linked to its source material", async ({ page }) => {
  await asParent(page);
  await page.goto(topicsUrl);
  await page.getByRole("button", { name: "Generate topics" }).click();

  await expect(topicList(page).getByRole("listitem", { name: /^Topic \d+:/ })).toHaveCount(2, { timeout: 20_000 });
  const first = topicList(page).getByRole("listitem", { name: /^Topic 1:/ });
  await expect(first).toContainText("Draft");
  await expect(first.getByRole("listitem")).toHaveCount(3); // objectives
  await expect(first).toContainText("Source: Geography syllabus.txt (blocks 1–");

  await first.getByText("Show source material").click();
  await expect(first.locator("pre")).toContainText("Rivers shape the landscape");
  await expect(first.locator("pre")).not.toContainText("Coastal processes");
  await expect(page.getByRole("button", { name: "Publish 2 topics" })).toBeVisible();
});

test("draft topics are not visible to the student", async ({ page }) => {
  await lucaSees(page, "Topics coming soon");
});

test("the parent edits, reorders, adds, merges and deletes topics", async ({ page }) => {
  await asParent(page);
  await page.goto(topicsUrl);
  const first = topicList(page).getByRole("listitem", { name: /^Topic 1:/ });

  // Edit
  await first.getByText("Edit", { exact: true }).click();
  await first.locator('[name="title"]').fill("River processes");
  await first.locator('[name="objectives"]').fill("Explain erosion\nDescribe a V-shaped valley");
  await first.getByRole("button", { name: "Save topic" }).click();
  await expect(topicList(page).getByRole("listitem", { name: "Topic 1: River processes" })).toBeVisible();

  // Reorder
  await page.getByRole("button", { name: "Move River processes down" }).click();
  await expect(topicList(page).getByRole("listitem", { name: "Topic 2: River processes" })).toBeVisible();

  // Add
  await page.getByText("Add a topic").click();
  const add = page.locator("details", { hasText: "Add a topic" });
  await add.locator('[name="title"]').fill("Map skills");
  await add.locator('[name="objectives"]').fill("Read grid references");
  await add.getByRole("button", { name: "Add topic" }).click();
  await expect(topicList(page).getByRole("listitem", { name: "Topic 3: Map skills" })).toContainText("added by you");

  // Merge topic 2 (River processes) with 3 (Map skills), then delete the result
  await page.getByRole("button", { name: "Merge River processes with the next topic" }).click();
  await expect(topicList(page).getByRole("listitem", { name: "Topic 2: River processes & Map skills" })).toBeVisible();
  await page.getByRole("button", { name: "Delete River processes & Map skills" }).click();
  await expect(topicList(page).getByRole("listitem", { name: /^Topic \d+:/ })).toHaveCount(1);
});

test("publishing makes topics visible to the student", async ({ page }) => {
  await asParent(page);
  await page.goto(topicsUrl);
  await page.getByRole("button", { name: "Publish 1 topic" }).click();
  await expect(topicList(page).getByRole("listitem", { name: /^Topic 1:/ })).toContainText("Published");
  await expect(page.getByRole("button", { name: /^Publish/ })).toHaveCount(0);

  await logOutViaRequest(page);
  await lucaSees(page, "1 topic");
});

test("regenerating asks for confirmation and keeps published topics archived", async ({ page }) => {
  await asParent(page);
  await page.goto(topicsUrl);

  await page.getByRole("button", { name: "Regenerate topics" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Confirm regenerate" });
  await expect(dialog).toContainText("The 1 published topic are archived: Luca's progress on them is kept");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(topicList(page).getByRole("listitem", { name: /^Topic 1:/ })).toContainText("Published");

  await page.getByRole("button", { name: "Regenerate topics" }).click();
  await page.getByRole("button", { name: "Yes, regenerate" }).click();
  await expect(page.getByRole("button", { name: "Publish 2 topics" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("0 published · 2 drafts")).toBeVisible();

  await logOutViaRequest(page);
  await lucaSees(page, "Topics coming soon");
});
