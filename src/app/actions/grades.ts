"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/dal";
import { loadEnv } from "@/lib/env";
import { overrideScore } from "@/lib/quiz/override";
import { QuizError } from "@/lib/quiz/service";

export type OverrideState = { error?: string; ok?: boolean };

/** The parent sets a question's mark with a note (S24); totals and progress are recalculated. */
export async function overrideScoreAction(_prev: OverrideState, form: FormData): Promise<OverrideState> {
  await requireUser("parent");
  const parsed = z
    .object({
      quizId: z.coerce.number().int().positive(),
      questionId: z.coerce.number().int().positive(),
      // An empty field must not count as 0.
      score: z
        .string()
        .trim()
        .min(1, "Enter a mark.")
        .transform(Number)
        .pipe(z.number().int("Use a whole number.").min(0, "The mark can't be below 0.")),
      note: z.string(),
    })
    .safeParse({ quizId: form.get("quizId"), questionId: form.get("questionId"), score: form.get("score") ?? "", note: form.get("note") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the mark." };
  try {
    overrideScore(db(), parsed.data, loadEnv().PASS_MARK);
  } catch (err) {
    if (err instanceof QuizError) return { error: err.message };
    if (err instanceof z.ZodError) return { error: err.issues[0]?.message ?? "Check the mark and note." };
    throw err;
  }
  refresh();
  return { ok: true };
}
