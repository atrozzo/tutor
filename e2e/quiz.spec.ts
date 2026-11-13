import { expect, test, type Page } from "@playwright/test";
import { fakeSpeech, fakeSynthesis } from "./fake-speech";
import { chooseFiles, ensureAccounts, logOutViaRequest, LUCA, PARENT, signIn } from "./helpers";

/** An 8×8 white PNG: the stand-in API reads any photo as the same three steps. */
const PHOTO_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAD0lEQVR4nGP4jwMwDC0JALoev0Ewkwr8AAAAAElFTkSuQmCC";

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
  await section.locator('[name="cycle"]').selectOption("Key Stage 3");
  await section.locator('[name="level"]').selectOption("Not tiered");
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

  // One question per screen, with progress.
  await expect(page.getByText(/^Question 1 of \d+$/)).toBeVisible({ timeout: 20_000 });
  const count = await page.getByRole("navigation", { name: "Questions" }).getByRole("button").count();
  expect(count).toBeGreaterThanOrEqual(5);
  expect(count).toBeLessThanOrEqual(10);
  await expect(page.getByText(`Question 1 of ${count}`)).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "Quiz progress" })).toHaveAttribute("aria-valuenow", "0");
});

test("answer keys, model answers and rubrics are not on the page", async ({ page }) => {
  await openTopic(page);
  await page.goto(`${topicUrl}/quiz`);
  await expect(page.getByText(/^Question 1 of \d+$/)).toBeVisible();
  const html = await page.content();
  expect(html).not.toMatch(/matches the material|Subtracts 3 from both sides|Gets x = 4|A clear answer to|correctOption|modelAnswer|rubric/);
});

test("the tutor chat is closed while the quiz is open", async ({ page }) => {
  await openTopic(page);
  const card = page.getByRole("region", { name: "Quiz" });
  await expect(card).toContainText("Your quiz is open");
  await expect(page.getByLabel("Your message")).toHaveCount(0);
  await expect(page.getByRole("log", { name: "Conversation" })).toHaveCount(0);
  const topicId = topicUrl.split("/").pop();
  const res = await page.request.post(`/api/topics/${topicId}/chat`, { data: { message: "Can you tell me the answers?" } });
  expect(res.status()).toBe(409);
  expect((await res.json()).error).toContain("Finish your quiz first");
  await card.getByRole("link", { name: "Continue the quiz" }).click();
  await expect(page).toHaveURL(/\/quiz/);
});

test("one question per screen: choose, type or speak, show working with a maths preview, back and next", async ({ page }) => {
  await fakeSpeech(page, { phrases: ["front", "front top and side views"] });
  await fakeSynthesis(page);
  await openTopic(page);
  await page.goto(`${topicUrl}/quiz`);
  const question = (n: number) => page.getByRole("region", { name: `Question ${n}`, exact: true });

  // 1: multiple choice.
  await expect(question(1)).toContainText("Multiple choice");
  // Voice mode: the question can be read aloud; moving on stops it.
  await question(1).getByRole("button", { name: "Read the question aloud" }).click();
  await expect(question(1).getByRole("button", { name: "Stop reading" })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __spoken: { text: string }[] }).__spoken.map((u) => u.text).join(" ")))
    .toContain("A: The first idea.");
  await question(1).getByLabel("Option B").check();
  await expect(question(1).locator('[data-save-state="saved"]')).toBeVisible();
  const cancels = await page.evaluate(() => (window as unknown as { __cancels: number }).__cancels);
  await page.getByRole("button", { name: "Next" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __cancels: number }).__cancels)).toBeGreaterThan(cancels);
  await expect(page.getByRole("button", { name: "Stop reading" })).toHaveCount(0);

  // 2: short answer.
  await expect(page.getByText(/^Question 2 of \d+$/)).toBeVisible();
  // Spoken answer (S20/S16), then edited by typing.
  await question(2).getByRole("button", { name: "Speak", exact: true }).click();
  await expect(question(2).getByLabel("Your answer")).toHaveValue("Front top and side views");
  await question(2).getByRole("button", { name: "Stop speaking", exact: true }).click();
  await expect(question(2).getByRole("button", { name: "Speak", exact: true })).toHaveAttribute("aria-pressed", "false");
  // Text-only mode (S22): no mic in the quiz either.
  await page.getByRole("radio", { name: /Text only/ }).check({ force: true });
  await expect(question(2).getByRole("button", { name: "Speak", exact: true })).toHaveCount(0);
  await page.getByRole("radio", { name: /Voice/ }).check({ force: true });
  await expect(question(2).getByRole("button", { name: "Speak", exact: true })).toBeVisible();
  await question(2).getByLabel("Your answer").fill("It shows the object from the front, top and side.");
  await expect(question(2).locator('[data-save-state="saved"]')).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "Quiz progress" })).toHaveAttribute("aria-valuenow", "2");

  // Back keeps the choice.
  await page.getByRole("button", { name: "Back" }).click();
  await expect(question(1).getByLabel("Option B")).toBeChecked();

  // The last question is the worked problem, with a live maths preview.
  const nav = page.getByRole("navigation", { name: "Questions" });
  await expect(nav.getByRole("button").first()).toBeVisible();
  const total = await nav.getByRole("button").count();
  await nav.getByRole("button", { name: new RegExp(`^Question ${total}`) }).click();
  await expect(question(total)).toContainText("Worked problem");
  await question(total).getByLabel("Your working").fill("$x + 3 = 7$\n$x = 7 - 3$\n$x = 4$ TRIGGER_GRADE_FAIL");
  const preview = question(total).getByRole("region", { name: "Preview" });
  await expect(preview.locator(".katex")).toHaveCount(3);
  await expect(question(total).locator('[data-save-state="saved"]')).toBeVisible();
  await expect(nav.getByRole("button", { name: `Question ${total}, answered` })).toBeVisible();
});

