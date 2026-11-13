import { expect, test, type Page } from "@playwright/test";
import { chooseFiles, ensureAccounts, logOutViaRequest, LUCA, PARENT, signIn } from "./helpers";

// Help-button replies come from the stand-in API (MOCK_HELP_REPLIES in e2e/mock-anthropic.mjs).
test.describe.configure({ mode: "serial" });

let topicUrl = "";

function conversation(page: Page) {
  return page.getByRole("log", { name: "Conversation" });
}
function help(page: Page) {
  return page.getByRole("group", { name: "Ask for help" });
}
async function openTopic(page: Page) {
  await signIn(page, LUCA.name, LUCA.pin);
  await expect(page).toHaveURL(/\/learn$/);
  await page.goto(topicUrl);
}
async function lastReply(page: Page) {
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0, { timeout: 15_000 });
  return conversation(page).locator('[data-role="assistant"]').last();
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await ensureAccounts(page);
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);
  const section = page.getByRole("region", { name: LUCA.name });
  await section.getByText(`Add a subject for ${LUCA.name}`).click();
  await section.locator('[name="name"]').fill("Music");
  await section.locator('[name="cycle"]').selectOption("Key Stage 3");
  await section.locator('[name="level"]').selectOption("Not tiered");
  await section.getByRole("button", { name: "Add subject" }).click();
  await section.getByRole("link", { name: "Edit Music" }).click();
  await expect(page).toHaveURL(/\/admin\/subjects\/\d+$/);
  const subjectId = Number(new URL(page.url()).pathname.split("/").pop());
  await chooseFiles(page, {
    name: "Rhythm.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(
      ["Rhythm is the pattern of sounds in time.", "A time signature tells you how many beats are in a bar."]
        .map((p) => `${p} ${"Clap along to feel the pulse. ".repeat(10)}`)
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
  await page.getByRole("link", { name: /^Music/ }).click();
  await page.getByRole("list", { name: "Topics" }).getByRole("link").first().click();
  await expect(page).toHaveURL(/\/learn\/topics\/\d+$/);
  topicUrl = new URL(page.url()).pathname;
  await page.getByRole("button", { name: "Start this topic" }).click();
  await expect(conversation(page).locator('[data-role="assistant"]')).toHaveCount(1, { timeout: 15_000 });
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0);
  await page.close();
});

test("the four help buttons are on the topic page", async ({ page }) => {
  await openTopic(page);
  await expect(help(page).getByRole("button")).toHaveText(["Explain again", "Simpler please", "Give me an example", "Hint"]);
  for (const b of await help(page).getByRole("button").all()) await expect(b).toBeEnabled();
});

const CASES = [
  ["Explain again", "Can you explain that again in a different way, please?", "Let me put it another way."],
  ["Simpler please", "Can you make that simpler, please?", "In simple words:"],
  ["Give me an example", "Can you give me an example, please?", "Here's an example, step by step:"],
  ["Hint", "Can I have a hint, please? Just a hint, not the answer.", "Hint: look again at the first step."],
] as const;

for (const [button, sent, replyStart] of CASES) {
  test(`"${button}" asks the tutor and gets a matching answer`, async ({ page }) => {
    await openTopic(page);
    await help(page).getByRole("button", { name: button }).click();
    await expect(conversation(page).locator('[data-role="user"]').last()).toHaveText(sent);
    await expect(await lastReply(page)).toContainText(replyStart);
  });
}

test("a free question mid-lesson is answered, and the lesson carries on", async ({ page }) => {
  await openTopic(page);
  await page.getByLabel("Your message").fill("Wait, what is a bar in music?");
  await page.getByLabel("Your message").press("Enter");
  await expect(await lastReply(page)).toContainText('You asked: "Wait, what is a bar in music?"');
  // The help buttons are still there for the next step.
  await expect(help(page).getByRole("button", { name: "Hint" })).toBeEnabled();
});

test("help requests are validated by the server", async ({ page }) => {
  await openTopic(page);
  const topicId = topicUrl.split("/").pop();
  const bogus = await page.request.post(`/api/topics/${topicId}/chat`, { data: { help: "do-my-homework" } });
  expect(bogus.status()).toBe(400);
  const unknownTopic = await page.request.post(`/api/topics/999999/chat`, { data: { help: "hint" } });
  expect(unknownTopic.status()).toBe(404);
});
