import fs from "node:fs";
import { reportError } from "@/lib/log";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { documents, documentTexts, type DocumentKind, type ExtractionStatus } from "@/db/schema";
import { resolveInUploads } from "./documents";

/** Below this much real text a document is treated as scanned (images of pages). */
export const MIN_CHARS = 100;
export const MIN_CHARS_PER_PAGE = 25;
const TIMEOUT_MS = 120_000;

export type Extracted = { text: string; pageCount: number | null };

/** Tidy extracted text: unix newlines, no NULs or trailing spaces, at most one blank line in a row. */
export function normalizeText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/\u0000/g, "")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const PAGE_MARKER = /^--- Page \d+ ---$/gm;

/** Count of characters that are actual content (no page markers, no whitespace). */
export function meaningfulChars(text: string): number {
  return text.replace(PAGE_MARKER, "").replace(/\s+/g, "").length;
}

/** done, or needs_ocr when there is too little text for the number of pages. */
export function classify(text: string, pageCount: number | null): Extract<ExtractionStatus, "done" | "needs_ocr"> {
  const needed = Math.max(MIN_CHARS, (pageCount ?? 0) * MIN_CHARS_PER_PAGE);
  return meaningfulChars(text) < needed ? "needs_ocr" : "done";
}

/** Turn a file's bytes into plain text. Throws with a parent-friendly message on failure. */
export async function extractFromBuffer(kind: DocumentKind, data: Buffer): Promise<Extracted> {
  switch (kind) {
    case "pdf": {
      const { extractText } = await import("unpdf");
      try {
        const { totalPages, text } = await extractText(new Uint8Array(data), { mergePages: false });
        const pages = text.map((t, i) => `--- Page ${i + 1} ---\n${normalizeText(t)}`);
        return { text: normalizeText(pages.join("\n\n")), pageCount: totalPages };
      } catch (err) {
        const name = (err as { name?: string }).name ?? "";
        if (name === "PasswordException") throw new Error("This PDF is password-protected.");
        throw new Error("This PDF couldn't be read. It may be damaged.");
      }
    }
    case "docx": {
      const mammoth = (await import("mammoth")).default;
      try {
        const result = await mammoth.extractRawText({ buffer: data });
        return { text: normalizeText(result.value), pageCount: null };
      } catch {
        throw new Error("This Word document couldn't be read. It may be damaged.");
      }
    }
    case "txt":
    case "md":
      return { text: normalizeText(data.toString("utf8").replace(/^﻿/, "")), pageCount: null };
    case "image":
      // A photo or scan has no text layer: it's transcribed by OCR (S29).
      return { text: "", pageCount: 1 };
  }
}

export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Reading this file took too long.")), ms);
    promise.then(
      (v) => (clearTimeout(timer), resolve(v)),
      (e) => (clearTimeout(timer), reject(e)),
    );
  });
}

// Documents being extracted in this process, so an upload and the startup sweep never double up.
const running = new Set<number>();

/**
 * Extract and store the text of one document, updating its status.
 * Never throws: any problem is recorded as status "failed" with a message.
 */
export async function runExtraction(
  db: Db,
  documentId: number,
  uploadsDir: string,
  opts: { timeoutMs?: number; now?: () => Date } = {},
): Promise<ExtractionStatus | null> {
  if (running.has(documentId)) return null;
  running.add(documentId);
  const now = opts.now ?? (() => new Date());
  try {
    const doc = db.select().from(documents).where(eq(documents.id, documentId)).get();
    if (!doc) return null;

    let status: ExtractionStatus;
    try {
      const data = await fs.promises.readFile(resolveInUploads(uploadsDir, doc.storagePath));
      const { text, pageCount } = await withTimeout(extractFromBuffer(doc.kind, data), opts.timeoutMs ?? TIMEOUT_MS);
      status = classify(text, pageCount);
      db.transaction((tx) => {
        // The document may have been deleted while we were reading it.
        const stillThere = tx.select({ id: documents.id }).from(documents).where(eq(documents.id, documentId)).get();
        if (!stillThere) return;
        tx.insert(documentTexts)
          .values({ documentId, text })
          .onConflictDoUpdate({ target: documentTexts.documentId, set: { text } })
          .run();
        tx.update(documents)
          .set({ extractionStatus: status, pageCount, charCount: meaningfulChars(text), extractionError: null, extractedAt: now() })
          .where(eq(documents.id, documentId))
          .run();
      });
    } catch (err) {
      // Usually a damaged or unusual file: a warning, not an app error.
      reportError(db, "extraction", err, { level: "warn" });
      status = "failed";
      const message = err instanceof Error && err.message ? err.message : "This file couldn't be read.";
      db.update(documents)
        .set({ extractionStatus: "failed", extractionError: message, extractedAt: now() })
        .where(eq(documents.id, documentId))
        .run();
      db.delete(documentTexts).where(eq(documentTexts.documentId, documentId)).run();
    }
    return status;
  } finally {
    running.delete(documentId);
  }
}

/** Extract every document still marked pending (e.g. after a restart), one at a time. */
export async function extractPending(db: Db, uploadsDir: string): Promise<number> {
  const pending = db
    .select({ id: documents.id })
    .from(documents)
    .where(eq(documents.extractionStatus, "pending"))
    .all();
  for (const { id } of pending) await runExtraction(db, id, uploadsDir);
  return pending.length;
}

/** Mark a document to be read again (used by "Try again"). */
export function markPending(db: Db, documentId: number): void {
  db.update(documents)
    .set({ extractionStatus: "pending", extractionError: null })
    .where(eq(documents.id, documentId))
    .run();
}

export function getDocumentText(db: Db, documentId: number): string | null {
  return db.select({ text: documentTexts.text }).from(documentTexts).where(eq(documentTexts.documentId, documentId)).get()?.text ?? null;
}
