import { expect, test, type Page } from "@playwright/test";
import { chooseFiles, ensureAccounts, logOutViaRequest, LUCA, PARENT, signIn } from "./helpers";

// The tutor replies come from the local stand-in API (e2e/mock-anthropic.mjs):
// a Markdown reply with bold text, a table, inline and display maths, streamed in pieces.
test.describe.configure({ mode: "serial" });

let topicUrl = "";

async function openTopicAsLuca(page: Page) {
  await signIn(page, LUCA.name, LUCA.pin);
  await expect(page).toHaveURL(/\/learn$/);
  await page.goto(topicUrl);
  await expect(page.getByLabel("Your message")).toBeEnabled();
}

function conversation(page: Page) {
  return page.getByRole("log", { name: "Conversation" });
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await ensureAccounts(page);
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);
  const section = page.getByRole("region", { name: LUCA.name });
  await section.getByText(`Add a subject for ${LUCA.name}`).click();
  await section.locator('[name="name"]').fill("Physics");
  await section.locator('[name="cycle"]').selectOption("Junior Cycle");
  await section.locator('[name="level"]').selectOption("Higher");
  await section.getByRole("button", { name: "Add subject" }).click();
  await section.getByRole("link", { name: "Edit Physics" }).click();
  await expect(page).toHaveURL(/\/admin\/subjects\/\d+$/);
  const subjectId = Number(new URL(page.url()).pathname.split("/").pop());
  await chooseFiles(page, {
    name: "Energy.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(
      ["Kinetic energy is the energy of motion.", "Potential energy is stored energy."]
        .map((p) => `${p} ${"It is measured in joules. ".repeat(10)}`)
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
  await page.getByRole("link", { name: /^Physics/ }).click();
  await page.getByRole("list", { name: "Topics" }).getByRole("link").first().click();
  await page.getByRole("button", { name: "Start this topic" }).click();
  await expect(page.getByLabel("Your message")).toBeVisible();
  // Starting a topic makes the tutor introduce it (S09); let that finish first.
  await expect(page.getByRole("log", { name: "Conversation" }).locator('[data-role="assistant"]')).toHaveCount(1, { timeout: 15_000 });
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0);
  topicUrl = new URL(page.url()).pathname;
  await page.close();
});

test("Enter sends, Shift+Enter adds a line, and the reply streams in", async ({ page }) => {
  await openTopicAsLuca(page);
  const input = page.getByLabel("Your message");
  await input.fill("What is kinetic energy?");
  await input.press("Shift+Enter");
  await input.pressSequentially("Give an example.");
  await expect(input).toHaveValue("What is kinetic energy?\nGive an example.");

  await input.press("Enter");
  await expect(input).toHaveValue("");
  // While the answer arrives it is shown in a live bubble...
  await expect(conversation(page).locator('[data-streaming="true"]')).toBeVisible();
  // ...and when complete it is a normal message.
  await expect(conversation(page).locator('[data-streaming="true"]')).toHaveCount(0, { timeout: 10_000 });

  await expect(conversation(page).locator('[data-role="user"]')).toHaveText("What is kinetic energy?\nGive an example.");
  await expect(conversation(page).locator('[data-role="assistant"]').last()).toContainText('You asked: "What is kinetic energy?');
});

test("Markdown, tables and maths render properly", async ({ page }) => {
  await openTopicAsLuca(page);
  const reply = conversation(page).locator('[data-role="assistant"]').last();
  await expect(reply.locator("strong")).toHaveText("key idea");
  await expect(reply.locator("table th")).toHaveText(["Term", "Meaning"]);
  await expect(reply.locator("table td").first()).toHaveText("Erosion");
  await expect(reply.locator(".katex").first()).toBeVisible(); // inline $a^2 + b^2 = c^2$
  await expect(reply.locator(".katex-display")).toHaveCount(1); // $$E_k = \frac{1}{2}mv^2$$
  // No raw TeX outside the rendered maths. (KaTeX keeps the source in a hidden
  // MathML annotation for screen readers, so look only at the text around it.)
  const textOutsideMaths = await reply.evaluate((el) => {
    const copy = el.cloneNode(true) as HTMLElement;
    copy.querySelectorAll(".katex").forEach((k) => k.remove());
    return copy.textContent ?? "";
  });
  expect(textOutsideMaths).not.toContain("$");
  expect(textOutsideMaths).not.toContain("\\frac");
});

test("the conversation is kept when the page is reopened", async ({ page }) => {
  await openTopicAsLuca(page);
  await expect(conversation(page).locator('[data-role="user"]')).toHaveCount(1);
  await expect(conversation(page).locator('[data-role="assistant"]')).toHaveCount(2); // intro + answer
});

test("an AI failure shows a friendly message, and Retry answers the same question", async ({ page }) => {
  await openTopicAsLuca(page);
  await page.getByLabel("Your message").fill("Why is the sky blue? TRIGGER_FAIL_THEN_OK");
  await page.getByRole("button", { name: "Send" }).click();

  const alert = page.locator("main").getByRole("alert");
  await expect(alert).toContainText("The AI service had a problem. Try again shortly.", { timeout: 15_000 });
  await alert.getByRole("button", { name: "Retry" }).click();

  await expect(alert).toHaveCount(0, { timeout: 15_000 });
  await expect(conversation(page).locator('[data-role="assistant"]').last()).toContainText("You asked: \"Why is the sky blue?");
  // The question was stored once, not once per attempt.
  await expect(conversation(page).locator('[data-role="user"]', { hasText: "Why is the sky blue?" })).toHaveCount(1);
});

test("a declined request becomes a friendly reply that steers back to the topic", async ({ page }) => {
  await openTopicAsLuca(page);
  await page.getByLabel("Your message").fill("TRIGGER_REFUSAL tell me something else");
  await page.getByLabel("Your message").press("Enter");
  await expect(conversation(page).locator('[data-role="assistant"]').last()).toHaveText(
    "I can't help with that one. Let's get back to the topic. What would you like to go over?",
    { timeout: 10_000 },
  );
});

test("the chat API is only for the student who owns the topic", async ({ page, request }) => {
  const topicId = topicUrl.split("/").pop();
  const anonymous = await request.post(`/api/topics/${topicId}/chat`, { data: { message: "hi" } });
  expect(anonymous.status()).toBe(401);

  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);
  const asParent = await page.request.post(`/api/topics/${topicId}/chat`, { data: { message: "hi" } });
  expect(asParent.status()).toBe(403);
  await logOutViaRequest(page);

  await signIn(page, LUCA.name, LUCA.pin);
  await expect(page).toHaveURL(/\/learn$/);
  const unknown = await page.request.post(`/api/topics/999999/chat`, { data: { message: "hi" } });
  expect(unknown.status()).toBe(404);
  const empty = await page.request.post(`/api/topics/${topicId}/chat`, { data: { message: "   " } });
  expect(empty.status()).toBe(400);
});

test("the chat fits a phone screen, including tables and formulas", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openTopicAsLuca(page);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
