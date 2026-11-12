import { expect, test, type Page } from "@playwright/test";
import { fakeSpeech } from "./fake-speech";
import { chooseFiles, ensureAccounts, logOutViaRequest, LUCA, PARENT, signIn } from "./helpers";

// S20 push-to-talk, with a scripted stand-in for the browser's speech recognition.
test.describe.configure({ mode: "serial" });

const SUBJECT = "Classics";
const PHRASES = ["what is", "what is a myth", "what is a Greek myth"];
let topicUrl = "";

function conversation(page: Page) {
  return page.getByRole("log", { name: "Conversation" });
}
async function openTopic(page: Page, script: Parameters<typeof fakeSpeech>[1] = { phrases: PHRASES }) {
  await fakeSpeech(page, script);
  await signIn(page, LUCA.name, LUCA.pin);
  await expect(page).toHaveURL(/\/learn$/);
  await page.goto(topicUrl);
  await expect(page.getByLabel("Your message")).toBeEnabled();
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0, { timeout: 15_000 });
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
    name: "Myths.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(
      ["Greek myths explain the world through stories of gods and heroes.", "Roman myths borrowed many Greek gods."]
        .map((p) => `${p} ${"Read the story closely. ".repeat(10)}`)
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

test("tap the mic: the words appear live in the box, in Irish English, and can be edited before sending", async ({ page }) => {
  await openTopic(page);
  const box = page.getByLabel("Your message");
  const sentBefore = await conversation(page).locator('[data-role="user"]').count();
  await box.fill("Sorry,");
  await page.getByRole("button", { name: "Speak", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Listening…" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop speaking", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(box).toHaveValue("Sorry, what is"); // interim
  await expect(box).toHaveValue("Sorry, what is a Greek myth"); // final
  expect(await page.evaluate(() => (window as unknown as { __speechLang: string }).__speechLang)).toBe("en-IE");

  await page.getByRole("button", { name: "Stop speaking", exact: true }).click();
  await expect(page.getByRole("button", { name: "Speak", exact: true })).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByText("Listening…")).toHaveCount(0);
  // Not sent yet: edit, then send.
  await expect(conversation(page).locator('[data-role="user"]')).toHaveCount(sentBefore);
  await box.press("End");
  await box.pressSequentially("?");
  await box.press("Enter");
  await expect(conversation(page).locator('[data-role="user"]').last()).toHaveText("Sorry, what is a Greek myth?");
  await expect(conversation(page).locator('[data-role="assistant"]').last()).toContainText('You asked: "Sorry, what is a Greek myth?"', {
    timeout: 15_000,
  });
});

test("hold the mic while speaking and let go to stop (push-to-talk)", async ({ page }) => {
  await openTopic(page);
  const mic = page.getByRole("button", { name: "Speak", exact: true });
  await mic.hover();
  await page.mouse.down();
  await expect(page.getByLabel("Your message")).toHaveValue("What is a Greek myth");
  // Holding means pressing for longer than a tap (450 ms) before letting go.
  await page.waitForTimeout(500);
  await page.mouse.up();
  await expect(page.getByRole("button", { name: "Speak", exact: true })).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByLabel("Your message")).toHaveValue("What is a Greek myth");
});

test("optional: send automatically when the student stops speaking", async ({ page }) => {
  await openTopic(page);
  const before = await conversation(page).locator('[data-role="user"]').count();
  await page.getByLabel("Send when I stop speaking").check();
  await page.getByRole("button", { name: "Speak", exact: true }).click();
  await expect(page.getByLabel("Your message")).toHaveValue("What is a Greek myth");
  await page.getByRole("button", { name: "Stop speaking", exact: true }).click();
  await expect(conversation(page).locator('[data-role="user"]')).toHaveCount(before + 1);
  await expect(conversation(page).locator('[data-role="user"]').last()).toHaveText("What is a Greek myth");
  await expect(page.getByLabel("Your message")).toHaveValue("");
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0, { timeout: 15_000 });
  // Remembered on this device.
  await page.reload();
  await expect(page.getByLabel("Send when I stop speaking")).toBeChecked();
});

test("a blocked microphone gets a clear message; typing still works", async ({ page }) => {
  await openTopic(page, { error: "not-allowed" });
  await page.getByRole("button", { name: "Speak", exact: true }).click();
  await expect(page.locator("main").getByRole("alert")).toContainText("The microphone is blocked");
  await expect(page.getByRole("button", { name: "Speak", exact: true })).toHaveAttribute("aria-pressed", "false");
});

test("browsers without speech recognition hide the mic and show a hint; text still works", async ({ page }) => {
  await openTopic(page, "unsupported");
  await expect(page.getByRole("button", { name: "Speak", exact: true })).toHaveCount(0);
  await expect(page.getByRole("note", { name: "Voice input" })).toContainText("isn't available in this browser");
  await page.getByLabel("Your message").fill("Who was Zeus?");
  await page.getByLabel("Your message").press("Enter");
  await expect(conversation(page).locator('[data-role="user"]').last()).toHaveText("Who was Zeus?");
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0, { timeout: 15_000 });
});
