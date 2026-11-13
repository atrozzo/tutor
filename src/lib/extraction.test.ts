import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { documentTexts } from "@/db/schema";
import { BROKEN_PDF, makeDocx, makePdf, SAMPLE_LINES } from "@/test/fixtures";
import { testDb } from "@/test/db";
import { createInitialAccounts } from "./auth/accounts";
import { deleteDocument, getDocument, saveUpload } from "./documents";
import {
  classify,
  extractFromBuffer,
  extractPending,
  getDocumentText,
  markPending,
  meaningfulChars,
  normalizeText,
  runExtraction,
  withTimeout,
} from "./extraction";
import { createSubject } from "./subjects";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

async function setup() {
  const db = testDb();
  const [, luca] = await createInitialAccounts(db, {
    parent: { displayName: "Angelo", password: "parent-pass-1", confirmPassword: "parent-pass-1" },
    students: [
      { displayName: "Luca", schoolYear: "Year 9", secretKind: "pin", secret: "1234" },
      { displayName: "Sofia", schoolYear: "Year 10", secretKind: "pin", secret: "5678" },
    ],
  });
  const subject = createSubject(db, luca.id, { name: "History", cycle: "Key Stage 3", level: "Not tiered", notes: null });
  const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), "tutor-extract-"));
  dirs.push(uploadsDir);
  const upload = (fileName: string, data: Buffer) =>
    saveUpload(db, { subjectId: subject.id, fileName, body: Readable.from([data]), uploadsDir });
  return { db, uploadsDir, upload };
}

describe("text helpers", () => {
  it("normalizes newlines, NULs, trailing spaces and blank lines", () => {
    expect(normalizeText("a  \r\nb\u0000\r\n\r\n\r\n\r\nc\t \n")).toBe("a\nb\n\nc");
  });

  it("ignores page markers and whitespace when counting content", () => {
    expect(meaningfulChars("--- Page 1 ---\nab c\n\n--- Page 2 ---\n")).toBe(3);
  });

  it("flags too little text as needing OCR, scaled by page count", () => {
    expect(classify("x".repeat(99), null)).toBe("needs_ocr");
    expect(classify("x".repeat(100), null)).toBe("done");
    expect(classify("x".repeat(200), 10)).toBe("needs_ocr"); // 10 pages need 250
    expect(classify("x".repeat(250), 10)).toBe("done");
  });
});

describe("extractFromBuffer", () => {
  it("reads text from each PDF page, with page markers", async () => {
    const { text, pageCount } = await extractFromBuffer("pdf", makePdf(SAMPLE_LINES));
    expect(pageCount).toBe(3);
    expect(text).toContain("--- Page 1 ---");
    expect(text).toContain("--- Page 3 ---");
    expect(text).toContain("The Normans arrived in Ireland in 1169");
    expect(text).toContain("Plantations of Ulster");
  });

  it("reads Word documents", async () => {
    const { text, pageCount } = await extractFromBuffer("docx", await makeDocx(["Fractions & decimals", "½ = 0.5"]));
    expect(pageCount).toBeNull();
    expect(text).toBe("Fractions & decimals\n\n½ = 0.5");
  });

  it("reads text and Markdown, dropping a UTF-8 BOM", async () => {
    const { text } = await extractFromBuffer("md", Buffer.from("﻿# Title\n\nBody"));
    expect(text).toBe("# Title\n\nBody");
  });

  it("explains damaged files instead of crashing", async () => {
    await expect(extractFromBuffer("pdf", BROKEN_PDF)).rejects.toThrow(/couldn't be read/);
    await expect(extractFromBuffer("docx", Buffer.from("PK\u0003\u0004 not a zip"))).rejects.toThrow(/Word document couldn't be read/);
  });
});

describe("runExtraction", () => {
  it("stores the text and marks the document done", async () => {
    const { db, uploadsDir, upload } = await setup();
    const doc = await upload("syllabus.pdf", makePdf(SAMPLE_LINES));
    expect(doc.extractionStatus).toBe("pending");

    expect(await runExtraction(db, doc.id, uploadsDir)).toBe("done");
    const after = getDocument(db, doc.id)!;
    expect(after).toMatchObject({ extractionStatus: "done", pageCount: 3, extractionError: null });
    expect(after.charCount).toBeGreaterThan(150);
    expect(after.extractedAt).toBeInstanceOf(Date);
    expect(getDocumentText(db, doc.id)).toContain("Medieval towns");
  });

  it("flags a PDF of blank (scanned) pages as needing OCR", async () => {
    const { db, uploadsDir, upload } = await setup();
    const doc = await upload("scan.pdf", makePdf(["", "", ""]));
    expect(await runExtraction(db, doc.id, uploadsDir)).toBe("needs_ocr");
    expect(getDocument(db, doc.id)).toMatchObject({ extractionStatus: "needs_ocr", pageCount: 3, charCount: 0 });
  });

  it("records a failure with a message, keeping the upload", async () => {
    const { db, uploadsDir, upload } = await setup();
    const doc = await upload("broken.pdf", BROKEN_PDF);
    expect(await runExtraction(db, doc.id, uploadsDir)).toBe("failed");
    expect(getDocument(db, doc.id)).toMatchObject({
      extractionStatus: "failed",
      extractionError: "This PDF couldn't be read. It may be damaged.",
    });
    expect(getDocumentText(db, doc.id)).toBeNull();
  });

  it("records a failure when the file has gone missing from disk", async () => {
    const { db, uploadsDir, upload } = await setup();
    const doc = await upload("notes.txt", Buffer.from(SAMPLE_LINES.join("\n")));
    fs.rmSync(path.join(uploadsDir, doc.storagePath));
    expect(await runExtraction(db, doc.id, uploadsDir)).toBe("failed");
  });

  it("gives up on work that takes too long", async () => {
    const never = new Promise<never>(() => {});
    await expect(withTimeout(never, 10)).rejects.toThrow("Reading this file took too long.");
    await expect(withTimeout(Promise.resolve("ok"), 1000)).resolves.toBe("ok");
  });

  it("can try again after a failure", async () => {
    const { db, uploadsDir, upload } = await setup();
    const doc = await upload("notes.txt", Buffer.from(SAMPLE_LINES.join("\n")));
    const file = path.join(uploadsDir, doc.storagePath);
    const saved = fs.readFileSync(file);
    fs.rmSync(file);
    expect(await runExtraction(db, doc.id, uploadsDir)).toBe("failed");

    fs.writeFileSync(file, saved);
    markPending(db, doc.id);
    expect(getDocument(db, doc.id)).toMatchObject({ extractionStatus: "pending", extractionError: null });
    expect(await runExtraction(db, doc.id, uploadsDir)).toBe("done");
  });

  it("extracts every pending document (startup sweep)", async () => {
    const { db, uploadsDir, upload } = await setup();
    await upload("a.txt", Buffer.from(SAMPLE_LINES.join("\n")));
    await upload("b.docx", await makeDocx(SAMPLE_LINES));
    expect(await extractPending(db, uploadsDir)).toBe(2);
    expect(await extractPending(db, uploadsDir)).toBe(0);
  });

  it("deleting a document removes its extracted text too", async () => {
    const { db, uploadsDir, upload } = await setup();
    const doc = await upload("a.txt", Buffer.from(SAMPLE_LINES.join("\n")));
    await runExtraction(db, doc.id, uploadsDir);
    expect(db.select().from(documentTexts).all()).toHaveLength(1);

    await deleteDocument(db, doc.id, uploadsDir);
    expect(db.select().from(documentTexts).all()).toHaveLength(0);
  });
});
