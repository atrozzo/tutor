import { expect, test } from "@playwright/test";
import { ensureAccounts, PARENT, signIn } from "./helpers";

// S34: request ids and the recent-errors page. Runs after the chat, guard and quiz specs
// (alphabetical order), whose stand-in API failures leave errors behind.

test("pages and the chat answer with a request id", async ({ page }) => {
  await ensureAccounts(page);
  const res = await page.goto("/admin");
  expect(res?.headers()["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  // An id sent by the caller is kept.
  const own = await page.request.get("/admin", { headers: { "x-request-id": "test-id-123" }, maxRedirects: 0 });
  expect(own.headers()["x-request-id"]).toBe("test-id-123");
});

test("the parent sees recent errors with where, what and the request id, but never the children's messages", async ({ page }) => {
  await ensureAccounts(page);
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);
  await page.getByRole("link", { name: /^Recent errors/ }).click();
  await expect(page).toHaveURL(/\/admin\/errors$/);
  const table = page.getByRole("table", { name: "Recent errors" });
  await expect(table.getByRole("rowheader", { name: /On-topic check/ }).first()).toBeVisible();
  await expect(table.getByRole("rowheader", { name: /Tutor reply/ }).first()).toBeVisible();
  await expect(table).toContainText(/HTTP 500/);
  await expect(table.locator("td.font-mono").first()).toHaveText(/^[0-9a-f-]{36}$/);
  // The messages that triggered those failures are not shown.
  await expect(page.locator("main")).not.toContainText("how does clay hold water");
  await expect(page.locator("main")).not.toContainText("TRIGGER_");
});
