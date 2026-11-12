import path from "node:path";
import Database from "better-sqlite3";
import { expect, test, type Page } from "@playwright/test";
import { ensureAccounts, LUCA, PARENT, signIn } from "./helpers";

// S27: AI usage and the monthly cap. Runs after the specs that used the AI (alphabetical order),
// so this month already has some spend. The test pushes spend up with one extra usage row,
// and removes it (and resets the cap) afterwards so later specs can still use the AI.
test.describe.configure({ mode: "serial" });

const DB = path.resolve(".e2e-data/db/tutor.sqlite");
const MARKER = "e2e-cap-test";

function withDb<T>(fn: (db: Database.Database) => T): T {
  const db = new Database(DB);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}
const spentThisMonth = () =>
  withDb((db) => (db.prepare("select coalesce(sum(cost_eur), 0) as s from ai_usage").get() as { s: number }).s);
/** Add (or replace) a usage row so this month's spend becomes `target` euro. */
function setSpend(target: number) {
  withDb((db) => {
    db.prepare("delete from ai_usage where feature = ?").run(MARKER);
    const now = (db.prepare("select coalesce(sum(cost_eur), 0) as s from ai_usage").get() as { s: number }).s;
    db.prepare("insert into ai_usage (feature, model, input_tokens, output_tokens, cost_eur) values (?, 'claude-sonnet-5-5', 0, 0, ?)").run(
      MARKER,
      Math.max(0, target - now),
    );
  });
}

test.afterAll(() => {
  withDb((db) => {
    db.prepare("delete from ai_usage where feature = ?").run(MARKER);
    db.prepare("delete from app_settings where key = 'monthly_cost_cap_eur'").run();
  });
});

async function asParent(page: Page) {
  await ensureAccounts(page);
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);
}

test("every call is logged with its cost; spend this month per child and feature", async ({ page }) => {
  expect(spentThisMonth()).toBeGreaterThan(0);
  await asParent(page);
  await page.getByRole("link", { name: "AI usage and cap →" }).click();
  await expect(page).toHaveURL(/\/admin\/usage$/);
  await expect(page.getByRole("region", { name: "This month" })).toContainText("of €40.00");
  const perChild = page.getByRole("region", { name: "Per child" });
  await expect(perChild.getByRole("rowheader", { name: LUCA.name })).toBeVisible();
  await expect(perChild.getByRole("rowheader", { name: "Parent tasks" })).toBeVisible(); // topic planning
  const perFeature = page.getByRole("region", { name: "Per feature" });
  for (const f of ["Tutor replies", "On-topic check", "Topic planning", "Quiz writing", "Quiz marking"]) {
    await expect(perFeature.getByRole("rowheader", { name: f })).toBeVisible();
  }
  await page.getByText("How costs are worked out").click();
  await expect(page.getByRole("cell", { name: "claude-sonnet-5-5" })).toBeVisible();
});

test("at 80% of the cap the parent sees a warning", async ({ page }) => {
  setSpend(34); // 85% of €40
  await asParent(page);
  const banner = page.getByRole("region", { name: "AI spending" });
  await expect(banner).toContainText("85% of this month's AI cap used");
  await expect(banner).toContainText("€34.00 of €40.00");
});

test("at 100% AI calls stop with a friendly message; raising the cap brings it back", async ({ page }) => {
  setSpend(41);
  await asParent(page);
  await expect(page.getByRole("region", { name: "AI spending" })).toContainText("The AI is paused");

  // The child gets a friendly message instead of a reply.
  const student = await page.context().browser()!.newPage();
  await signIn(student, LUCA.name, LUCA.pin);
  await expect(student).toHaveURL(/\/learn$/);
  await student.getByRole("link", { name: /^Technical Graphics/ }).click(); // from quiz.spec (its quiz is marked, so the chat is open)
  await student.getByRole("list", { name: "Topics" }).getByRole("link").first().click();
  await expect(student.getByLabel("Your message")).toBeEnabled();
  await expect(student.locator('[data-streaming="true"]')).toHaveCount(0, { timeout: 15_000 });
  await student.getByLabel("Your message").fill("What is an isometric view?");
  await student.getByLabel("Your message").press("Enter");
  await expect(student.locator("main").getByRole("alert")).toContainText("used this month's AI allowance", { timeout: 15_000 });

  // The parent raises the cap (admin settings) and the tutor answers again.
  await page.goto("/admin/usage");
  const cap = page.getByRole("form", { name: "Monthly cap" });
  await cap.getByLabel("Monthly cap (€)").fill("60");
  await cap.getByRole("button", { name: "Save cap" }).click();
  await expect(cap.getByRole("status")).toHaveText("Saved.");
  await expect(page.getByRole("region", { name: "This month" })).toContainText("of €60.00");
  await expect(page.getByRole("region", { name: "AI spending" })).toHaveCount(0); // 41/60 = 68%: no warning

  await student.locator("main").getByRole("alert").getByRole("button", { name: "Retry" }).click();
  await expect(student.getByRole("log", { name: "Conversation" }).locator('[data-role="assistant"]').last()).toContainText(
    'You asked: "What is an isometric view?"',
    { timeout: 15_000 },
  );
  await student.close();
});
