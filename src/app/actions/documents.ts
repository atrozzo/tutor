"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/dal";
import { deleteDocument } from "@/lib/documents";
import { dataPaths } from "@/lib/env";

/** Parent deletes an uploaded file (record, extracted text and the file on disk). */
export async function deleteDocumentAction(form: FormData): Promise<void> {
  await requireUser("parent");
  const id = z.coerce.number().int().positive().parse(form.get("id"));
  await deleteDocument(db(), id, dataPaths().uploadsDir);
  refresh();
}
