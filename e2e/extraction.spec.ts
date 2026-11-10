import { expect, test, type Page } from "@playwright/test";
import { BROKEN_PDF, makeDocx, makePdf, SAMPLE_LINES } from "../src/test/fixtures";
import { chooseFiles, ensureAccounts, PARENT, signIn, SOFIA } from "./helpers";

test.describe.configure({ mode: "serial" });

let subjectUrl = "";

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await ensureAccounts(page);
  await signInAsParent(page);
  const section = page.getByRole("region", { name: SOFIA.name });
  await section.getByText(`Add a subject for ${SOFIA.name}`).click();
  await section.locator('[name="name"]').fill("Science");
  await section.locator('[name="cycle"]').selectOption("Leaving Cert");
  await section.locator('[name="level"]').selectOption("Higher");
  await section.getByRole("button", { name: "Add subject" }).click();
  await section.getByRole("link", { name: "Edit Science" }).click();
  await expect(page).toHaveURL(/\/admin\/subjects\/\d+$/);
  subjectUrl = new URL(page.url()).pathname;
  await page.close();
});

/** Sign in and wait until the session is set before going anywhere else. */
async function signInAsParent(page: Page) {
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);
}

function row(page: Page, name: string) {
  return page.getByRole("list", { name: "Uploaded files" }).getByRole("listitem").filter({ hasText: name });
}

test("uploaded files are read automatically and their status is shown", async ({ page }) => {
  await signInAsParent(page);
  await page.goto(subjectUrl);
  await chooseFiles(page, [
    { name: "Syllabus.pdf", mimeType: "application/pdf", buffer: makePdf(SAMPLE_LINES) },
    { name: "Scanned worksheet.pdf", mimeType: "application/pdf", buffer: makePdf(["", ""]) },
    { name: "Damaged.pdf", mimeType: "application/pdf", buffer: BROKEN_PDF },
    {
      name: "Revision notes.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      buffer: await makeDocx(SAMPLE_LINES),
    },
  ]);

  // The list refreshes by itself while files are being read.
  await expect(row(page, "Syllabus.pdf")).toContainText(/Text ready · 3 pages · \d+ characters/, { timeout: 15_000 });
  await expect(row(page, "Revision notes.docx")).toContainText(/Text ready · \d+ characters/, { timeout: 15_000 });
  await expect(row(page, "Scanned worksheet.pdf")).toContainText("Scanned, needs OCR", { timeout: 15_000 });
  await expect(row(page, "Damaged.pdf")).toContainText("Couldn't read the text: This PDF couldn't be read. It may be damaged.", {
    timeout: 15_000,
  });
  // A failed file stays listed and can be retried.
  await expect(row(page, "Damaged.pdf").getByRole("button", { name: "Try reading Damaged.pdf again" })).toBeVisible();
});

test("the parent previews the extracted text", async ({ page }) => {
  await signInAsParent(page);
  await page.goto(subjectUrl);
  await row(page, "Syllabus.pdf").getByRole("link", { name: "Preview text of Syllabus.pdf" }).click();

  await expect(page).toHaveURL(/\/admin\/documents\/\d+$/);
  const text = page.getByLabel("Extracted text");
  await expect(text).toContainText("--- Page 1 ---");
  await expect(text).toContainText("The Normans arrived in Ireland in 1169");
  await expect(text).toContainText("Plantations of Ulster");
  await expect(page.getByText(/^[\d.]+ (B|KB) · 3 pages · \d+ characters$/)).toBeVisible();
});

test("the preview explains a scanned file", async ({ page }) => {
  await signInAsParent(page);
  await page.goto(subjectUrl);
  await row(page, "Scanned worksheet.pdf").getByRole("link", { name: "Preview text of Scanned worksheet.pdf" }).click();
  await expect(page.getByText("This looks like a scanned document")).toBeVisible();
});

test("retrying a damaged file fails again gracefully", async ({ page }) => {
  await signInAsParent(page);
  await page.goto(subjectUrl);
  await row(page, "Damaged.pdf").getByRole("button", { name: "Try reading Damaged.pdf again" }).click();
  await expect(row(page, "Damaged.pdf")).toContainText("Couldn't read the text", { timeout: 15_000 });
});
