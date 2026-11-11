"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { getAnthropic } from "@/lib/ai/client";
import { requireUser } from "@/lib/auth/dal";
import { loadEnv } from "@/lib/env";
import { MAX_ANSWER_CHARS } from "@/db/schema";
import { QuizError, runQuizGeneration, saveAnswer, startQuiz, submitQuiz } from "@/lib/quiz/service";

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

const Id = z.number().int().positive();
const Answer = z.union([
  z.object({ selectedOption: z.number().int().min(0) }),
  z.object({ text: z.string().max(MAX_ANSWER_CHARS) }),
]);

export type SaveResult = { ok: true } | { ok: false; error: string };

/** Save one answer as the student goes (S16). Called from the quiz screen; scoped to the signed-in student. */
export async function saveAnswerAction(quizId: number, questionId: number, answer: unknown): Promise<SaveResult> {
  const user = await requireUser("student");
  const parsed = z.tuple([Id, Id, Answer]).safeParse([quizId, questionId, answer]);
  if (!parsed.success) return { ok: false, error: `Answers can be up to ${MAX_ANSWER_CHARS} characters.` };
  try {
    saveAnswer(db(), user.id, ...parsed.data);
    return { ok: true };
  } catch (err) {
    if (err instanceof QuizError) return { ok: false, error: err.message };
    throw err;
  }
}

/** Hand the quiz in (S16). Answers are locked; scoring comes in S17. */
export async function submitQuizAction(quizId: number): Promise<SaveResult> {
  const user = await requireUser("student");
  const id = Id.safeParse(quizId);
  if (!id.success) return { ok: false, error: "Quiz not found." };
  try {
    submitQuiz(db(), user.id, id.data);
  } catch (err) {
    if (err instanceof QuizError) return { ok: false, error: err.message };
    throw err;
  }
  refresh();
  return { ok: true };
}
