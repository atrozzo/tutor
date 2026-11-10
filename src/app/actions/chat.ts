"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { getAnthropic } from "@/lib/ai/client";
import { requireUser } from "@/lib/auth/dal";
import { getTutorContext } from "@/lib/chat";
import { rollOver } from "@/lib/chatSessions";
import { loadEnv } from "@/lib/env";

/**
 * "Start a fresh session": summarise and close the open session; the tutor
 * welcomes the student back in the new one. Scoped to the signed-in student.
 */
export async function startFreshSessionAction(form: FormData): Promise<void> {
  const user = await requireUser("student");
  const topicId = z.coerce.number().int().positive().parse(form.get("topicId"));
  const context = getTutorContext(db(), user.id, topicId);
  if (!context) return;
  await rollOver(
    db(),
    { client: getAnthropic, model: loadEnv().GUARD_MODEL },
    { studentId: user.id, topicId, topicTitle: context.topicTitle, objectives: context.objectives },
  );
  refresh();
}
