import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { MAX_UPLOAD_BYTES } from "@/db/schema";
import { testDb } from "@/test/db";
import { createInitialAccounts } from "./auth/accounts";
import {
  checkContent,
  cleanDisplayName,
  deleteDocument,
  documentCounts,
  kindFromName,
  listDocuments,
  resolveInUploads,
  saveUpload,
  UploadError,
} from "./documents";
import { createSubject } from "./subjects";

const PDF = Buffer.from("%PDF-1.7\n1 0 obj\n<< >>\nendobj\n%%EOF\n");
const DOCX = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(100, 1)]);

const dirs: string[] = [];
function tmpUploads() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tutor-uploads-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

async function subjectFixture() {
  const db = testDb();
  const [, luca] = await createInitialAccounts(db, {
    parent: { displayName: "Angelo", password: "parent-pass-1", confirmPassword: "parent-pass-1" },
    students: [
      { displayName: "Luca", schoolYear: "3rd Year", secretKind: "pin", secret: "1234" },
      { displayName: "Sofia", schoolYear: "5th Year", secretKind: "pin", secret: "5678" },
    ],
  });
  const subject = createSubject(db, luca.id, { name: "Maths", cycle: "Junior Cycle", level: "Higher", notes: null });
  return { db, subject, uploadsDir: tmpUploads() };
}

/** Feed bytes in several chunks, like a network upload. */
function streamOf(data: Buffer, chunk = 4096) {
  return Readable.from(
    (function* () {
      for (let i = 0; i < data.length; i += chunk) yield data.subarray(i, i + chunk);
    })(),
  );
}

function filesUnder(dir: string): string[] {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
}

describe("file names and types", () => {
  it("maps extensions to kinds (any case) and rejects others", () => {
    expect(kindFromName("Syllabus.PDF")).toBe("pdf");
    expect(kindFromName("notes.docx")).toBe("docx");
    expect(kindFromName("a.txt")).toBe("txt");
    expect(kindFromName("b.md")).toBe("md");
    expect(kindFromName("old.doc")).toBeNull();
    expect(kindFromName("setup.exe")).toBeNull();
    expect(kindFromName("noextension")).toBeNull();
  });

  it("keeps only the file name for display, without folders or control characters", () => {
    expect(cleanDisplayName("C:\\Users\\me\\Desktop\\Maths.pdf")).toBe("Maths.pdf");
    expect(cleanDisplayName("../../etc/passwd.txt")).toBe("passwd.txt");
    expect(cleanDisplayName("bad\u0000name\n.md")).toBe("badname.md");
    const long = cleanDisplayName("x".repeat(300) + ".pdf");
    expect(long).toHaveLength(200);
    expect(long.endsWith(".pdf")).toBe(true);
  });

  it("checks the content matches the extension", () => {
    expect(checkContent("pdf", PDF, true)).toBeNull();
    expect(checkContent("pdf", Buffer.from("MZ\x90\x00 not a pdf"), true)).toMatch(/valid PDF/);
    expect(checkContent("docx", DOCX, true)).toBeNull();
    expect(checkContent("docx", PDF, true)).toMatch(/valid Word/);
    expect(checkContent("txt", Buffer.from("Chapter 1 – Fractions ½ é"), true)).toBeNull();
    expect(checkContent("md", Buffer.from([0x23, 0x00, 0x41]), true)).toMatch(/text file/);
    expect(checkContent("txt", Buffer.from([0x41, 0xff, 0xfe, 0x41]), true)).toMatch(/UTF-8/);
  });

  it("accepts a multi-byte character cut at the end of the sample", () => {
    const euro = Buffer.from("€"); // 3 bytes
    expect(checkContent("txt", Buffer.concat([Buffer.from("cost "), euro.subarray(0, 2)]), false)).toBeNull();
  });
});

