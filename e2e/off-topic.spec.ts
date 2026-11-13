import { expect, test, type Page } from "@playwright/test";
import { chooseFiles, ensureAccounts, logOutViaRequest, LUCA, PARENT, signIn } from "./helpers";

// The stand-in API classifies messages containing TRIGGER_OFF_TOPIC as off-topic, and
// lists the tutor requests it received at /debug/tutor-requests.
test.describe.configure({ mode: "serial" });

const MOCK_API = "http://127.0.0.1:3199";
const SUBJECT = "Woodwork";
let topicUrl = "";
let topicTitle = "";

type TutorRequest = { messages: { role: string; content: string }[] };
async function tutorRequests(page: Page): Promise<TutorRequest[]> {
  return (await (await page.request.get(`${MOCK_API}/debug/tutor-requests`)).json()).requests;
}

function conversation(page: Page) {
  return page.getByRole("log", { name: "Conversation" });
}
async function openTopic(page: Page) {
  await signIn(page, LUCA.name, LUCA.pin);
  await expect(page).toHaveURL(/\/learn$/);
  await page.goto(topicUrl);
  await expect(page.getByLabel("Your message")).toBeEnabled();
}
async function sendAndWait(page: Page, text: string) {
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0, { timeout: 15_000 });
  const before = await conversation(page).locator('[data-role="assistant"]').count();
  await page.getByLabel("Your message").fill(text);
  await page.getByLabel("Your message").press("Enter");
  await expect(conversation(page).locator('[data-role="assistant"]')).toHaveCount(before + 1, { timeout: 15_000 });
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
  await section.locator('[name="name"]').fill(SUBJECT);
  await section.locator('[name="cycle"]').selectOption("Key Stage 3");
  await section.locator('[name="level"]').selectOption("Not tiered");
  await section.getByRole("button", { name: "Add subject" }).click();
  await section.getByRole("link", { name: `Edit ${SUBJECT}` }).click();
  await expect(page).toHaveURL(/\/admin\/subjects\/\d+$/);
  const subjectId = Number(new URL(page.url()).pathname.split("/").pop());
  await chooseFiles(page, {
    name: "Joints.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(
      ["A joint connects two pieces of wood.", "A dovetail joint is strong and decorative."]
        .map((p) => `${p} ${"Measure twice and cut once. ".repeat(10)}`)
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
  const first = page.getByRole("list", { name: "Topics" }).getByRole("link").first();
  topicTitle = ((await first.getAttribute("aria-label")) ?? "").replace(/^\d+\.\s*/, "");
  await first.click();
  await expect(page).toHaveURL(/\/learn\/topics\/\d+$/);
  topicUrl = new URL(page.url()).pathname;
  await page.getByRole("button", { name: "Start this topic" }).click();
  await expect(conversation(page).locator('[data-role="assistant"]')).toHaveCount(1, { timeout: 15_000 });
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0);
  await page.close();
});

test("an off-topic message gets the fixed redirect, and the tutor model is not called", async ({ page }) => {
  await openTopic(page);
  const callsBefore = (await tutorRequests(page)).length;

  const reply = await sendAndWait(page, "TRIGGER_OFF_TOPIC who won the football last night?");
  await expect(reply).toHaveText(`Let's stay on ${SUBJECT} — ask me about ${topicTitle}.`);
  expect((await tutorRequests(page)).length).toBe(callsBefore);
});

test("the off-topic text never reaches the tutor later, either", async ({ page }) => {
  await openTopic(page);
  const reply = await sendAndWait(page, "What is a dovetail joint?");
  await expect(reply).toContainText('You asked: "What is a dovetail joint?"');

  const last = (await tutorRequests(page)).at(-1)!;
  const sent = JSON.stringify(last.messages);
  expect(sent).toContain("What is a dovetail joint?");
  expect(sent).not.toContain("football");
  expect(sent).not.toContain("Let's stay on");
});

test("after three off-topic messages in a row, the redirect adds a reminder of the goal", async ({ page }) => {
  await openTopic(page);
  const one = await sendAndWait(page, "TRIGGER_OFF_TOPIC what's your favourite game?");
  await expect(one).not.toContainText("Remember");
  const two = await sendAndWait(page, "TRIGGER_OFF_TOPIC tell me a joke");
  await expect(two).not.toContainText("Remember");
  const three = await sendAndWait(page, "TRIGGER_OFF_TOPIC write my English essay");
  await expect(three).toContainText(`Let's stay on ${SUBJECT} — ask me about ${topicTitle}.`);
  await expect(three).toContainText(`Remember, your goal right now is to learn ${topicTitle} and get ready for the quiz.`);

  // Back on topic: the tutor answers, and the run starts again.
  const back = await sendAndWait(page, "Sorry! How do I mark out a joint?");
  await expect(back).toContainText("You asked:");
  const again = await sendAndWait(page, "TRIGGER_OFF_TOPIC one more game?");
  await expect(again).not.toContainText("Remember");
});
