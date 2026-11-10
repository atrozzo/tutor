"use server";

import { refresh } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/dal";
import { deleteDocument } from "@/lib/documents";
import { dataPaths } from "@/lib/env";
import { markPending, runExtraction } from "@/lib/extraction";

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
  after(() => runExtraction(db(), id, dataPaths().uploadsDir));
  refresh();
}
