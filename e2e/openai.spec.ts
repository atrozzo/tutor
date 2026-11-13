import path from "node:path";
import Database from "better-sqlite3";
import { expect, test, type Page } from "@playwright/test";
import { ensureAccounts, LUCA, PARENT, signIn } from "./helpers";

// ADR-10: the parent switches the tutor chat to OpenAI. Runs after off-topic.spec (alphabetical
// order), whose Woodwork topic is open for chat. The stand-in API also speaks OpenAI's
// Responses API. Claude is restored afterwards for the later specs.
test.describe.configure({ mode: "serial" });

const MOCK_API = "http://127.0.0.1:3199";
const DB = path.resolve(".e2e-data/db/tutor.sqlite");

test.afterAll(() => {
  const db = new Database(DB);
  try {
    db.prepare("delete from app_settings where key = 'ai_provider'").run();
  } finally {
    db.close();
  }
});

type TutorRequest = { api?: string };
const tutorRequests = async (page: Page): Promise<TutorRequest[]> => (await (await page.request.get(`${MOCK_API}/debug/tutor-requests`)).json()).requests;

async function asParent(page: Page) {
  await ensureAccounts(page);
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);
}

function conversation(page: Page) {
  return page.getByRole("log", { name: "Conversation" });
}
async function send(page: Page, text: string) {
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0, { timeout: 15_000 });
  const before = await conversation(page).locator('[data-role="assistant"]').count();
  await page.getByLabel("Your message").fill(text);
  await page.getByLabel("Your message").press("Enter");
  await expect(conversation(page).locator('[data-role="assistant"]')).toHaveCount(before + 1, { timeout: 15_000 });
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0, { timeout: 15_000 });
  return conversation(page).locator('[data-role="assistant"]').last();
}

test("the parent switches the tutor chat to ChatGPT; replies and the on-topic check then come from OpenAI", async ({ page }) => {
  await asParent(page);
  await page.goto("/admin/usage");
  const which = page.getByRole("form", { name: "AI provider" });
  await expect(which.getByRole("radio", { name: /Claude \(Anthropic\)/ })).toBeChecked();
  await which.getByRole("radio", { name: /ChatGPT \(OpenAI\)/ }).check();
  await which.getByRole("button", { name: "Save AI choice" }).click();
  await expect(which.getByRole("status")).toHaveText("Saved. New messages use this AI.");
  await page.reload();
  await expect(page.getByRole("form", { name: "AI provider" }).getByRole("radio", { name: /ChatGPT \(OpenAI\)/ })).toBeChecked();

  // The student chats as usual.
  const student = await page.context().browser()!.newPage();
  await signIn(student, LUCA.name, LUCA.pin);
  await expect(student).toHaveURL(/\/learn$/);
  await student.getByRole("link", { name: /^Woodwork/ }).click();
  await student.getByRole("list", { name: "Topics" }).getByRole("link").first().click();
  await expect(student.getByLabel("Your message")).toBeEnabled();

  const before = (await tutorRequests(student)).length;
  const reply = await send(student, "What is a dovetail joint?");
  await expect(reply).toContainText('You asked: "What is a dovetail joint?"');
  const after = await tutorRequests(student);
  expect(after.length).toBe(before + 1);
  expect(after.at(-1)!.api).toBe("openai");

  // Off-topic: OpenAI's check stops it, and the tutor isn't called.
  const redirect = await send(student, "Who won the match? TRIGGER_OFF_TOPIC");
  await expect(redirect).toContainText("Woodwork");
  expect((await tutorRequests(student)).length).toBe(before + 1);
  await student.close();

  // The cost of each model is listed, to compare the two.
  await page.reload();
  const perModel = page.getByRole("region", { name: "Per model" });
  await expect(perModel.getByRole("rowheader", { name: "gpt-6.1-sol" })).toBeVisible();
  await expect(perModel.getByRole("rowheader", { name: "gpt-6-luna" })).toBeVisible();
  await expect(perModel.getByRole("rowheader", { name: "claude-sonnet-5-5" })).toBeVisible();

  // Back to Claude.
  const form = page.getByRole("form", { name: "AI provider" });
  await form.getByRole("radio", { name: /Claude \(Anthropic\)/ }).check();
  await form.getByRole("button", { name: "Save AI choice" }).click();
  await expect(form.getByRole("status")).toHaveText("Saved. New messages use this AI.");
});