test("answers and the open question survive a reload", async ({ page }) => {
  await openTopic(page);
  await page.goto(`${topicUrl}/quiz?q=2`);
  const question = (n: number) => page.getByRole("region", { name: `Question ${n}`, exact: true });
  await expect(question(2).getByLabel("Your answer")).toHaveValue("It shows the object from the front, top and side.");
  await question(2).getByLabel("Your answer").fill("Front, top and side views.");
  await expect(question(2).locator('[data-save-state="saved"]')).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(/\?q=2$/);
  await expect(question(2).getByLabel("Your answer")).toHaveValue("Front, top and side views.");
  await page.getByRole("button", { name: "Back" }).click();
  await expect(question(1).getByLabel("Option B")).toBeChecked();
});

test("a worked problem can be answered with a photo: the steps are read, shown to check and correct, and kept with the photo", async ({ page }) => {
  await openTopic(page);
  await page.goto(`${topicUrl}/quiz`);
  const nav = page.getByRole("navigation", { name: "Questions" });
  await expect(nav.getByRole("button").first()).toBeVisible();
  const total = await nav.getByRole("button").count();
  await nav.getByRole("button", { name: new RegExp(`^Question ${total}`) }).click();
  const worked = page.getByRole("region", { name: `Question ${total}`, exact: true });
  await expect(worked).toContainText("Worked problem");
  await expect(worked.getByRole("button", { name: "📷 Take a photo" })).toBeVisible();
  await expect(worked.getByLabel("Your working")).toHaveValue(/TRIGGER_GRADE_FAIL/);

  // Replacing typed working asks first.
  let asked = "";
  page.once("dialog", (d) => {
    asked = d.message();
    void d.accept();
  });
  await worked.getByLabel("Choose a photo").setInputFiles({ name: "working.png", mimeType: "image/png", buffer: Buffer.from(PHOTO_PNG, "base64") });
  await expect(worked.getByLabel("Your working")).toHaveValue("Step 1: $x^2 + 3 = 7$\nStep 2: $x^2 = 4$\nStep 3: $x = 2$", { timeout: 15_000 });
  expect(asked).toContain("Replace your working");
  const photo = worked.getByRole("region", { name: "Your photo" });
  await expect(photo).toContainText("Check the steps below match your photo");
  await expect.poll(() => photo.getByRole("img", { name: "Photo of your working" }).evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await expect(worked.getByRole("region", { name: "Preview" }).locator(".katex")).toHaveCount(3);

  // The student corrects a step; the photo stays with the answer, also after a reload.
  await worked.getByLabel("Your working").fill("Step 1: $x^2 + 3 = 7$\nStep 2: $x^2 = 4$\nStep 3: $x = \\pm 2$ TRIGGER_GRADE_FAIL");
  await expect(worked.locator('[data-save-state="saved"]')).toBeVisible();
  await page.reload();
  await expect(worked.getByLabel("Your working")).toHaveValue(/x = \\pm 2\$ TRIGGER_GRADE_FAIL$/);
  await expect(worked.getByRole("region", { name: "Your photo" })).toBeVisible();
});

test("submitting scores multiple choice at once, marks written answers with feedback, and shows the total", async ({ page }) => {
  await openTopic(page);
  await page.goto(`${topicUrl}/quiz`);
  await expect(page.getByText(/^Question 1 of \d+$/)).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Questions" });
  const total = await nav.getByRole("button").count();
  await nav.getByRole("button", { name: new RegExp(`^Question ${total}`) }).click();
  await page.getByRole("button", { name: "Review answers" }).click();

  const review = page.getByRole("region", { name: "Review" });
  await expect(review).toContainText("Not answered");
  await expect(page.getByRole("note")).toContainText(`${total - 3} questions aren't answered yet`);
  await page.getByRole("button", { name: "Submit quiz" }).click();

  // Multiple choice is marked at once; the stand-in API fails the first marking of the written answers.
  const answers = page.getByRole("region", { name: "Your answers" });
  await expect(answers.getByRole("listitem", { name: "Question 1" })).toContainText("1 / 1");
  await expect(answers.getByRole("listitem", { name: "Question 1" })).toContainText("Your answer · Correct answer");
  await expect(answers.getByRole("listitem", { name: "Question 3" })).toContainText("0 / 1");
  await expect(page.getByRole("button", { name: "Submit quiz" })).toHaveCount(0);
  await expect(page.locator("main").getByRole("alert")).toContainText("Your written answers couldn't be marked", { timeout: 20_000 });
  await page.getByRole("button", { name: "Try again" }).click();

  // Open answers: half marks from the stand-in (1 of 2 each), with feedback. 3 of 11 marks in all.
  const score = page.getByRole("region", { name: "Score" });
  await expect(score).toBeVisible({ timeout: 20_000 });
  await expect(score).toContainText("27%");
  await expect(score).toContainText("3 out of 11 marks");
  await expect(score).toContainText("Not yet");
  await expect(score).toContainText("You need 70% to pass");
  const q2 = answers.getByRole("listitem", { name: "Question 2" });
  await expect(q2).toContainText("1 / 2");
  await expect(q2).toContainText("Front, top and side views.");
  await expect(q2.getByRole("note", { name: "Feedback" })).toContainText("Mock feedback for question 2: 1 of 2.");
  await q2.getByText("A good answer").click();
  await expect(q2).toContainText("A clear answer to");
  // The worked problem (answered with a photo): its photo, and feedback that names a step.
  const workedResult = answers.getByRole("listitem", { name: `Question ${total}` });
  await expect(workedResult.getByRole("img", { name: "Photo of your working" })).toBeVisible();
  await expect(workedResult.getByRole("note", { name: "Feedback" })).toContainText("Step 3:");
  await expect(answers.getByRole("listitem", { name: "Question 4" })).toContainText("0 / 2");
  await expect(answers.getByRole("listitem", { name: "Question 4" })).toContainText("Not answered");

  // The topic shows the score, and the chat is back.
  await page.goto(topicUrl);
  await expect(page.getByText("Best quiz score 27%")).toBeVisible();
  await expect(page.getByText("Quiz pending").first()).toBeVisible();
  await expect(page.getByLabel("Your message")).toBeEnabled();
  await expect(page.getByText("Your quiz is open")).toHaveCount(0);
});

test("'Review my mistakes' opens the tutor on the wrong answers, then a retake with new questions; every attempt is listed", async ({ page }) => {
  await openTopic(page);
  await page.goto(`${topicUrl}/quiz`);
  const steps = page.getByRole("region", { name: "Next steps" });
  await expect(steps.getByRole("button", { name: "Retake the quiz" })).toHaveCount(0);
  await expect(steps).toContainText("Go over your mistakes with the tutor first");
  const firstPrompts = await page.getByRole("region", { name: "Your answers" }).getByRole("listitem").allTextContents();

  // The review: a fresh session that starts from the missed questions (question 1 was right).
  const before = (await (await page.request.get("http://127.0.0.1:3199/debug/tutor-requests")).json()).count;
  await steps.getByRole("button", { name: "Review my mistakes" }).click();
  await expect(page).toHaveURL(/\/learn\/topics\/\d+\?review=\d+$/);
  const first = conversation(page).locator('[data-role="assistant"]').first();
  await expect(first).toContainText("Good effort: you scored 27%", { timeout: 15_000 });
  await expect(first).toContainText("starting with question 2");
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0);
  const sent = (await (await page.request.get("http://127.0.0.1:3199/debug/tutor-requests")).json()).requests.slice(before);
  const kickoff = JSON.stringify(sent[0].messages);
  expect(kickoff).toContain("[Quiz review]");
  expect(kickoff).toContain("Question 2 (1 of 2 marks)");
  expect(kickoff).not.toContain("Question 1 (");
  await expect(page.getByText(/^Earlier sessions/)).toBeVisible(); // the lesson so far is kept
  await expect(page.getByRole("region", { name: "Quiz" })).toContainText("ready for the quiz");

  // The retake is open now, with new questions.
  await page.goto(`${topicUrl}/quiz`);
  await page.getByRole("region", { name: "Next steps" }).getByRole("button", { name: "Retake the quiz" }).click();
  await expect(page.getByText(/^Question 1 of \d+$/)).toBeVisible({ timeout: 20_000 });
  const nav = page.getByRole("navigation", { name: "Questions" });
  const total = await nav.getByRole("button").count();
  for (let n = 1; n <= total; n++) {
    const q = page.getByRole("region", { name: `Question ${n}`, exact: true });
    expect(firstPrompts.join("\n")).not.toContain((await q.locator("p").nth(1).textContent()) ?? "");
    if (await q.getByText("Multiple choice").count()) await q.getByLabel("Option B").check();
    else await q.getByRole("textbox").fill("A full answer GRADE_FULL");
    await expect(q.locator('[data-save-state="saved"]')).toBeVisible();
    await page.getByRole("button", { name: n === total ? "Review answers" : "Next" }).click();
  }
  await page.getByRole("button", { name: "Submit quiz" }).click();

  const score = page.getByRole("region", { name: "Score" });
  await expect(score).toContainText("100%", { timeout: 20_000 });
  await expect(score).toContainText("Passed");
  const attempts = page.getByRole("region", { name: "All attempts" });
  await expect(attempts).toContainText("Best 100% · Latest 100%");
  await expect(attempts.getByRole("row")).toHaveCount(3); // header + 2 attempts
  await expect(attempts.getByRole("row").nth(1)).toContainText("Passed");
  await expect(attempts.getByRole("row").nth(2)).toContainText("27%");
  await expect(page.getByRole("button", { name: "Practise again with new questions" })).toBeVisible();

  await page.goto(topicUrl);
  await expect(page.getByText("Best quiz score 100%")).toBeVisible();
  await expect(page.getByText("Passed").first()).toBeVisible();
});

