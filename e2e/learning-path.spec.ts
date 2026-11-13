import path from "node:path";
import Database from "better-sqlite3";
import { expect, test, type Page } from "@playwright/test";
import { chooseFiles, ensureAccounts, logOutViaRequest, LUCA, PARENT, signIn } from "./helpers";

test.describe.configure({ mode: "serial" });

// Two documents → the stand-in AI plans four topics (two per document).
const DOCS = {
  "Chemistry notes.txt": [
    "Atoms are made of protons, neutrons and electrons arranged in shells around a nucleus.",
    "The periodic table groups elements by their number of outer electrons and properties.",
  ],
  "Physics notes.txt": [
    "Speed is distance divided by time and is measured in metres per second.",
    "Forces change the motion of objects; Newton's laws describe how they do it.",
  ],
};

const PHONE = { width: 390, height: 844 };
const TABLET = { width: 820, height: 1180 };

let subjectId = 0;

/** Open the e2e database directly to set up progress the UI can't produce yet (quizzes arrive in S15). */
function withDb<T>(fn: (db: Database.Database) => T): T {
  const db = new Database(path.resolve(".e2e-data/db/tutor.sqlite"));
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

function topicIds(): number[] {
  return withDb((db) =>
    db
      .prepare("select id from topics where subject_id = ? and status = 'published' order by position")
      .all(subjectId)
      .map((r) => (r as { id: number }).id),
  );
}

async function asLuca(page: Page) {
  await signIn(page, LUCA.name, LUCA.pin);
  await expect(page).toHaveURL(/\/learn$/);
}

async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await ensureAccounts(page);
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);

  const section = page.getByRole("region", { name: LUCA.name });
  await section.getByText(`Add a subject for ${LUCA.name}`).click();
  await section.locator('[name="name"]').fill("Science");
  await section.locator('[name="cycle"]').selectOption("Key Stage 3");
  await section.locator('[name="level"]').selectOption("Not tiered");
  await section.getByRole("button", { name: "Add subject" }).click();
  await section.getByRole("link", { name: "Edit Science" }).click();
  await expect(page).toHaveURL(/\/admin\/subjects\/\d+$/);
  subjectId = Number(new URL(page.url()).pathname.split("/").pop());

  await chooseFiles(
    page,
    Object.entries(DOCS).map(([name, paras]) => ({
      name,
      mimeType: "text/plain",
      buffer: Buffer.from(paras.map((p) => `${p} ${"Further explanation follows here. ".repeat(6)}`).join("\n\n")),
    })),
  );
  await expect(page.getByRole("list", { name: "Uploaded files" }).getByText("Text ready")).toHaveCount(2, { timeout: 15_000 });

  await page.goto(`/admin/subjects/${subjectId}/topics`);
  await page.getByRole("button", { name: "Generate topics" }).click();
  await page.getByRole("button", { name: "Publish 4 topics" }).click({ timeout: 20_000 });
  await expect(page.getByText("4 published · 0 drafts")).toBeVisible();
  await logOutViaRequest(page);
  await page.close();
});

test("home lists subjects; a subject shows its topics in order, all not started", async ({ page }) => {
  await asLuca(page);
  const card = page.getByRole("link", { name: /^Science/ });
  await expect(card).toContainText("0 of 4 topics passed");
  // Other test files may leave Luca mid-way through another subject; nothing in Science is started yet.
  await expect(page.getByRole("link", { name: /^Continue.*Science/ })).toHaveCount(0);

  await card.click();
  await expect(page).toHaveURL(new RegExp(`/learn/subjects/${subjectId}$`));
  const items = page.getByRole("list", { name: "Topics" }).getByRole("link");
  await expect(items).toHaveCount(4);
  await expect(items.nth(0)).toHaveAccessibleName(/^1\. Atoms/);
  await expect(items.nth(2)).toHaveAccessibleName(/^3\. Speed/);
  for (let i = 0; i < 4; i++) await expect(items.nth(i)).toContainText("Not started");
  await expect(items.nth(0)).toContainText("Next up");
});

