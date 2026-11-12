import fs from "node:fs";
import { db } from "@/db";
import { BudgetExceededError } from "@/lib/ai/budget";
import { describeAiError, getAnthropic } from "@/lib/ai/client";
import { readSessionUser } from "@/lib/auth/dal";
import { dataPaths, loadEnv } from "@/lib/env";
import { reportError } from "@/lib/log";
import { answerPhoto, MAX_PHOTO_UPLOAD_BYTES, savePhotoAnswer } from "@/lib/quiz/photo";
import { QuizError } from "@/lib/quiz/service";

/**
 * PUT /api/quizzes/:id/answers/:questionId/photo — a photo of handwritten working
 * for a worked problem (S32), as the raw request body. The working is read by the
 * AI, saved as the answer, and returned for the student to check: { text }.
 *
 * GET — the photo, for the student who took it or the parent.
 *
 * A route handler (not a server action): actions are capped at 1 MB, and this path
 * is outside the proxy matcher, which would buffer the body.
 */
export async function PUT(request: Request, ctx: RouteContext<"/api/quizzes/[id]/answers/[questionId]/photo">) {
  const user = await readSessionUser();
  if (!user) return error("Please sign in again.", 401);
  if (user.role !== "student") return error("Only students answer quizzes.", 403);
  const { id, questionId } = await ctx.params;
  const quizId = Number(id);
  const qId = Number(questionId);
  if (!Number.isInteger(quizId) || !Number.isInteger(qId)) return error("Question not found.", 404);

  const data = await readBody(request);
  if (data === "too_large") return error("This photo is too large. Take it again at a lower resolution.", 413);
  if (!data || data.length === 0) return error("No photo received.", 400);

  try {
    const text = await savePhotoAnswer(db(), user.id, quizId, qId, data, {
      client: getAnthropic,
      model: loadEnv().TUTOR_MODEL,
      uploadsDir: dataPaths().uploadsDir,
    });
    return Response.json({ text });
  } catch (err) {
    if (err instanceof QuizError) return error(err.message, 400);
    if (err instanceof BudgetExceededError) return error(err.message, 503);
    reportError(db(), "answer_photo", err);
    return error(describeAiError(err), 502);
  }
}

export async function GET(_request: Request, ctx: RouteContext<"/api/quizzes/[id]/answers/[questionId]/photo">) {
  const user = await readSessionUser();
  if (!user) return error("Please sign in again.", 401);
  const qId = Number((await ctx.params).questionId);
  const photo = Number.isInteger(qId) ? answerPhoto(db(), user, qId, dataPaths().uploadsDir) : undefined;
  if (!photo) return error("Photo not found.", 404);
  try {
    const data = await fs.promises.readFile(photo.file);
    return new Response(new Uint8Array(data), {
      headers: { "content-type": photo.contentType, "cache-control": "private, no-store", "x-content-type-options": "nosniff" },
    });
  } catch {
    return error("Photo not found.", 404);
  }
}

/** The request body, or "too_large" past the limit (checked as it arrives, not just from Content-Length). */
async function readBody(request: Request): Promise<Buffer | "too_large" | null> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_PHOTO_UPLOAD_BYTES) return "too_large";
  if (!request.body) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_PHOTO_UPLOAD_BYTES) {
      await reader.cancel();
      return "too_large";
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

function error(message: string, status: number) {
  return Response.json({ error: message }, { status });
}