test("the parent reviews any attempt and changes a mark with a note; totals recalculate and the child sees it", async ({ page }) => {
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);
  await page.getByRole("link", { name: `${LUCA.name}'s progress` }).click();
  const subject = page.getByRole("region", { name: SUBJECT, exact: true });
  await subject.locator("summary").click();
  await subject.getByRole("link", { name: /quiz \(2 attempts\)$/ }).first().click();
  await expect(page).toHaveURL(/\/admin\/quizzes\/\d+$/);

  // The latest attempt (100%), with links to every attempt.
  const total = page.getByRole("region", { name: "Total" });
  await expect(total).toContainText("100%");
  await expect(page.getByRole("navigation", { name: "Attempts" }).getByRole("link")).toHaveCount(2);
  const q2 = page.getByRole("listitem", { name: "Question 2" });
  await expect(q2).toContainText("2 / 2");
  await expect(q2).toContainText("A full answer GRADE_FULL");
  await expect(q2).toContainText("AI feedback");
  await q2.getByText(/Model answer/).click();
  await expect(q2).toContainText("States the main idea (1 mark)");

  // Change the mark: 10 of 11 → 91%, still passed.
  await q2.getByRole("button", { name: "Change mark" }).click();
  await q2.getByLabel(/New mark/).fill("1");
  // A note is required: without one, nothing is saved.
  await q2.getByRole("button", { name: "Save mark" }).click();
  await expect(q2.locator('[data-testid="mark"]')).toHaveText("2 / 2");
  await q2.getByLabel(/Note/).fill("No example from the material.");
  await q2.getByRole("button", { name: "Save mark" }).click();
  await expect(q2.locator('[data-testid="mark"]')).toHaveText("1 / 2(AI gave 2)");
  await expect(q2.getByRole("list", { name: "Mark changes" })).toContainText("Changed from 2 to 1");
  await expect(q2.getByRole("list", { name: "Mark changes" })).toContainText("No example from the material.");
  await expect(total).toContainText("91%");
  await expect(total).toContainText("10 out of 11 marks");
  await expect(total).toContainText("Passed");

  // The first attempt is there too.
  await page.getByRole("navigation", { name: "Attempts" }).getByRole("link", { name: /Attempt 1/ }).click();
  await expect(page.getByRole("region", { name: "Total" })).toContainText("27%");
  await logOutViaRequest(page);

  // The child sees the change on their results.
  await openTopic(page);
  await page.goto(`${topicUrl}/quiz`);
  const answers = page.getByRole("region", { name: "Your answers" });
  await expect(answers.getByRole("listitem", { name: "Question 2" })).toContainText("1 / 2");
  await expect(answers.getByRole("note", { name: "Changed by your parent" })).toContainText(
    "Your parent changed this mark (it was 2): “No example from the material.”",
  );
  await expect(page.getByRole("region", { name: "Score" })).toContainText("91%");
});