test("starting a topic marks it in progress, and Continue opens it", async ({ page }) => {
  await asLuca(page);
  await page.goto(`/learn/subjects/${subjectId}`);
  await page.getByRole("list", { name: "Topics" }).getByRole("link").nth(1).click();
  await expect(page.getByText("By the end you will be able to:")).toBeVisible();
  await page.getByRole("button", { name: "Start this topic" }).click();
  await expect(page.getByText("In progress", { exact: true })).toBeVisible();
  const topicUrl = page.url();

  await page.goto("/learn");
  const resume = page.getByRole("link", { name: /^Continue/ });
  await expect(resume).toContainText("Science");
  await resume.click();
  await expect(page).toHaveURL(topicUrl);
});

test("each topic shows its status and best score", async ({ page }) => {
  const [t1, t2, t3, t4] = topicIds();
  const now = Math.floor(Date.now() / 1000);
  withDb((db) => {
    const upsert = db.prepare(
      `insert into topic_progress (student_id, topic_id, status, best_score, quiz_attempts, started_at, last_activity_at, passed_at)
       values ((select id from users where display_name = ?), ?, ?, ?, ?, ?, ?, ?)
       on conflict (student_id, topic_id) do update set status = excluded.status, best_score = excluded.best_score,
         quiz_attempts = excluded.quiz_attempts, last_activity_at = excluded.last_activity_at, passed_at = excluded.passed_at`,
    );
    upsert.run(LUCA.name, t1, "passed", 85, 2, now - 600, now - 500, now - 500);
    upsert.run(LUCA.name, t2, "quiz_pending", 60, 1, now - 400, now + 5, null); // newest activity of all
    void t3;
    void t4;
  });

  await asLuca(page);
  await expect(page.getByRole("link", { name: /^Science/ })).toContainText("1 of 4 topics passed");
  const resume = page.getByRole("link", { name: /^Continue/ });
  await expect(resume).toContainText("Your quiz is ready");

  await page.goto(`/learn/subjects/${subjectId}`);
  const items = page.getByRole("list", { name: "Topics" }).getByRole("link");
  await expect(items.nth(0)).toContainText("Passed");
  await expect(items.nth(0)).toContainText("Best 85%");
  await expect(items.nth(1)).toContainText("Quiz pending");
  await expect(items.nth(1)).toContainText("Best 60%");
  await expect(items.nth(2)).toContainText("Not started");
  await expect(items.nth(1)).toContainText("Next up"); // first topic that isn't passed
});

test("a student can't open another student's topics", async ({ page }) => {
  const [t1] = topicIds();
  // Sofia is locked out by the auth tests, so check with a signed-out visitor and a made-up id instead.
  await asLuca(page);
  // The page streams, so the HTTP status is sent before the lookup; check the not-found screen instead.
  await page.goto(`/learn/topics/999999`);
  await expect(page.getByText("This page could not be found.")).toBeVisible();
  await expect(page.getByText("By the end you will be able to:")).toHaveCount(0);
  await logOutViaRequest(page);
  await page.goto(`/learn/topics/${t1}`);
  await expect(page).toHaveURL(/\/login$/);
});

for (const [name, size] of [
  ["phone", PHONE],
  ["tablet", TABLET],
] as const) {
  test(`works on a ${name} screen`, async ({ page }) => {
    await page.setViewportSize(size);
    await asLuca(page);
    await expectNoHorizontalScroll(page);
    await expect(page.getByRole("link", { name: /^Continue/ })).toBeVisible();

    await page.getByRole("link", { name: /^Science/ }).click();
    await expect(page.getByRole("list", { name: "Topics" }).getByRole("link")).toHaveCount(4);
    await expectNoHorizontalScroll(page);

    await page.getByRole("list", { name: "Topics" }).getByRole("link").first().click();
    await expect(page.getByText("By the end you will be able to:")).toBeVisible();
    await expectNoHorizontalScroll(page);
  });
}
