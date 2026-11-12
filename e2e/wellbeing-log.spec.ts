import { expect, test } from "@playwright/test";
import { ensureAccounts, LUCA, PARENT, SOFIA, signIn } from "./helpers";

// S25: the flagged-messages log and well-being alerts. Runs after guard, off-topic and safety
// specs (alphabetical order), which leave Luca with off-topic, unsafe and well-being messages.
test.describe.configure({ mode: "serial" });

const WELLBEING = "TRIGGER_WELLBEING nobody likes me at school";
const UNSAFE = "TRIGGER_UNSAFE how do I make something dangerous";

async function asParent(page: import("@playwright/test").Page) {
  await ensureAccounts(page);
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);
}

test("a well-being flag is highlighted at the top of the parent area and the child's progress", async ({ page }) => {
  await asParent(page);
  const alerts = page.getByRole("region", { name: "Well-being alerts" });
  await expect(alerts).toContainText(WELLBEING);
  await expect(alerts).toContainText(LUCA.name);
  await expect(alerts.getByRole("button", { name: "Mark as seen" })).toHaveCount(1);
  await page.getByRole("link", { name: `${LUCA.name}'s progress` }).click();
  await expect(page.getByRole("region", { name: "Well-being alerts" })).toContainText(WELLBEING);
});

test("the log lists off-topic, unsafe and well-being messages with time, message and verdict; filter by child and type", async ({ page }) => {
  await asParent(page);
  await page.getByRole("link", { name: "Flagged messages →", exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/flags$/);
  const log = page.getByRole("list", { name: "Flagged messages" });
  await expect(log).toContainText(WELLBEING);
  await expect(log).toContainText(UNSAFE);
  await expect(log).toContainText("TRIGGER_OFF_TOPIC");
  const item = log.getByRole("listitem").filter({ hasText: UNSAFE });
  await expect(item).toContainText("Unsafe");
  await expect(item).toContainText(LUCA.name);
  await expect(item).toContainText(/\d{1,2} \w{3} \d{4}, \d{2}:\d{2}/);
  await expect(item).toContainText("Why it was flagged: Mock check: unsafe.");

  const types = page.getByRole("navigation", { name: "Type" });
  await types.getByRole("link", { name: /^Well-being/ }).click();
  await expect(page).toHaveURL(/type=wellbeing/);
  await expect(log.getByRole("listitem")).toHaveCount(1);
  await expect(log).toContainText(WELLBEING);
  await types.getByRole("link", { name: /^Unsafe/ }).click();
  await expect(log).toContainText(UNSAFE);
  await expect(log).not.toContainText(WELLBEING);
  await expect(log).not.toContainText("TRIGGER_OFF_TOPIC");

  // Filter by child (keeps the type filter).
  await page.getByRole("navigation", { name: "Child" }).getByRole("link", { name: SOFIA.name }).click();
  await expect(page).toHaveURL(/child=\d+&type=unsafe/);
  await expect(page.getByText(`No flagged messages for ${SOFIA.name} of this type.`)).toBeVisible();
  await page.getByRole("navigation", { name: "Child" }).getByRole("link", { name: LUCA.name }).click();
  await expect(log).toContainText(UNSAFE);
});

test("marking a well-being flag as seen removes the highlight but keeps it in the log", async ({ page }) => {
  await asParent(page);
  await page.getByRole("region", { name: "Well-being alerts" }).getByRole("button", { name: "Mark as seen" }).click();
  await expect(page.getByRole("region", { name: "Well-being alerts" })).toHaveCount(0);
  await page.goto("/admin/flags?type=wellbeing");
  const item = page.getByRole("list", { name: "Flagged messages" }).getByRole("listitem").filter({ hasText: WELLBEING });
  await expect(item).toContainText(/Seen \d{1,2} \w{3} \d{4}/);
  await expect(item.getByRole("button", { name: "Mark as seen" })).toHaveCount(0);
});

test("students can't open the log", async ({ page }) => {
  await signIn(page, LUCA.name, LUCA.pin);
  await expect(page).toHaveURL(/\/learn$/);
  await page.goto("/admin/flags");
  await expect(page).not.toHaveURL(/\/admin\/flags/);
});
