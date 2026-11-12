import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import Anthropic from "@anthropic-ai/sdk";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createMockAnthropic } from "../../e2e/mock-anthropic.mjs";
import { aiUsage, documents } from "@/db/schema";
import { makePdf } from "@/test/fixtures";
import { testDb } from "@/test/db";
import { createInitialAccounts } from "./auth/accounts";
import { checkContent, getDocument, imageFormat, saveUpload } from "./documents";
import { getDocumentText, runExtraction } from "./extraction";
import { approveTranscription, MAX_OCR_PAGES, OcrError, prepareImage, queueOcr, resetInterruptedOcr, runOcr } from "./ocr";
import { createSubject } from "./subjects";
import { readableMaterial } from "./topics/service";

const mock = createMockAnthropic();
let client: Anthropic;
beforeAll(async () => {
  client = new Anthropic({ apiKey: "test-key", baseURL: await mock.listen(), maxRetries: 0 });
});
afterAll(() => mock.close());
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

/** Smallest JPEG-looking file: the API only sees what the mock does with it. */
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(50)]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(20)]);
const HEIC = Buffer.concat([Buffer.alloc(4), Buffer.from("ftypheic"), Buffer.alloc(40)]);

async function setup() {
  const db = testDb();
  const [, luca] = await createInitialAccounts(db, {
    parent: { displayName: "Angelo", password: "parent-pass-1", confirmPassword: "parent-pass-1" },
    students: [{ displayName: "Luca", schoolYear: "3rd Year", secretKind: "pin", secret: "1234" }],
  });
  const subject = createSubject(db, luca.id, { name: "Maths", cycle: "Junior Cycle", level: "Higher", notes: null });
  const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), "tutor-ocr-"));
  dirs.push(uploadsDir);
  const deps = { client: () => client, model: "claude-sonnet-5-5" };
  const upload = async (fileName: string, data: Buffer) => {
    const doc = await saveUpload(db, { subjectId: subject.id, fileName, body: Readable.from([data]), uploadsDir });
    await runExtraction(db, doc.id, uploadsDir);
    return getDocument(db, doc.id)!;
  };
  return { db, subject, uploadsDir, deps, upload };
}

