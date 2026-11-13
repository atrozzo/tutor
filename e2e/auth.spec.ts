import { expect, test, type Page } from "@playwright/test";

// One shared, fresh database per run, so these steps build on each other.
test.describe.configure({ mode: "serial" });

const PARENT = { name: "Angelo", password: "parent-pass-1" };
const LUCA = { name: "Luca", year: "Year 9", pin: "1234" };
const SOFIA = { name: "Sofia", year: "Year 10", password: "sofia-pass-1" };

async function signIn(page: Page, name: string, secret: string) {
  await page.goto("/login");
  await page.getByRole("button", { name: new RegExp(`^${name}`) }).click();
  await page.locator('input[name="secret"]').fill(secret);
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function logOut(page: Page) {
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login$/);
}

test("first visit goes to setup, which validates the form", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/setup$/);

  await page.getByRole("button", { name: "Create accounts" }).click();
  await expect(page.locator("main").getByRole("alert")).toHaveText("Please fix the highlighted fields.");
  await expect(page.getByText("Enter a name").first()).toBeVisible();
});

test("school years are UK Year 7 to Year 11, and the list is readable in dark mode", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/setup");
  const year = page.locator('[name="students.0.schoolYear"]');
  const options = (await year.locator("option").allTextContents()).filter((o) => o.startsWith("Year"));
  expect(options).toEqual(["Year 7", "Year 8", "Year 9", "Year 10", "Year 11"]);
  // Options are drawn with the dark page colours: light text on a dark background.
  const colours = await year.locator("option").nth(1).evaluate((o) => {
    const s = getComputedStyle(o);
    return { bg: s.backgroundColor, fg: s.color };
  });
  expect(colours.bg).toBe("rgb(10, 10, 10)");
  expect(colours.fg).toBe("rgb(237, 237, 237)");
  expect(await year.evaluate((el) => getComputedStyle(el).colorScheme)).toContain("dark");

  // In light mode the same rule gives dark text on a white background.
  await page.emulateMedia({ colorScheme: "light" });
  const light = await year.locator("option").nth(1).evaluate((o) => {
    const s = getComputedStyle(o);
    return { bg: s.backgroundColor, fg: s.color };
  });
  expect(light).toEqual({ bg: "rgb(255, 255, 255)", fg: "rgb(23, 23, 23)" });
});

test("setup creates the parent and two students and signs the parent in", async ({ page }) => {
  await page.goto("/setup");
  await page.locator('[name="parent.displayName"]').fill(PARENT.name);
  await page.locator('[name="parent.password"]').fill(PARENT.password);
  await page.locator('[name="parent.confirmPassword"]').fill(PARENT.password);

  await page.locator('[name="students.0.displayName"]').fill(LUCA.name);
  await page.locator('[name="students.0.schoolYear"]').selectOption(LUCA.year);
  await page.locator('[name="students.0.secret"]').fill(LUCA.pin); // PIN is the default

  await page.locator('[name="students.1.displayName"]').fill(SOFIA.name);
  await page.locator('[name="students.1.schoolYear"]').selectOption(SOFIA.year);
  await page.locator('[name="students.1.secretKind"][value="password"]').check();
  await page.locator('[name="students.1.secret"]').fill(SOFIA.password);

  await page.getByRole("button", { name: "Create accounts" }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByText(`Signed in as ${PARENT.name}`)).toBeVisible();
  await expect(page.getByRole("heading", { name: LUCA.name })).toBeVisible();
  await expect(page.getByRole("heading", { name: SOFIA.name })).toBeVisible();

  // The session cookie is httpOnly and lasts about 30 days.
  const cookie = (await page.context().cookies()).find((c) => c.name === "tutor_session");
  expect(cookie?.httpOnly).toBe(true);
  const days = (cookie!.expires * 1000 - Date.now()) / 86_400_000;
  expect(days).toBeGreaterThan(29);
  expect(days).toBeLessThan(31);
});

test("setup cannot run again once accounts exist", async ({ page }) => {
  await page.goto("/setup");
  await expect(page).toHaveURL(/\/login$/);
});

test("a student signs in with a PIN and cannot open the parent area", async ({ page }) => {
  await signIn(page, LUCA.name, "0000");
  await expect(page.locator("main").getByRole("alert")).toHaveText("That's not right. Try again.");

  await page.locator('input[name="secret"]').fill(LUCA.pin);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/learn$/);
  await expect(page.getByText(`Hi ${LUCA.name}`)).toBeVisible();

  await page.goto("/admin");
  await expect(page).toHaveURL(/\/learn$/);

  await logOut(page);
  await page.goto("/learn");
  await expect(page).toHaveURL(/\/login$/);
});

test("the parent signs in with a password and is kept out of student pages", async ({ page }) => {
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);
  await page.goto("/learn");
  await expect(page).toHaveURL(/\/admin$/);
});

test("five wrong tries lock the account", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: new RegExp(`^${SOFIA.name}`) }).click();
  for (let i = 0; i < 5; i++) {
    await page.locator('input[name="secret"]').fill("wrong-password");
    // Wait for each sign-in request to finish before the next try.
    await Promise.all([
      page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/login")),
      page.getByRole("button", { name: "Sign in" }).click(),
    ]);
    await expect(page.getByRole("button", { name: "Sign in" })).toBeEnabled();
  }
  await expect(page.locator("main").getByRole("alert")).toContainText("Too many wrong tries");

  // Even the correct password is refused while locked.
  await page.locator('input[name="secret"]').fill(SOFIA.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator("main").getByRole("alert")).toContainText("Too many wrong tries");
  await expect(page).toHaveURL(/\/login$/);
});
