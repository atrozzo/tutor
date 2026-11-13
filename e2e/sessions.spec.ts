import path from "node:path";
import Database from "better-sqlite3";
import { expect, test, type Page } from "@playwright/test";
import { chooseFiles, ensureAccounts, logOutViaRequest, LUCA, PARENT, signIn } from "./helpers";

// Summaries come from the stand-in API (mockSummary in e2e/mock-anthropic.mjs), and a lesson
// kick-off with earlier-session notes gets a "Welcome back" recap (MOCK_WELCOME_BACK).
test.describe.configure({ mode: "serial" });

let topicUrl = "";

function conversation(page: Page) {
  return page.getByRole("log", { name: "Conversation" });
}
async function openTopic(page: Page) {
  await signIn(page, LUCA.name, LUCA.pin);
  await expect(page).toHaveURL(/\/learn$/);
  await page.goto(topicUrl);
  await expect(page.getByLabel("Your message")).toBeEnabled();
}
async function waitForReply(page: Page) {
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0, { timeout: 15_000 });
}
async function say(page: Page, text: string) {
  const before = await conversation(page).locator('[data-role="assistant"]').count();
  await page.getByLabel("Your message").fill(text);
  await page.getByLabel("Your message").press("Enter");
  await expect(conversation(page).locator('[data-role="assistant"]')).toHaveCount(before + 1, { timeout: 15_000 });
  await waitForReply(page);
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await ensureAccounts(page);
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);
  const section = page.getByRole("region", { name: LUCA.name });
  await section.getByText(`Add a subject for ${LUCA.name}`).click();
  await section.locator('[name="name"]').fill("Home Economics");
  await section.locator('[name="cycle"]').selectOption("Key Stage 3");
  await section.locator('[name="level"]').selectOption("Not tiered");
  await section.getByRole("button", { name: "Add subject" }).click();
  await section.getByRole("link", { name: "Edit Home Economics" }).click();
  await expect(page).toHaveURL(/\/admin\/subjects\/\d+$/);
  const subjectId = Number(new URL(page.url()).pathname.split("/").pop());
  await chooseFiles(page, {
    name: "Nutrition.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(
      ["Nutrients are substances in food the body needs.", "A balanced diet includes protein, carbohydrates and fats."]
        .map((p) => `${p} ${"Read food labels carefully. ".repeat(10)}`)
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
  await page.getByRole("link", { name: /^Home Economics/ }).click();
  await page.getByRole("list", { name: "Topics" }).getByRole("link").first().click();
  await expect(page).toHaveURL(/\/learn\/topics\/\d+$/);
  topicUrl = new URL(page.url()).pathname;
  await page.getByRole("button", { name: "Start this topic" }).click();
  await expect(conversation(page).locator('[data-role="assistant"]')).toHaveCount(1, { timeout: 15_000 });
  await waitForReply(page);
  await page.close();
});

test("messages are kept and the conversation continues when the topic is reopened", async ({ page }) => {
  await openTopic(page);
  await say(page, "What are nutrients?");
  await page.reload();
  await expect(page.getByLabel("Your message")).toBeEnabled();
  await expect(conversation(page).locator('[data-role="user"]')).toHaveText(["What are nutrients?"]);
  await say(page, "And what is a balanced diet?");
  await expect(conversation(page).locator('[data-role="user"]')).toHaveCount(2);
});

test("starting a fresh session keeps notes of the last one, and the tutor welcomes the student back", async ({ page }) => {
  await openTopic(page);
  await page.getByRole("button", { name: "Start a fresh session" }).click();

  // The new session opens with a recap built from the summary.
  const welcome = conversation(page).locator('[data-role="assistant"]').first();
  await expect(welcome).toContainText(`Welcome back, ${LUCA.name}!`, { timeout: 15_000 });
  await expect(welcome).toContainText("Last time: Covered:");
  await expect(conversation(page).locator('[data-role="user"]')).toHaveCount(0);

  // The earlier session is still there, with its summary and its messages.
  const earlier = page.getByText("Earlier sessions (1)");
  await expect(earlier).toBeVisible();
  await earlier.click();
  const list = page.getByRole("list", { name: "Earlier sessions" });
  await expect(list).toContainText("What you covered");
  await expect(list).toContainText('Last thing the student said: "And what is a balanced diet?"');
  await list.getByText("Show the conversation").click();
  await expect(list).toContainText("What are nutrients?");
});

test("coming back after a break starts a new session automatically", async ({ page }) => {
  await openTopic(page);
  await say(page, "Is fibre a nutrient?");

  // Pretend this session's messages were written 4 hours ago.
  const db = new Database(path.resolve(".e2e-data/db/tutor.sqlite"));
  try {
    const topicId = Number(topicUrl.split("/").pop());
    db.prepare(
      `update chat_messages set created_at = created_at - 4 * 3600
       where session_id = (select id from chat_sessions where topic_id = ? and ended_at is null)`,
    ).run(topicId);
  } finally {
    db.close();
  }

  await page.reload();
  await expect(page.getByLabel("Your message")).toBeEnabled();
  await say(page, "Hi, I'm back. What's next?");

  await page.reload();
  await expect(page.getByLabel("Your message")).toBeEnabled();
  await expect(page.getByText("Earlier sessions (2)")).toBeVisible();
  // The current session holds only the new question and its answer.
  await expect(conversation(page).locator('[data-role="user"]')).toHaveText(["Hi, I'm back. What's next?"]);
});
