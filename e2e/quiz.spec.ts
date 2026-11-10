import { expect, test, type Page } from "@playwright/test";
import { chooseFiles, ensureAccounts, logOutViaRequest, LUCA, PARENT, signIn } from "./helpers";

// S15. The stand-in API writes a quiz from the objectives it is sent (a multiple-choice
// and a short-answer question per objective, plus a worked problem). Material containing
// TRIGGER_QUIZ_FAIL makes the first quiz request fail (with the SDK's retries).
test.describe.configure({ mode: "serial" });

const SUBJECT = "Technical Graphics";
let topicUrl = "";

function conversation(page: Page) {
  return page.getByRole("log", { name: "Conversation" });
}
async function openTopic(page: Page) {
  await signIn(page, LUCA.name, LUCA.pin);
  await expect(page).toHaveURL(/\/learn$/);
  await page.goto(topicUrl);
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await ensureAccounts(page);
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);
  const section = page.getByRole("region", { name: LUCA.name });
  await section.getByText(`Add a subject for ${LUCA.name}`).click();
  await section.locator('[name="name"]').fill(SUBJECT);
  await section.locator('[name="cycle"]').selectOption("Junior Cycle");
  await section.locator('[name="level"]').selectOption("Common");
  await section.getByRole("button", { name: "Add subject" }).click();
  await section.getByRole("link", { name: `Edit ${SUBJECT}` }).click();
  await expect(page).toHaveURL(/\/admin\/subjects\/\d+$/);
  const subjectId = Number(new URL(page.url()).pathname.split("/").pop());
  await chooseFiles(page, {
    name: "Projections.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(
      ["Orthographic projection shows an object in several views. TRIGGER_QUIZ_FAIL", "Isometric drawing shows three faces at once. TRIGGER_QUIZ_FAIL"]
        .map((p) => `${p} ${"Use a sharp pencil and a set square. ".repeat(10)}`)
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
  await page.getByRole("link", { name: new RegExp(`^${SUBJECT}`) }).click();
  await page.getByRole("list", { name: "Topics" }).getByRole("link").first().click();
  await expect(page).toHaveURL(/\/learn\/topics\/\d+$/);
  topicUrl = new URL(page.url()).pathname;
  await page.getByRole("button", { name: "Start this topic" }).click();
  await expect(conversation(page).locator('[data-role="assistant"]')).toHaveCount(1, { timeout: 15_000 });
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0);
  await page.close();
});

test("the quiz stays closed until the lesson has covered the topic", async ({ page }) => {
  await openTopic(page);
  await expect(page.getByRole("region", { name: "Quiz" })).toHaveCount(0);
  await page.goto(`${topicUrl}/quiz`);
  await expect(page.getByRole("status")).toContainText("Finish the lesson with the tutor first");
  await expect(page.getByRole("button", { name: "Take the quiz" })).toHaveCount(0);
});

test("when the lesson is done, the quiz is written; a failure can be tried again", async ({ page }) => {
  await openTopic(page);
  await expect(page.getByLabel("Your message")).toBeEnabled();
  await page.getByLabel("Your message").fill("TRIGGER_QUIZ_READY I think I've got it all");
  await page.getByLabel("Your message").press("Enter");
  const card = page.getByRole("region", { name: "Quiz" });
  await expect(card).toBeVisible({ timeout: 15_000 });

  // The stand-in API fails the first quiz request.
  await card.getByRole("button", { name: "Take the quiz" }).click();
  await expect(page).toHaveURL(/\/quiz$/);
  await expect(page.locator("main").getByRole("alert")).toContainText("The quiz couldn't be written", { timeout: 20_000 });
  await page.getByRole("button", { name: "Try again" }).click();

  const questions = page.getByRole("region", { name: "Questions" });
  await expect(questions).toBeVisible({ timeout: 20_000 });
  const items = questions.getByRole("listitem").filter({ has: page.getByText(/^Question \d+ ·/) });
  const count = await items.count();
  expect(count).toBeGreaterThanOrEqual(5);
  expect(count).toBeLessThanOrEqual(10);
  await expect(questions).toContainText("Multiple choice");
  await expect(questions).toContainText("Short answer");
  await expect(questions).toContainText("Worked problem");
  await expect(questions.getByRole("list", { name: "Options" }).first().getByRole("listitem")).toHaveCount(4);
});

test("answer keys, model answers and rubrics are not on the page", async ({ page }) => {
  await openTopic(page);
  await page.goto(`${topicUrl}/quiz`);
  await expect(page.getByRole("region", { name: "Questions" })).toBeVisible();
  const html = await page.content();
  expect(html).not.toMatch(/matches the material|Subtracts 3 from both sides|Gets x = 4|A clear answer to|correctOption|modelAnswer|rubric/);
});

test("opening the quiz again shows the same questions", async ({ page }) => {
  await openTopic(page);
  await page.goto(`${topicUrl}/quiz`);
  const first = (await page.getByRole("region", { name: "Questions" }).textContent()) ?? "";
  await page.goto(topicUrl);
  await page.getByRole("region", { name: "Quiz" }).getByRole("button", { name: "Take the quiz" }).click();
  await expect(page).toHaveURL(/\/quiz$/);
  await expect(page.getByRole("region", { name: "Questions" })).toHaveText(first);
});
