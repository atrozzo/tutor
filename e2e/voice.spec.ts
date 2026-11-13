import { expect, test, type Page } from "@playwright/test";
import { fakeSpeech, fakeSynthesis } from "./fake-speech";
import { chooseFiles, ensureAccounts, logOutViaRequest, LUCA, PARENT, signIn } from "./helpers";

// S20 push-to-talk and S21 read-aloud, with scripted stand-ins for the browser's
// speech recognition and text-to-speech.
test.describe.configure({ mode: "serial" });

const SUBJECT = "Classics";
const PHRASES = ["what is", "what is a myth", "what is a Greek myth"];
let topicUrl = "";

function conversation(page: Page) {
  return page.getByRole("log", { name: "Conversation" });
}
async function openTopic(
  page: Page,
  script: Parameters<typeof fakeSpeech>[1] = { phrases: PHRASES },
  synthesis: Parameters<typeof fakeSynthesis>[1] = "supported",
) {
  await fakeSpeech(page, script);
  await fakeSynthesis(page, synthesis);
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
  await section.locator('[name="cycle"]').selectOption("Key Stage 3");
  await section.locator('[name="level"]').selectOption("Not tiered");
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
  // That text shows while the reply is still streaming: let it finish, or closing the page
  // drops the reply and the next test opens on an unanswered question.
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0, { timeout: 15_000 });
});

