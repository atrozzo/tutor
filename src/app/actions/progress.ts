"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/dal";
import { ProgressError, startTopic } from "@/lib/progress";

/** The student starts (or comes back to) a topic. Always scoped to the signed-in student. */
export async function startTopicAction(form: FormData): Promise<void> {
  const user = await requireUser("student");
  const topicId = z.coerce.number().int().positive().parse(form.get("topicId"));
  try {
    startTopic(db(), user.id, topicId);
  } catch (err) {
    if (!(err instanceof ProgressError)) throw err;
  }
  refresh();
}
