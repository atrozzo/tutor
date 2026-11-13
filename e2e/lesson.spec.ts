import { expect, test, type Page } from "@playwright/test";
import { chooseFiles, ensureAccounts, logOutViaRequest, LUCA, PARENT, signIn } from "./helpers";

// The stand-in API (e2e/mock-anthropic.mjs) answers the hidden lesson kick-off with an
// intro built from the topic and objectives in the request, and answers a message
// containing TRIGGER_QUIZ_READY with a summary ending in the [[QUIZ_READY]] marker.
test.describe.configure({ mode: "serial" });

let topicUrl = "";
let objectives: string[] = [];

function conversation(page: Page) {
  return page.getByRole("log", { name: "Conversation" });
}

async function openTopic(page: Page, { started = true } = {}) {
  await signIn(page, LUCA.name, LUCA.pin);
  await expect(page).toHaveURL(/\/learn$/);
  await page.goto(topicUrl);
  // Before the topic is started there is only the Start button, no chat yet.
  if (started) await expect(page.getByLabel("Your message")).toBeEnabled();
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await ensureAccounts(page);
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);
  const section = page.getByRole("region", { name: LUCA.name });
  await section.getByText(`Add a subject for ${LUCA.name}`).click();
  await section.locator('[name="name"]').fill("Botany");
  await section.locator('[name="cycle"]').selectOption("Key Stage 3");
  await section.locator('[name="level"]').selectOption("Not tiered");
  await section.getByRole("button", { name: "Add subject" }).click();
  await section.getByRole("link", { name: "Edit Botany" }).click();
  await expect(page).toHaveURL(/\/admin\/subjects\/\d+$/);
  const subjectId = Number(new URL(page.url()).pathname.split("/").pop());
  await chooseFiles(page, {
    name: "Cells.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(
      ["Cells are the basic units of life.", "Plant cells have a cell wall and chloroplasts."]
        .map((p) => `${p} ${"Each part has a job to do. ".repeat(10)}`)
        .join("\n\n"),
    ),
  });
  await expect(page.getByRole("list", { name: "Uploaded files" })).toContainText("Text ready", { timeout: 15_000 });
  await page.goto(`/admin/subjects/${subjectId}/topics`);
  await page.getByRole("button", { name: "Generate topics" }).click();
  await page.getByRole("button", { name: /^Publish \d+ topics?$/ }).click({ timeout: 20_000 });
  await logOutViaRequest(page);

  await signIn(page, LUCA.name, LUCA.pin);
  await expect(page).toHaveURL(/\/learn$/);
  await page.getByRole("link", { name: /^Botany/ }).click();
  await page.getByRole("list", { name: "Topics" }).getByRole("link").first().click();
  await expect(page.getByRole("button", { name: "Start this topic" })).toBeVisible();
  topicUrl = new URL(page.url()).pathname;
  objectives = await page.locator("main ul").first().locator("li").allInnerTexts();
  expect(objectives.length).toBeGreaterThanOrEqual(2);
  await page.close();
});

test("starting a topic gives a short intro and the list of objectives", async ({ page }) => {
  await openTopic(page, { started: false });
  await page.getByRole("button", { name: "Start this topic" }).click();

  // The tutor speaks first, without the student typing anything.
  const intro = conversation(page).locator('[data-role="assistant"]').first();
  await expect(intro).toContainText(`Hi ${LUCA.name}!`, { timeout: 15_000 });
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0);
  await expect(intro.locator("ol li")).toHaveText(objectives);
  await expect(intro).toContainText("Quick check:");

  // The hidden kick-off turn is never shown.
  await expect(conversation(page).locator('[data-role="user"]')).toHaveCount(0);
  await expect(page.getByText("[Lesson start]")).toHaveCount(0);
});

test("the intro happens once: reopening the topic shows it, without a second one", async ({ page }) => {
  await openTopic(page);
  await expect(conversation(page).locator('[data-role="assistant"]')).toHaveCount(1);
  await page.waitForTimeout(500); // give a wrongly repeated intro the chance to start
  await expect(conversation(page).locator('[data-role="assistant"]')).toHaveCount(1);

  const again = await page.request.post(`/api/topics/${topicUrl.split("/").pop()}/chat`, { data: { start: true } });
  expect(again.status()).toBe(409);
});

test("when the objectives are covered, the tutor offers the quiz and the topic becomes quiz pending", async ({ page }) => {
  await openTopic(page);
  await expect(page.getByRole("region", { name: "Quiz" })).toHaveCount(0);

  await page.getByLabel("Your message").fill("I understand all of it now TRIGGER_QUIZ_READY");
  await page.getByLabel("Your message").press("Enter");

  const quiz = page.getByRole("region", { name: "Quiz" });
  await expect(quiz).toContainText("You're ready for the quiz!", { timeout: 15_000 });
  const last = conversation(page).locator('[data-role="assistant"]').last();
  await expect(last).toContainText("you've covered every objective");
  await expect(page.getByText("[[QUIZ_READY]]")).toHaveCount(0); // the marker is never shown
  await expect(page.locator("main").getByText("Quiz pending", { exact: true })).toHaveCount(0); // badge updates on reload

  await page.reload();
  await expect(page.getByLabel("Your message")).toBeEnabled();
  await expect(page.locator("main").getByText("Quiz pending", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Quiz" })).toBeVisible();

  await page.goto("/learn");
  await expect(page.getByRole("link", { name: /^Continue/ })).toContainText("Your quiz is ready");
});
