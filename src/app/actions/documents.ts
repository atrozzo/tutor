"use server";

import { refresh } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/dal";
import { deleteDocument } from "@/lib/documents";
import { redirect } from "next/navigation";
import { getAnthropic } from "@/lib/ai/client";
import { dataPaths, loadEnv } from "@/lib/env";
import { markPending } from "@/lib/extraction";
import { approveTranscription, extractAndTranscribe, queueOcr, runOcr } from "@/lib/ocr";

const Id = z.coerce.number().int().positive();

/** Parent deletes an uploaded file (record, extracted text and the file on disk). */
export async function deleteDocumentAction(form: FormData): Promise<void> {
  await requireUser("parent");
  await deleteDocument(db(), Id.parse(form.get("id")), dataPaths().uploadsDir);
  refresh();
}

/** Parent asks to read a file's text again (e.g. after a failure). */
export async function retryExtractionAction(form: FormData): Promise<void> {
  await requireUser("parent");
  const id = Id.parse(form.get("id"));
  markPending(db(), id);
  after(() => extractAndTranscribe(db(), id, dataPaths().uploadsDir));
  refresh();
}

/** "Transcribe with AI" (again) for a scanned PDF or photo (S29). */
export async function transcribeAction(form: FormData): Promise<void> {
  await requireUser("parent");
  const id = Number(form.get("id"));
  if (!Number.isInteger(id) || id <= 0 || !queueOcr(db(), id)) return refresh();
  after(() => runOcr(db(), id, dataPaths().uploadsDir, { client: getAnthropic, model: loadEnv().TUTOR_MODEL }));
  refresh();
}

/** The parent checked (and maybe corrected) a transcription: the tutor can use it (S29). */
export async function approveTranscriptionAction(form: FormData): Promise<void> {
  await requireUser("parent");
  const id = Number(form.get("id"));
  const text = String(form.get("text") ?? "");
  const subjectId = Number(form.get("subjectId"));
  if (!Number.isInteger(id) || id <= 0) return;
  approveTranscription(db(), id, text);
  redirect(Number.isInteger(subjectId) && subjectId > 0 ? `/admin/subjects/${subjectId}` : "/admin");
}
