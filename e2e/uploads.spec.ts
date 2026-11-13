import { expect, test, type Page } from "@playwright/test";
import { chooseFiles, ensureAccounts, LUCA, PARENT, signIn } from "./helpers";

test.describe.configure({ mode: "serial" });

const PDF = Buffer.from("%PDF-1.7\n1 0 obj\n<< >>\nendobj\n%%EOF\n");

let subjectUrl = "";

/** Create (once) a subject for Luca to upload into, and remember its page. */
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await ensureAccounts(page);
  await signIn(page, PARENT.name, PARENT.password);
  const section = page.getByRole("region", { name: LUCA.name });
  await section.getByText(`Add a subject for ${LUCA.name}`).click();
  await section.locator('[name="name"]').fill("History");
  await section.locator('[name="cycle"]').selectOption("Key Stage 3");
  await section.locator('[name="level"]').selectOption("Not tiered");
  await section.getByRole("button", { name: "Add subject" }).click();
  await section.getByRole("link", { name: "Edit History" }).click();
  await expect(page).toHaveURL(/\/admin\/subjects\/\d+$/);
  subjectUrl = new URL(page.url()).pathname;
  await page.close();
});

async function openSubject(page: Page) {
  await signIn(page, PARENT.name, PARENT.password);
  await expect(page).toHaveURL(/\/admin$/);
  await page.goto(subjectUrl);
  await expect(page.getByRole("heading", { name: "History: program material" })).toBeVisible();
}

function fileList(page: Page) {
  return page.getByRole("list", { name: "Uploaded files" });
}

test("the parent uploads several files and sees name, type, size and date", async ({ page }) => {
  await openSubject(page);
  await expect(page.getByText("No files yet.")).toBeVisible();

  await chooseFiles(page, [
    { name: "Syllabus.pdf", mimeType: "application/pdf", buffer: PDF },
    { name: "Chapter 1 notes.md", mimeType: "text/markdown", buffer: Buffer.from("# The Normans\nThey arrived in 1169.") },
  ]);

  await expect(fileList(page).getByRole("listitem")).toHaveCount(2);
  const pdfRow = fileList(page).getByRole("listitem").filter({ hasText: "Syllabus.pdf" });
  await expect(pdfRow).toContainText(`PDF · ${PDF.length} B`);
  await expect(pdfRow).toContainText(/\d{1,2} \w{3} \d{4}/);
  await expect(fileList(page).getByText("Chapter 1 notes.md")).toBeVisible();
});

test("a large file (over the 10 MB proxy buffer) arrives complete", async ({ page }) => {
  await openSubject(page);
  const twelveMb = Buffer.alloc(12 * 1024 * 1024, "a");
  await chooseFiles(page, { name: "big-reading.txt", mimeType: "text/plain", buffer: twelveMb });
  const row = fileList(page).getByRole("listitem").filter({ hasText: "big-reading.txt" });
  await expect(row).toContainText("Text · 12 MB", { timeout: 20_000 });
});

test("unsupported, fake and duplicate files are rejected with a clear message", async ({ page }) => {
  await openSubject(page);
  await chooseFiles(page, [
    { name: "game.exe", mimeType: "application/octet-stream", buffer: Buffer.from("MZ") },
    { name: "holiday-photo.pdf", mimeType: "application/pdf", buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]) },
    { name: "Syllabus copy.pdf", mimeType: "application/pdf", buffer: PDF },
  ]);

  const progress = page.getByRole("list", { name: "Upload progress" });
  await expect(progress.getByText("Only PDF, Word (.docx), text (.txt), Markdown (.md) and photos (JPG, PNG, WebP, HEIC) can be uploaded.")).toBeVisible();
  await expect(progress.getByText("This file isn't a valid PDF.")).toBeVisible();
  await expect(progress.getByText('This file was already uploaded as "Syllabus.pdf".')).toBeVisible();
  await expect(fileList(page).getByRole("listitem")).toHaveCount(3);
});

test("the parent deletes a file", async ({ page }) => {
  await openSubject(page);
  await page.getByRole("button", { name: "Delete Chapter 1 notes.md" }).click();
  await expect(fileList(page).getByText("Chapter 1 notes.md")).toHaveCount(0);
  await expect(fileList(page).getByRole("listitem")).toHaveCount(2);

  await page.goto("/admin");
  const history = page.getByRole("region", { name: LUCA.name }).getByRole("listitem").filter({ hasText: "History" });
  await expect(history).toContainText("Key Stage 3 · Not tiered · 2 files");
});

test("students and signed-out visitors can't upload", async ({ page, request }) => {
  const subjectId = subjectUrl.split("/").pop();
  const put = (headers: Record<string, string> = {}) =>
    page.request.put(`/api/subjects/${subjectId}/documents`, {
      headers: { "X-File-Name": "sneaky.pdf", "Content-Type": "application/octet-stream", ...headers },
      data: PDF,
    });

  const anonymous = await request.put(`/api/subjects/${subjectId}/documents`, {
    headers: { "X-File-Name": "sneaky.pdf" },
    data: PDF,
  });
  expect(anonymous.status()).toBe(401);

  await signIn(page, LUCA.name, LUCA.pin);
  await expect(page).toHaveURL(/\/learn$/);
  const asStudent = await put();
  expect(asStudent.status()).toBe(403);
});
