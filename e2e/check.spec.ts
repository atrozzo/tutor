import { expect, test } from "@playwright/test";

// S19: the device check page and the security headers. Chromium gets a fake microphone.
test.use({
  launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] },
  permissions: ["microphone"],
});

test("the device check shows a secure connection and a working microphone, without signing in", async ({ page }) => {
  const res = await page.goto("/check");
  expect(res?.status()).toBe(200);
  // localhost counts as a secure context, like the https://….ts.net address.
  await expect(page.getByRole("region", { name: "Connection" }).getByRole("status")).toContainText("Secure (HTTPS)");
  await page.getByRole("button", { name: "Test the microphone" }).click();
  await expect(page.getByRole("region", { name: "Microphone" }).getByRole("status")).toContainText("Microphone allowed");
  await expect(page.getByRole("meter", { name: "Microphone level" })).toBeVisible();
});

test("every page allows the microphone for this app only", async ({ page }) => {
  const res = await page.goto("/login");
  const headers = res!.headers();
  expect(headers["permissions-policy"]).toBe("microphone=(self), camera=(), geolocation=(), payment=()");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["referrer-policy"]).toBe("same-origin");
});