describe("saveUpload", () => {
  it("stores the file under a random name and records name, size, kind and hash", async () => {
    const { db, subject, uploadsDir } = await subjectFixture();
    const doc = await saveUpload(db, { subjectId: subject.id, fileName: "Syllabus 2026.pdf", body: streamOf(PDF), uploadsDir });

    expect(doc).toMatchObject({ subjectId: subject.id, originalName: "Syllabus 2026.pdf", kind: "pdf", sizeBytes: PDF.length });
    expect(doc.storagePath).toMatch(new RegExp(`^${subject.id}/[0-9a-f-]{36}\\.pdf$`));
    expect(fs.readFileSync(path.join(uploadsDir, doc.storagePath))).toEqual(PDF);
    expect(doc.sha256).toHaveLength(64);
  });

  it("allows several files per subject, newest first", async () => {
    const { db, subject, uploadsDir } = await subjectFixture();
    await saveUpload(db, { subjectId: subject.id, fileName: "a.pdf", body: streamOf(PDF), uploadsDir, now: new Date(1000) });
    await saveUpload(db, { subjectId: subject.id, fileName: "b.txt", body: streamOf(Buffer.from("hello")), uploadsDir, now: new Date(2000) });
    await saveUpload(db, { subjectId: subject.id, fileName: "c.docx", body: streamOf(DOCX), uploadsDir, now: new Date(3000) });
    expect(listDocuments(db, subject.id).map((d) => d.originalName)).toEqual(["c.docx", "b.txt", "a.pdf"]);
    expect(documentCounts(db).get(subject.id)).toBe(3);
  });

  async function expectRejected(promise: Promise<unknown>, status: number, message: RegExp) {
    const err = await promise.then(
      () => null,
      (e) => e,
    );
    expect(err).toBeInstanceOf(UploadError);
    expect(err.status).toBe(status);
    expect(err.message).toMatch(message);
  }

  it("rejects unsupported types, fake PDFs and empty files, leaving nothing behind", async () => {
    const { db, subject, uploadsDir } = await subjectFixture();
    const up = (fileName: string, data: Buffer) => saveUpload(db, { subjectId: subject.id, fileName, body: streamOf(data), uploadsDir });

    await expectRejected(up("game.exe", Buffer.from("MZ")), 415, /Only PDF/);
    await expectRejected(up("photo.pdf", Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])), 415, /valid PDF/);
    await expectRejected(up("empty.txt", Buffer.alloc(0)), 400, /empty/);

    expect(listDocuments(db, subject.id)).toHaveLength(0);
    expect(filesUnder(uploadsDir)).toEqual([]);
  });

  it("stops a file one byte over the limit and keeps no partial file", async () => {
    const { db, subject, uploadsDir } = await subjectFixture();
    const big = Buffer.alloc(MAX_UPLOAD_BYTES + 1, 0x41); // 50 MB of "A" plus one byte
    await expectRejected(
      saveUpload(db, { subjectId: subject.id, fileName: "huge.txt", body: streamOf(big, 1024 * 1024), uploadsDir }),
      413,
      /larger than 50 MB/,
    );
    expect(filesUnder(uploadsDir)).toEqual([]);
  });

  it("accepts a file of exactly the limit", async () => {
    const { db, subject, uploadsDir } = await subjectFixture();
    const max = Buffer.alloc(MAX_UPLOAD_BYTES, 0x41);
    const doc = await saveUpload(db, { subjectId: subject.id, fileName: "max.txt", body: streamOf(max, 1024 * 1024), uploadsDir });
    expect(doc.sizeBytes).toBe(MAX_UPLOAD_BYTES);
  });

  it("rejects the same content uploaded twice to a subject", async () => {
    const { db, subject, uploadsDir } = await subjectFixture();
    await saveUpload(db, { subjectId: subject.id, fileName: "first.pdf", body: streamOf(PDF), uploadsDir });
    await expectRejected(
      saveUpload(db, { subjectId: subject.id, fileName: "copy.pdf", body: streamOf(PDF), uploadsDir }),
      409,
      /already uploaded as "first.pdf"/,
    );
    expect(filesUnder(uploadsDir)).toHaveLength(1);
  });
});

describe("deleteDocument", () => {
  it("removes the record and the file", async () => {
    const { db, subject, uploadsDir } = await subjectFixture();
    const doc = await saveUpload(db, { subjectId: subject.id, fileName: "a.pdf", body: streamOf(PDF), uploadsDir });

    expect(await deleteDocument(db, doc.id, uploadsDir)).toBe(true);
    expect(listDocuments(db, subject.id)).toHaveLength(0);
    expect(filesUnder(uploadsDir)).toEqual([]);
    expect(await deleteDocument(db, doc.id, uploadsDir)).toBe(false);
  });
});

describe("resolveInUploads", () => {
  it("refuses paths that escape the uploads folder", () => {
    expect(resolveInUploads("/data/uploads", "3/x.pdf")).toBe(path.resolve("/data/uploads/3/x.pdf"));
    expect(() => resolveInUploads("/data/uploads", "../db/tutor.sqlite")).toThrow();
    expect(() => resolveInUploads("/data/uploads", "/etc/passwd")).toThrow();
  });
});
