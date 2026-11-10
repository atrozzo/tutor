"use server";

import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { getAnthropic } from "@/lib/ai/client";
import { requireUser } from "@/lib/auth/dal";
import { loadEnv } from "@/lib/env";
import { QuizError, runQuizGeneration, startQuiz } from "@/lib/quiz/service";

/**
 * "Take the quiz" (S15): open the topic's quiz, writing it in the background if
 * needed, and go to the quiz page (which shows progress). Scoped to the signed-in student.
 */
export async function startQuizAction(form: FormData): Promise<void> {
  const user = await requireUser("student");
  const topicId = z.coerce.number().int().positive().parse(form.get("topicId"));
  try {
    const { quiz, generate } = startQuiz(db(), user.id, topicId);
    if (generate) {
      const model = loadEnv().TUTOR_MODEL;
      after(() => runQuizGeneration(db(), quiz.id, { client: getAnthropic, model }));
    }
  } catch (err) {
    if (!(err instanceof QuizError)) throw err;
    // The quiz page explains why it isn't open yet.
  }
  redirect(`/learn/topics/${topicId}/quiz`);
}
