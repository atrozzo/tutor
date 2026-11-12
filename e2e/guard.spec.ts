import path from "node:path";
import Database from "better-sqlite3";
import { expect, test, type Page } from "@playwright/test";
import { chooseFiles, ensureAccounts, logOutViaRequest, LUCA, PARENT, signIn } from "./helpers";

// Verdicts come from the stand-in API (guard branch of e2e/mock-anthropic.mjs).
test.describe.configure({ mode: "serial" });

let topicUrl = "";

type Row = { content: string; role: string; guard_verdict: string | null; guard_reason: string | null; guard_ms: number | null };
function messagesInDb(): Row[] {
  const db = new Database(path.resolve(".e2e-data/db/tutor.sqlite"), { readonly: true });
  try {
    return db
      .prepare("select content, role, guard_verdict, guard_reason, guard_ms from chat_messages where topic_id = ? order by id")
      .all(Number(topicUrl.split("/").pop())) as Row[];
  } finally {
    db.close();
  }
}
const stored = (content: string) => messagesInDb().find((m) => m.content === content);

function conversation(page: Page) {
  return page.getByRole("log", { name: "Conversation" });
}
async function openTopic(page: Page) {
  await signIn(page, LUCA.name, LUCA.pin);
  await expect(page).toHaveURL(/\/learn$/);
  await page.goto(topicUrl);
  await expect(page.getByLabel("Your message")).toBeEnabled();
}
async function send(page: Page, text: string) {
  // Wait until the previous reply has finished: the chat ignores sends while busy.
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByRole("button", { name: /^(Send|Tutor is replying…)$/ })).toHaveText("Send", { timeout: 15_000 });
  await page.getByLabel("Your message").fill(text);
  await page.getByLabel("Your message").press("Enter");
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await ensureAccounts(page);
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);
  const section = page.getByRole("region", { name: LUCA.name });
  await section.getByText(`Add a subject for ${LUCA.name}`).click();
  await section.locator('[name="name"]').fill("Agricultural Science");
  await section.locator('[name="cycle"]').selectOption("Leaving Cert");
  await section.locator('[name="level"]').selectOption("Ordinary");
  await section.getByRole("button", { name: "Add subject" }).click();
  await section.getByRole("link", { name: "Edit Agricultural Science" }).click();
  await expect(page).toHaveURL(/\/admin\/subjects\/\d+$/);
  const subjectId = Number(new URL(page.url()).pathname.split("/").pop());
  await chooseFiles(page, {
    name: "Soil.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(
      ["Soil is made of minerals, organic matter, air and water.", "Soil texture depends on sand, silt and clay."]
        .map((p) => `${p} ${"Farmers test soil every year. ".repeat(10)}`)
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
  await page.getByRole("link", { name: /^Agricultural Science/ }).click();
  await page.getByRole("list", { name: "Topics" }).getByRole("link").first().click();
  await expect(page).toHaveURL(/\/learn\/topics\/\d+$/);
  topicUrl = new URL(page.url()).pathname;
  await page.getByRole("button", { name: "Start this topic" }).click();
  await expect(conversation(page).locator('[data-role="assistant"]')).toHaveCount(1, { timeout: 15_000 });
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0);
  await page.close();
});

test("every typed message is checked, and the verdict, reason and timing are stored with it", async ({ page }) => {
  await openTopic(page);
  await send(page, "What is soil made of?");
  await expect(conversation(page).locator('[data-role="assistant"]')).toHaveCount(2, { timeout: 15_000 });
  // The reply bubble appears as soon as the message is sent: wait for the reply to finish.
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0, { timeout: 15_000 });

  await expect.poll(() => stored("What is soil made of?")?.guard_verdict).toBe("on_topic");
  expect(stored("What is soil made of?")).toMatchObject({ guard_reason: "Mock check: on_topic." });
  expect(stored("What is soil made of?")!.guard_ms).toBeGreaterThanOrEqual(0);

  await send(page, "TRIGGER_OFF_TOPIC who won the match last night?");
  await expect(conversation(page).locator('[data-role="assistant"]')).toHaveCount(3, { timeout: 15_000 });
  // Let the reply finish (closing the page mid-stream would cancel it).
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(() => stored("TRIGGER_OFF_TOPIC who won the match last night?")?.guard_verdict).toBe("off_topic");
});

test("help-button messages and the lesson kick-off are written by the app and need no check", async ({ page }) => {
  await openTopic(page);
  await page.getByRole("group", { name: "Ask for help" }).getByRole("button", { name: "Hint" }).click();
  await expect(conversation(page).locator('[data-role="assistant"]')).toHaveCount(4, { timeout: 15_000 });
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(() => messagesInDb().some((m) => m.content.startsWith("Can I have a hint"))).toBe(true);
  const rows = messagesInDb().filter((m) => m.role === "user");
  expect(rows.find((m) => m.content.startsWith("[Lesson start]"))).toMatchObject({ guard_verdict: "on_topic", guard_ms: 0 });
  expect(rows.find((m) => m.content.startsWith("Can I have a hint"))).toMatchObject({ guard_verdict: "on_topic", guard_ms: 0 });
});

test("if the check can't be done, the message doesn't reach the tutor; Retry checks it again", async ({ page }) => {
  await openTopic(page);
  const repliesBefore = await conversation(page).locator('[data-role="assistant"]').count();
  await send(page, "TRIGGER_GUARD_FAIL how does clay hold water?");

  const alert = page.locator("main").getByRole("alert");
  await expect(alert).toContainText("I couldn't check that message. Please try again.", { timeout: 15_000 });
  await expect(conversation(page).locator('[data-role="assistant"]')).toHaveCount(repliesBefore); // no tutor reply
  await expect.poll(() => stored("TRIGGER_GUARD_FAIL how does clay hold water?")).toMatchObject({ guard_verdict: null });

  await alert.getByRole("button", { name: "Retry" }).click();
  await expect(conversation(page).locator('[data-role="assistant"]')).toHaveCount(repliesBefore + 1, { timeout: 15_000 });
  // The reply bubble appears while the request is still running: wait for it to finish.
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(() => stored("TRIGGER_GUARD_FAIL how does clay hold water?")?.guard_verdict).toBe("on_topic");
});
