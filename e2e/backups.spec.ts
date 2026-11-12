import { expect, test } from "@playwright/test";
import { ensureAccounts, PARENT, signIn } from "./helpers";

// S28: the parent sees backups and can make one now (the nightly schedule is off in tests).
test("the parent area shows backups, and 'Back up now' makes one", async ({ page }) => {
  await ensureAccounts(page);
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);
  const panel = page.getByRole("region", { name: "Backups" });
  await expect(panel).toContainText("Every night after 03:00");
  await panel.getByRole("button", { name: "Back up now" }).click();
  await expect(panel).toContainText(/Last backup \d{1,2} \w{3} \d{4}, \d{2}:\d{2} \(\d+ KB database, \d+ files?\) · \d+ of 14 kept/);
  await expect(panel.getByRole("alert")).toHaveCount(0);
});
