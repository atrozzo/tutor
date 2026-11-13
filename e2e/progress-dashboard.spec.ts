import path from "node:path";
import Database from "better-sqlite3";
import { expect, test } from "@playwright/test";
import { chooseFiles, ensureAccounts, logOutViaRequest, LUCA, PARENT, signIn } from "./helpers";

// S23: the parent's progress dashboard.
test.describe.configure({ mode: "serial" });

const SUBJECT = "Engineering";
let topicIds: number[] = [];
let lucaId = 0;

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
    name: "Gears.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(
      ["Gears transfer motion between shafts.", "Levers multiply force around a pivot."]
        .map((p) => `${p} ${"Check every measurement twice. ".repeat(10)}`)
        .join("\n\n"),
    ),
  });
  await expect(page.getByRole("list", { name: "Uploaded files" })).toContainText("Text ready", { timeout: 15_000 });
  await page.goto(`/admin/subjects/${subjectId}/topics`);
  await page.getByRole("button", { name: "Generate topics" }).click();
  await page.getByRole("button", { name: /^Publish \d+ topics?$/ }).click({ timeout: 20_000 });
  await logOutViaRequest(page);

  // Luca studies the first topic.
  await signIn(page, LUCA.name, LUCA.pin);
  await expect(page).toHaveURL(/\/learn$/);
  await page.getByRole("link", { name: new RegExp(`^${SUBJECT}`) }).click();
  const links = page.getByRole("list", { name: "Topics" }).getByRole("link");
  await links.first().click();
  await expect(page).toHaveURL(/\/learn\/topics\/\d+$/);
  await page.getByRole("button", { name: "Start this topic" }).click();
  await expect(page.locator('[data-role="assistant"]')).toHaveCount(1, { timeout: 15_000 });
  await expect(page.locator('[data-streaming="true"]')).toHaveCount(0);
  await page.close();

  // Two marked attempts below the pass mark on the second topic (written straight to the database).
  const db = new Database(path.resolve(".e2e-data/db/tutor.sqlite"));
  try {
    lucaId = (db.prepare("select id from users where display_name = ?").get(LUCA.name) as { id: number }).id;
    topicIds = (
      db.prepare("select id from topics where subject_id = ? and status = 'published' order by position").all(subjectId) as { id: number }[]
    ).map((r) => r.id);
    const now = Math.floor(Date.now() / 1000);
    db.prepare(
      "insert into topic_progress (student_id, topic_id, status, best_score, quiz_attempts, started_at, last_activity_at) values (?, ?, 'quiz_pending', 55, 2, ?, ?)",
    ).run(lucaId, topicIds[1], now, now);
    const quiz = db.prepare("insert into quizzes (student_id, topic_id, attempt, status, percent, created_at) values (?, ?, ?, 'graded', ?, ?)");
    quiz.run(lucaId, topicIds[1], 1, 55, now);
    quiz.run(lucaId, topicIds[1], 2, 40, now);
  } finally {
    db.close();
  }
});

test("the parent opens a child's progress from the parent area", async ({ page }) => {
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);
  await page.getByRole("link", { name: `${LUCA.name}'s progress` }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/progress/${lucaId}$`));
  await expect(page.getByRole("heading", { name: LUCA.name, level: 2 })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Children" }).getByRole("link", { name: LUCA.name })).toHaveAttribute("aria-current", "page");
});

test("per subject: topics with status, best and latest score, attempts and last activity", async ({ page }) => {
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);
  await page.goto(`/admin/progress/${lucaId}`);
  const subject = page.getByRole("region", { name: SUBJECT, exact: true });
  await expect(subject).toContainText("0 of 2 passed");
  await subject.locator("summary").click();
  const rows = subject.getByRole("table").getByRole("row");
  await expect(rows).toHaveCount(3); // header + 2 topics
  await expect(rows.nth(1)).toContainText("In progress");
  await expect(rows.nth(1).getByRole("cell").nth(3)).toHaveText("0"); // attempts
  await expect(rows.nth(2)).toContainText("Quiz pending");
  await expect(rows.nth(2).getByRole("cell").nth(1)).toHaveText("55%"); // best
  await expect(rows.nth(2).getByRole("cell").nth(2)).toHaveText("40%"); // latest
  await expect(rows.nth(2).getByRole("cell").nth(3)).toHaveText("2");
  const today = new Date().toLocaleDateString("en-IE", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Dublin" });
  await expect(rows.nth(1).getByRole("cell").nth(4)).toHaveText(today);
});

test("topics below the pass mark after 2 attempts are highlighted", async ({ page }) => {
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);
  await page.goto(`/admin/progress/${lucaId}`);
  const help = page.getByRole("region", { name: "Needs help" });
  await expect(help).toContainText(`${SUBJECT}:`);
  await expect(help).toContainText("(best 55%, 2 attempts)");
  const subject = page.getByRole("region", { name: SUBJECT, exact: true });
  await expect(subject.locator("summary")).toContainText("1 needs help");
  await subject.locator("summary").click();
  await expect(subject.locator('tr[data-needs-help="true"]')).toHaveCount(1);
  await expect(subject.locator('tr[data-needs-help="true"]')).toContainText("Needs help");
});

test("study time per week, and the overview fits on one screen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);
  await page.goto(`/admin/progress/${lucaId}`);
  const summary = page.getByRole("region", { name: "Summary" });
  await expect(summary).toContainText("studied this week");
  await expect(summary).not.toContainText(/^0 min/);
  const chart = page.getByRole("region", { name: /Study time per week/ });
  await expect(chart.getByRole("table")).toHaveCount(1);
  await expect(chart.getByRole("row")).toHaveCount(9); // header + 8 weeks
  // Summary, chart and the needs-help box are all in the first screen; subjects start collapsed.
  for (const region of [summary, chart, page.getByRole("region", { name: "Needs help" })]) {
    const box = (await region.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(800);
  }
  expect(await page.locator("details[open]").count()).toBe(0);
});

test("the parent can switch between children; students can't open the dashboard", async ({ page }) => {
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);
  await page.goto(`/admin/progress/${lucaId}`);
  const other = page.getByRole("navigation", { name: "Children" }).getByRole("link").filter({ hasNotText: LUCA.name });
  const name = (await other.first().textContent())!;
  await other.first().click();
  await expect(page.getByRole("heading", { name, level: 2 })).toBeVisible();
  await expect(page.getByRole("region", { name: SUBJECT, exact: true })).toHaveCount(0);
  await logOutViaRequest(page);

  await signIn(page, LUCA.name, LUCA.pin);
  await expect(page).toHaveURL(/\/learn$/);
  await page.goto(`/admin/progress/${lucaId}`);
  await expect(page).not.toHaveURL(/\/admin\/progress/);
});

test("the weekly summary and weak areas are shown, with earlier weeks one click away", async ({ page }) => {
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);
  await page.goto(`/admin/progress/${lucaId}`);
  const week = page.getByRole("region", { name: /^This week/ });
  await expect(week).toContainText("Time studied");
  await expect(week).toContainText("Topics passed");
  await expect(week).toContainText("Average quiz score");
  await expect(week).toContainText(/\d+ (quiz|quizzes) marked/);
  await expect(page.getByRole("region", { name: "Weak areas" })).toBeVisible();

  await week.getByRole("link", { name: "‹ Previous week" }).click();
  await expect(page).toHaveURL(/\?week=\d{4}-\d{2}-\d{2}$/);
  const earlier = page.getByRole("region", { name: /^Week \(from Monday/ });
  await expect(earlier).toContainText("Time studied");
  await expect(earlier.getByRole("link", { name: "Next week ›" })).toBeVisible();
});
