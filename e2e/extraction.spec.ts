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
  // A scan has no text layer: the AI transcribes it, and the parent checks it before use (S29).
  await expect(row(page, "Scanned worksheet.pdf")).toContainText(/Transcribed \(\d+ characters\)\. Check it/, { timeout: 20_000 });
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

test("the parent checks and corrects a transcribed scan before the tutor uses it", async ({ page }) => {
  await signInAsParent(page);
  await page.goto(subjectUrl);
  await row(page, "Scanned worksheet.pdf").getByRole("link", { name: "Check the transcription of Scanned worksheet.pdf" }).click();
  await expect(page).toHaveURL(/\/admin\/documents\/\d+$/);
  await expect(page.getByText("The AI transcribed this scanned document")).toBeVisible();
  const box = page.getByLabel("Transcription", { exact: true });
  await expect(box).toHaveValue(/--- Page 1 ---\nScanned page 1: the area of a circle is \$A = \\pi r\^2\$\./);
  await expect(box).toHaveValue(/--- Page 2 ---/);
  // Maths is shown rendered in the preview.
  await expect(page.getByRole("region", { name: "Preview" }).locator(".katex").first()).toBeVisible();

  await box.fill("Scanned page 1: the area of a circle is $A = \\pi r^2$ (checked).");
  await page.getByRole("button", { name: "Save and use" }).click();
  await expect(page).toHaveURL(new RegExp(`${subjectUrl}$`));
  await expect(row(page, "Scanned worksheet.pdf")).toContainText(/Text ready · 2 pages · \d+ characters/);
});

test("a photo of a page is transcribed too", async ({ page }) => {
  await signInAsParent(page);
  await page.goto(subjectUrl);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 7)]);
  await chooseFiles(page, { name: "Board photo.jpg", mimeType: "image/jpeg", buffer: jpeg });
  await expect(row(page, "Board photo.jpg")).toContainText("Photo ·");
  await expect(row(page, "Board photo.jpg")).toContainText(/Transcribed/, { timeout: 20_000 });
  await row(page, "Board photo.jpg").getByRole("link", { name: "Check the transcription of Board photo.jpg" }).click();
  await expect(page.getByLabel("Transcription", { exact: true })).toHaveValue(/Solve \$x\^2 \+ 3 = 7\$ for \$x\$/);
  await page.getByRole("button", { name: "Save and use" }).click();
  await expect(row(page, "Board photo.jpg")).toContainText("Text ready");
});

test("retrying a damaged file fails again gracefully", async ({ page }) => {
  await signInAsParent(page);
  await page.goto(subjectUrl);
  await row(page, "Damaged.pdf").getByRole("button", { name: "Try reading Damaged.pdf again" }).click();
  await expect(row(page, "Damaged.pdf")).toContainText("Couldn't read the text", { timeout: 15_000 });
});
