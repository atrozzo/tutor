import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { db } from "@/db";
import { MAX_UPLOAD_BYTES } from "@/db/schema";
import { readSessionUser } from "@/lib/auth/dal";
import { after } from "next/server";
import { saveUpload, UploadError } from "@/lib/documents";
import { dataPaths } from "@/lib/env";
import { extractAndTranscribe } from "@/lib/ocr";
import { formatBytes } from "@/lib/format";
import { getSubject } from "@/lib/subjects";

/**
 * PUT /api/subjects/:id/documents — upload ONE file as the raw request body.
 * Headers: `X-File-Name` (URI-encoded original name), `Content-Length`.
 *
 * Why a route handler and a raw body (not a server action or multipart form):
 * - server actions are capped at 1 MB;
 * - the file streams straight to disk, so a 50 MB upload is never held in memory;
 * - this path is outside the proxy matcher, whose body buffering would
 *   silently truncate requests over 10 MB.
 */
export async function PUT(request: Request, ctx: RouteContext<"/api/subjects/[id]/documents">) {
  const user = await readSessionUser();
  if (!user) return error("Please sign in again.", 401);
  if (user.role !== "parent") return error("Only the parent can upload material.", 403);

  const subjectId = Number((await ctx.params).id);
  const subject = Number.isInteger(subjectId) ? getSubject(db(), subjectId) : undefined;
  if (!subject) return error("Subject not found.", 404);

  const declared = Number(request.headers.get("content-length") ?? NaN);
  if (declared > MAX_UPLOAD_BYTES) {
    return error(`This file is larger than ${formatBytes(MAX_UPLOAD_BYTES)}.`, 413);
  }

  let fileName: string;
  try {
    fileName = decodeURIComponent(request.headers.get("x-file-name") ?? "");
  } catch {
    return error("Invalid file name.", 400);
  }
  if (!fileName || !request.body) return error("No file received.", 400);

  try {
    const uploadsDir = dataPaths().uploadsDir;
    const document = await saveUpload(db(), {
      subjectId,
      fileName,
      body: Readable.fromWeb(request.body as NodeReadableStream<Uint8Array>),
      uploadsDir,
    });
    // Read the text after responding, so big PDFs don't hold up the upload (S05).
    // Read the text; scans and photos are then transcribed by the AI (S29).
    after(() => extractAndTranscribe(db(), document.id, uploadsDir));
    return Response.json({ document }, { status: 201 });
  } catch (err) {
    if (err instanceof UploadError) return error(err.message, err.status);
    throw err;
  }
}

function error(message: string, status: number) {
  return Response.json({ error: message }, { status });
}
