import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable, Transform, type TransformCallback } from "node:stream";
import { pipeline } from "node:stream/promises";
import { and, count, desc, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { documents, MAX_UPLOAD_BYTES, UNSUPPORTED_UPLOAD_MESSAGE, type DocumentKind, type DocumentRow } from "@/db/schema";
import { formatBytes } from "./format";

/** An upload rejected for a reason the parent should see, with the HTTP status to use. */
export class UploadError extends Error {
  override name = "UploadError";
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const EXTENSIONS: Record<string, DocumentKind> = {
  ".pdf": "pdf",
  ".docx": "docx",
  ".txt": "txt",
  ".md": "md",
  ".jpg": "image",
  ".jpeg": "image",
  ".png": "image",
  ".webp": "image",
  ".heic": "image",
  ".heif": "image",
};

export type ImageFormat = "jpeg" | "png" | "webp" | "heic";

/** What kind of image the bytes really are (by their signature), or null. */
export function imageFormat(head: Buffer): ImageFormat | null {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg";
  if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (head.subarray(0, 4).toString("latin1") === "RIFF" && head.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  if (head.subarray(4, 8).toString("latin1") === "ftyp") {
    const brand = head.subarray(8, 12).toString("latin1");
    if (["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"].includes(brand)) return "heic";
  }
  return null;
}

export function kindFromName(name: string): DocumentKind | null {
  return EXTENSIONS[path.extname(name).toLowerCase()] ?? null;
}

/** Display name: just the file name (no folders), no control characters, at most 200 characters. */
export function cleanDisplayName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? "";
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (cleaned.length <= 200) return cleaned;
  const ext = path.extname(cleaned);
  return cleaned.slice(0, 200 - ext.length) + ext;
}

const HEAD_BYTES = 8 * 1024;

/**
 * Check the start of the file really is what its extension says, so a renamed
 * program or image can't be stored as "notes.pdf". Returns an error message or null.
 */
export function checkContent(kind: DocumentKind, head: Buffer, complete: boolean): string | null {
  switch (kind) {
    case "pdf":
      return head.subarray(0, 5).toString("latin1") === "%PDF-" ? null : "This file isn't a valid PDF.";
    case "docx":
      // .docx files are ZIP archives.
      return head.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))
        ? null
        : "This file isn't a valid Word (.docx) document.";
    case "image":
      return imageFormat(head) ? null : "This file isn't a JPG, PNG, WebP or HEIC photo.";
    case "txt":
    case "md": {
      if (head.includes(0)) return "This doesn't look like a text file.";
      try {
        // `stream: true` allows a multi-byte character to be cut at the end of the sample.
        new TextDecoder("utf-8", { fatal: true }).decode(head, { stream: !complete });
        return null;
      } catch {
        return "Text files must be saved as UTF-8.";
      }
    }
  }
}

/** Counts bytes, hashes, enforces the size limit and checks the content type as data streams through. */
class UploadInspector extends Transform {
  readonly hash = createHash("sha256");
  size = 0;
  private head: Buffer[] = [];
  private headSize = 0;
  private checked = false;

  constructor(
    private readonly kind: DocumentKind,
    private readonly maxBytes: number,
  ) {
    super();
  }

  _transform(chunk: Buffer, _enc: BufferEncoding, done: TransformCallback) {
    this.size += chunk.length;
    if (this.size > this.maxBytes) {
      return done(new UploadError(`This file is larger than ${formatBytes(this.maxBytes)}.`, 413));
    }
    this.hash.update(chunk);
    if (!this.checked) {
      this.head.push(chunk);
      this.headSize += chunk.length;
      if (this.headSize >= HEAD_BYTES) {
        const err = this.check(false);
        if (err) return done(err);
      }
    }
    done(null, chunk);
  }

  _flush(done: TransformCallback) {
    if (this.size === 0) return done(new UploadError("This file is empty.", 400));
    done(this.checked ? null : this.check(true));
  }

  private check(complete: boolean): UploadError | null {
    this.checked = true;
    const head = Buffer.concat(this.head).subarray(0, HEAD_BYTES);
    this.head = [];
    const message = checkContent(this.kind, head, complete && this.headSize <= HEAD_BYTES);
    return message ? new UploadError(message, 415) : null;
  }
}

export type SaveUploadInput = {
  subjectId: number;
  fileName: string;
  body: Readable;
  uploadsDir: string;
  maxBytes?: number;
  now?: Date;
};

/**
 * Stream one uploaded file to disk under a random name, then record it.
 * Nothing is kept if the file is too big, the wrong type, empty, or a duplicate.
 */
export async function saveUpload(db: Db, input: SaveUploadInput): Promise<DocumentRow> {
  const originalName = cleanDisplayName(input.fileName);
  const kind = kindFromName(originalName);
  if (!originalName || !kind) throw new UploadError(UNSUPPORTED_UPLOAD_MESSAGE, 415);

  const storagePath = path.posix.join(String(input.subjectId), `${randomUUID()}.${kind}`);
  const finalPath = resolveInUploads(input.uploadsDir, storagePath);
  const tmpPath = `${finalPath}.part`;
  await fs.promises.mkdir(path.dirname(finalPath), { recursive: true });

  const inspector = new UploadInspector(kind, input.maxBytes ?? MAX_UPLOAD_BYTES);
  try {
    await pipeline(input.body, inspector, fs.createWriteStream(tmpPath, { flags: "wx" }));
    const sha256 = inspector.hash.digest("hex");

    const duplicate = db
      .select({ originalName: documents.originalName })
      .from(documents)
      .where(and(eq(documents.subjectId, input.subjectId), eq(documents.sha256, sha256)))
      .get();
    if (duplicate) throw new UploadError(`This file was already uploaded as "${duplicate.originalName}".`, 409);

    await fs.promises.rename(tmpPath, finalPath);
    return db
      .insert(documents)
      .values({
        subjectId: input.subjectId,
        originalName,
        storagePath,
        kind,
        sizeBytes: inspector.size,
        sha256,
        uploadedAt: input.now ?? new Date(),
      })
      .returning()
      .get();
  } catch (err) {
    await fs.promises.rm(tmpPath, { force: true });
    throw err;
  }
}

export function listDocuments(db: Db, subjectId: number): DocumentRow[] {
  return db
    .select()
    .from(documents)
    .where(eq(documents.subjectId, subjectId))
    .orderBy(desc(documents.uploadedAt), desc(documents.id))
    .all();
}

/** Number of uploaded files per subject id. */
export function documentCounts(db: Db): Map<number, number> {
  const rows = db
    .select({ subjectId: documents.subjectId, n: count() })
    .from(documents)
    .groupBy(documents.subjectId)
    .all();
  return new Map(rows.map((r) => [r.subjectId, r.n]));
}

export function getDocument(db: Db, id: number): DocumentRow | undefined {
  return db.select().from(documents).where(eq(documents.id, id)).get();
}

/** Remove the record (and with it any extracted text) and the file on disk. */
export async function deleteDocument(db: Db, id: number, uploadsDir: string): Promise<boolean> {
  const doc = getDocument(db, id);
  if (!doc) return false;
  db.delete(documents).where(eq(documents.id, id)).run();
  await fs.promises.rm(resolveInUploads(uploadsDir, doc.storagePath), { force: true });
  return true;
}

/** Absolute path inside the uploads folder; refuses anything that would escape it. */
export function resolveInUploads(uploadsDir: string, relative: string): string {
  const root = path.resolve(uploadsDir);
  const full = path.resolve(root, relative);
  if (!full.startsWith(root + path.sep)) throw new Error("Path outside the uploads folder");
  return full;
}