test("hold the mic while speaking and let go to stop (push-to-talk)", async ({ page }) => {
  await openTopic(page);
  // Let the page settle (the read-aloud controls appear once the voices load).
  await expect(page.getByRole("group", { name: "Read aloud" }).first()).toBeVisible();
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

test("letting go still stops the mic if the computer's clock is corrected during the hold", async ({ page }) => {
  await openTopic(page);
  await expect(page.getByRole("group", { name: "Read aloud" }).first()).toBeVisible();
  await page.getByRole("button", { name: "Speak", exact: true }).hover();
  await page.mouse.down();
  await expect(page.getByLabel("Your message")).toHaveValue("What is a Greek myth");
  // The wall clock jumps back, as when NTP or a VM (WSL, Docker) resyncs it.
  await page.evaluate(() => {
    const now = Date.now.bind(Date);
    Date.now = () => now() - 5000;
  });
  await page.waitForTimeout(500);
  await page.mouse.up();
  await expect(page.getByRole("button", { name: "Speak", exact: true })).toHaveAttribute("aria-pressed", "false");
});

test("optional: send automatically when the student stops speaking", async ({ page }) => {
  await openTopic(page);
  const before = await conversation(page).locator('[data-role="user"]').count();
  await page.getByText("Voice settings").click();
  await page.getByLabel("Send when I stop speaking").check();
  await page.getByRole("button", { name: "Speak", exact: true }).click();
  await expect(page.getByLabel("Your message")).toHaveValue("What is a Greek myth");
  await page.getByRole("button", { name: "Stop speaking", exact: true }).click();
  await expect(conversation(page).locator('[data-role="user"]')).toHaveCount(before + 1);
  await expect(conversation(page).locator('[data-role="user"]').last()).toHaveText("What is a Greek myth");
  await expect(page.getByLabel("Your message")).toHaveValue("");
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0, { timeout: 15_000 });
  // Remembered for the student (S22).
  await page.reload();
  await page.getByText("Voice settings").click();
  await expect(page.getByLabel("Send when I stop speaking")).toBeChecked();
  await page.getByLabel("Send when I stop speaking").uncheck();
  await expect.poll(async () => (await page.reload(), await page.getByText("Voice settings").click(), await page.getByLabel("Send when I stop speaking").isChecked())).toBe(false);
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

// ---------------------------------------------------------------- S21 read aloud

type Spoken = { text: string; lang: string; rate: number }[];
const spoken = (page: Page) => page.evaluate(() => (window as unknown as { __spoken: Spoken }).__spoken.map((u) => u.text).join(" "));
const cancels = (page: Page) => page.evaluate(() => (window as unknown as { __cancels: number }).__cancels);
const lastControls = (page: Page) => page.getByRole("group", { name: "Read aloud" }).last();

test("in voice mode, a reply is spoken with maths in words and no Markdown symbols", async ({ page }) => {
  await openTopic(page);
  await expect(page.getByRole("radio", { name: /Voice/ })).toBeChecked();
  await page.getByLabel("Your message").fill("Tell me about erosion");
  await page.getByLabel("Your message").press("Enter");
  await expect(lastControls(page).getByRole("button", { name: "Stop reading" })).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => spoken(page)).toContain("What would you like to look at next?");
  const text = await spoken(page);
  expect(text).toContain('You asked: "Tell me about erosion".');
  expect(text).toContain("Term: Erosion, Meaning: Wearing away of land.");
  expect(text).toContain("a squared plus b squared equals c squared");
  expect(text).toContain("E k equals a half m v squared");
  expect(text).not.toMatch(/[*#$|\\]/);
  expect(await page.evaluate(() => (window as unknown as { __spoken: Spoken }).__spoken[0].lang)).toBe("en-IE");
  // When it has finished, the message offers Replay.
  await expect(lastControls(page).getByRole("button", { name: "Replay this reply" })).toBeVisible({ timeout: 10_000 });
});

test("Stop and Replay on each message", async ({ page }) => {
  await openTopic(page);
  const first = page.getByRole("group", { name: "Read aloud" }).first();
  await first.getByRole("button", { name: "Replay this reply" }).click();
  await expect(first.getByRole("button", { name: "Stop reading" })).toBeVisible();
  const before = await cancels(page);
  await first.getByRole("button", { name: "Stop reading" }).click();
  await expect(first.getByRole("button", { name: "Replay this reply" })).toBeVisible();
  expect(await cancels(page)).toBeGreaterThan(before);
  // Only one message speaks at a time.
  await first.getByRole("button", { name: "Replay this reply" }).click();
  await lastControls(page).getByRole("button", { name: "Replay this reply" }).click();
  await expect(first.getByRole("button", { name: "Replay this reply" })).toBeVisible();
  await expect(lastControls(page).getByRole("button", { name: "Stop reading" })).toBeVisible();
});

test("speaking stops when the student starts talking or sends a message", async ({ page }) => {
  await openTopic(page);
  await lastControls(page).getByRole("button", { name: "Replay this reply" }).click();
  await expect(lastControls(page).getByRole("button", { name: "Stop reading" })).toBeVisible();
  await page.getByRole("button", { name: "Speak", exact: true }).click();
  await expect(lastControls(page).getByRole("button", { name: "Replay this reply" })).toBeVisible();
  await page.getByRole("button", { name: "Stop speaking", exact: true }).click();
  await expect(page.getByRole("button", { name: "Speak", exact: true })).toHaveAttribute("aria-pressed", "false");

  const first = page.getByRole("group", { name: "Read aloud" }).first();
  await first.getByRole("button", { name: "Replay this reply" }).click();
  await expect(first.getByRole("button", { name: "Stop reading" })).toBeVisible();
  const replies = await conversation(page).locator('[data-role="assistant"]').count();
  await page.getByLabel("Your message").press("Enter");
  // Sending stopped the old message at once.
  await expect(first.getByRole("button", { name: "Replay this reply" })).toBeVisible();
  await expect(conversation(page).locator('[data-role="assistant"]')).toHaveCount(replies + 1, { timeout: 15_000 });
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0, { timeout: 15_000 });
  // In voice mode the new reply is read aloud.
  await expect(lastControls(page).getByRole("button", { name: "Stop reading" })).toBeVisible();
});

test("without text-to-speech, the read-aloud controls are hidden", async ({ page }) => {
  await openTopic(page, { phrases: PHRASES }, "unsupported");
  await expect(page.getByRole("group", { name: "Read aloud" })).toHaveCount(0);
});

test("a device with only online voices never reads aloud, so replies don't leave for another company", async ({ page }) => {
  await openTopic(page, { phrases: PHRASES }, "online-only");
  await expect(page.getByRole("button", { name: "Speak", exact: true })).toBeVisible(); // the page is ready
  await expect(page.getByRole("group", { name: "Read aloud" })).toHaveCount(0);
  await page.getByLabel("Your message").fill("Who was Apollo?");
  await page.getByLabel("Your message").press("Enter");
  await expect(conversation(page).locator('[data-role="user"]').last()).toHaveText("Who was Apollo?");
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0, { timeout: 15_000 });
  expect(await page.evaluate(() => (window as unknown as { __spoken: unknown[] }).__spoken.length)).toBe(0);
  // Voice settings only offer the mic option, no voices.
  await page.getByText("Voice settings").click();
  await expect(page.getByRole("combobox", { name: "Voice", exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Send when I stop speaking")).toBeVisible();
});

// ---------------------------------------------------------------- S22 voice settings

const spokenLast = (page: Page) =>
  page.evaluate(() => (window as unknown as { __spoken: { text: string; rate: number; voice: string | null }[] }).__spoken.at(-1) ?? null);

test("text-only mode hides the mic and read-aloud, and is remembered for the student", async ({ page }) => {
  await openTopic(page);
  await page.getByRole("radio", { name: /Text only/ }).check({ force: true });
  await expect(page.getByRole("button", { name: "Speak", exact: true })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Read aloud" })).toHaveCount(0);
  await expect(page.getByText("Voice settings")).toHaveCount(0);

  // A reply isn't spoken.
  const spokenBefore = await page.evaluate(() => (window as unknown as { __spoken: unknown[] }).__spoken.length);
  await page.getByLabel("Your message").fill("Who was Hera?");
  await page.getByLabel("Your message").press("Enter");
  await expect(conversation(page).locator('[data-role="user"]').last()).toHaveText("Who was Hera?");
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0, { timeout: 15_000 });
  expect(await page.evaluate(() => (window as unknown as { __spoken: unknown[] }).__spoken.length)).toBe(spokenBefore);

  // Remembered after signing in again (stored for the student, not the device).
  await logOutViaRequest(page);
  await openTopic(page);
  await expect(page.getByRole("radio", { name: /Text only/ })).toBeChecked();
  await expect(page.getByRole("button", { name: "Speak", exact: true })).toHaveCount(0);

  await page.getByRole("radio", { name: /Voice/ }).check({ force: true });
  await expect(page.getByRole("button", { name: "Speak", exact: true })).toBeVisible();
});

test("choose a voice from the device and a speed from 0.75x to 1.5x", async ({ page }) => {
  await openTopic(page);
  await page.getByText("Voice settings").click();
  const voice = page.getByRole("combobox", { name: "Voice", exact: true });
  // On-device English voices only: online voices would send the text elsewhere.
  await expect(voice.locator("option")).toHaveText([
    "Automatic (Irish English if this device has it)",
    "Irish voice (en-IE)",
    "British voice (en-GB)",
  ]);
  await expect(page.getByLabel("Speed").locator("option")).toHaveText(["0.75x", "Normal (1x)", "1.25x", "1.5x"]);
  await voice.selectOption("fake-gb");
  await page.getByLabel("Speed").selectOption("1.25");
  await page.getByRole("button", { name: "▶ Test the voice" }).click();
  await expect.poll(() => spokenLast(page)).toMatchObject({ voice: "fake-gb", rate: 1.25 });

  // Kept for the student, and used for replies.
  await page.reload();
  await page.getByText("Voice settings").click();
  await expect(page.getByRole("combobox", { name: "Voice", exact: true })).toHaveValue("fake-gb");
  await expect(page.getByLabel("Speed")).toHaveValue("1.25");
  await lastControls(page).getByRole("button", { name: "Replay this reply" }).click();
  await expect.poll(() => spokenLast(page)).toMatchObject({ voice: "fake-gb", rate: 1.25 });

  // Back to the defaults for other tests.
  await page.getByRole("combobox", { name: "Voice", exact: true }).selectOption("");
  await page.getByLabel("Speed").selectOption("1");
  await expect.poll(async () => (await page.reload(), await page.getByText("Voice settings").click(), await page.getByLabel("Speed").inputValue())).toBe("1");
});

// ---------------------------------------------------------------- S31 hands-free

const status = (page: Page) => page.locator("[data-hands-free]");

test("hands-free: listens, sends when the student stops, the tutor speaks, then it listens again", async ({ page }) => {
  await openTopic(page, { turns: [["what is", "what is a myth"]] });
  await expect(page.getByRole("group", { name: "Read aloud" }).first()).toBeVisible();
  const before = await conversation(page).locator('[data-role="user"]').count();
  await page.getByRole("button", { name: /Hands-free off/ }).click();
  await expect(page.getByRole("button", { name: /Hands-free on/ })).toHaveAttribute("aria-pressed", "true");
  // The normal mic is replaced while hands-free is on.
  await expect(page.getByRole("button", { name: "Speak", exact: true })).toHaveCount(0);

  await expect(conversation(page).locator('[data-role="user"]')).toHaveCount(before + 1, { timeout: 10_000 });
  await expect(conversation(page).locator('[data-role="user"]').last()).toHaveText("What is a myth");
  await expect(status(page)).toHaveAttribute("data-hands-free", "speaking", { timeout: 15_000 });
  await expect(status(page)).toContainText("The tutor is speaking");
  await expect.poll(() => spoken(page)).toContain('You asked: "What is a myth".');
  // After the tutor finishes it listens again; with nothing said three times, it pauses itself.
  await expect(status(page)).toHaveAttribute("data-hands-free", "paused", { timeout: 20_000 });
  await expect(status(page)).toContainText("didn't hear anything");
  expect(await page.evaluate(() => (window as unknown as { __recognitionStarts: number }).__recognitionStarts)).toBeGreaterThanOrEqual(4);

  // One tap carries on; one tap pauses; and it can be switched off.
  await page.getByRole("button", { name: "▶ Carry on" }).click();
  await expect(status(page)).toHaveAttribute("data-hands-free", /listening|paused/);
  await page.getByRole("button", { name: /Hands-free on/ }).click();
  await expect(status(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Speak", exact: true })).toBeVisible();
});

test("hands-free: talking over the tutor interrupts it; its own voice through the mic doesn't", async ({ page }) => {
  // Turn 1: a question. Turn 2 (while the tutor speaks): the tutor's own words echoing back.
  // Turn 3 (still speaking): the student interrupts.
  await openTopic(page, { turns: [["tell me about myths"], ["here is a key idea"], ["wait", "wait I have a question"]] });
  await expect(page.getByRole("group", { name: "Read aloud" }).first()).toBeVisible();
  await page.getByRole("button", { name: /Hands-free off/ }).click();
  await expect(conversation(page).locator('[data-role="user"]').last()).toHaveText("Tell me about myths", { timeout: 10_000 });
  await expect(status(page)).toHaveAttribute("data-hands-free", "speaking", { timeout: 15_000 });

  const cancels = () => page.evaluate(() => (window as unknown as { __cancels: number }).__cancels);
  const startCancels = await cancels();
  // The echo is ignored; the interruption stops the tutor and is sent.
  await expect(conversation(page).locator('[data-role="user"]').last()).toHaveText("Wait I have a question", { timeout: 15_000 });
  expect(await cancels()).toBeGreaterThan(startCancels);
  await expect(conversation(page).locator('[data-role="user"]').filter({ hasText: "Here is a key idea" })).toHaveCount(0);

  await page.getByRole("button", { name: "⏸ Pause" }).click();
  await expect(status(page)).toHaveAttribute("data-hands-free", "paused");
  await page.getByRole("button", { name: /Hands-free on/ }).click();
});