describe("photos (S29)", () => {
  it("JPG, PNG, WebP and HEIC are recognised by their content", () => {
    expect([JPEG, PNG, WEBP, HEIC].map((b) => imageFormat(b))).toEqual(["jpeg", "png", "webp", "heic"]);
    expect(imageFormat(Buffer.from("%PDF-1.7"))).toBeNull();
    expect(checkContent("image", JPEG, true)).toBeNull();
    expect(checkContent("image", Buffer.from("not an image at all"), true)).toMatch(/isn't a JPG, PNG, WebP or HEIC/);
  });

  it("a photo needs OCR, is transcribed (maths in LaTeX) and waits for the parent's check", async () => {
    const { db, uploadsDir, deps, upload } = await setup();
    const doc = await upload("page.jpg", JPEG);
    expect(doc).toMatchObject({ kind: "image", extractionStatus: "needs_ocr", pageCount: 1 });
    expect(await runOcr(db, doc.id, uploadsDir, deps)).toBe("needs_review");
    expect(getDocument(db, doc.id)).toMatchObject({ extractionStatus: "needs_review", transcribedAt: expect.any(Date) });
    expect(getDocumentText(db, doc.id)).toContain("Solve $x^2 + 3 = 7$");
    // Not used by the tutor until checked.
    expect(readableMaterial(db, doc.subjectId)).toEqual([]);

    expect(approveTranscription(db, doc.id, "Solve $x^2 + 3 = 7$ for $x$. (checked)")).toBe(true);
    expect(getDocument(db, doc.id)?.extractionStatus).toBe("done");
    expect(readableMaterial(db, doc.subjectId).map((m) => m.text)).toEqual(["Solve $x^2 + 3 = 7$ for $x$. (checked)"]);
    expect(db.select().from(aiUsage).where(eq(aiUsage.feature, "ocr")).all()).toHaveLength(1);
    const req = mock.requests.at(-1)!.body;
    expect(req.messages[0].content[0]).toMatchObject({ type: "image", source: { type: "base64", media_type: "image/jpeg" } });
    expect(req.system).toContain("LaTeX");
  });

  it("a HEIC photo that can't be converted, or a photo over 5 MB once encoded, gets a clear message", async () => {
    await expect(prepareImage(HEIC)).rejects.toThrow(/couldn't be converted/);
    // 4 MB is over the API's 5 MB image limit once base64-encoded.
    const big = Buffer.concat([JPEG, Buffer.alloc(4 * 1024 * 1024)]);
    await expect(prepareImage(big)).rejects.toThrow(/too large for the AI/);
    await expect(prepareImage(PNG)).resolves.toMatchObject({ mediaType: "image/png" });
  });
});

describe("scanned PDFs (S29)", () => {
  it("are sent as a cached PDF document, 10 pages per request, with page markers", async () => {
    const { db, uploadsDir, deps, upload } = await setup();
    const doc = await upload("scan.pdf", makePdf(Array.from({ length: 12 }, () => "")));
    expect(doc).toMatchObject({ extractionStatus: "needs_ocr", pageCount: 12 });
    const before = mock.requests.length;
    let clients = 0;
    const counted = { ...deps, client: () => (clients++, deps.client()) };
    expect(await runOcr(db, doc.id, uploadsDir, counted)).toBe("needs_review");
    // The client (and with it the monthly cap) is checked before every request.
    expect(clients).toBe(2);
    const reqs = mock.requests.slice(before).map((r: { body: { messages: { content: { type: string; text?: string; cache_control?: unknown }[] }[] } }) => r.body);
    expect(reqs).toHaveLength(2);
    expect(reqs[0].messages[0].content[0]).toMatchObject({ type: "document", cache_control: { type: "ephemeral" } });
    expect(reqs.map((r) => r.messages[0].content[1].text)).toEqual([
      expect.stringContaining("pages 1 to 10"),
      expect.stringContaining("pages 11 to 12"),
    ]);
    const text = getDocumentText(db, doc.id)!;
    expect(text.match(/--- Page \d+ ---/g)).toHaveLength(12);
    expect(text).toContain("$A = \\pi r^2$");
  });

  it(`over ${MAX_OCR_PAGES} pages, or failing, goes back to needs OCR with the reason`, async () => {
    const { db, uploadsDir, deps, upload } = await setup();
    const doc = await upload("long.pdf", makePdf(Array.from({ length: MAX_OCR_PAGES + 1 }, () => "")));
    expect(await runOcr(db, doc.id, uploadsDir, deps)).toBe("failed");
    expect(getDocument(db, doc.id)).toMatchObject({ extractionStatus: "needs_ocr", extractionError: expect.stringMatching(/over 60 pages/) });

    const photo = await upload("p.png", PNG);
    const offline = { client: () => new Anthropic({ apiKey: "k", baseURL: "http://127.0.0.1:9", maxRetries: 0 }), model: "m" };
    expect(await runOcr(db, photo.id, uploadsDir, offline)).toBe("failed");
    expect(getDocument(db, photo.id)?.extractionStatus).toBe("needs_ocr");
    expect(new OcrError("x").name).toBe("OcrError");
  });

  it("Transcribe again, approval only after review, and recovery after a restart", async () => {
    const { db, uploadsDir, deps, upload } = await setup();
    const typed = await upload("notes.txt", Buffer.from("Plain typed notes. ".repeat(20)));
    expect(queueOcr(db, typed.id)).toBe(false); // already has text
    expect(approveTranscription(db, typed.id, "edited")).toBe(false); // not a transcription

    const photo = await upload("p.webp", WEBP);
    expect(queueOcr(db, photo.id)).toBe(true);
    expect(getDocument(db, photo.id)?.extractionStatus).toBe("transcribing");
    resetInterruptedOcr(db);
    expect(getDocument(db, photo.id)).toMatchObject({ extractionStatus: "needs_ocr", extractionError: expect.stringMatching(/restarted/) });
    await runOcr(db, photo.id, uploadsDir, deps);
    expect(approveTranscription(db, photo.id, "   ")).toBe(false); // empty
    expect(approveTranscription(db, photo.id, "Checked text")).toBe(true);
    // Still editable afterwards.
    expect(approveTranscription(db, photo.id, "Checked text, fixed again")).toBe(true);
    expect(db.select().from(documents).where(eq(documents.id, photo.id)).get()?.charCount).toBeGreaterThan(10);
  });
});
