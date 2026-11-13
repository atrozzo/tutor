"use server";

import { chatAi } from "@/lib/ai/chatAi";
import { refresh, revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { getAnthropic } from "@/lib/ai/client";
import { requireUser } from "@/lib/auth/dal";
import { dataPaths, loadEnv } from "@/lib/env";
import { MAX_ANSWER_CHARS } from "@/db/schema";
import { getTutorContext } from "@/lib/chat";
import { openSession, rollOver, sessionMessages } from "@/lib/chatSessions";
import { removeAnswerPhoto } from "@/lib/quiz/photo";
import {
  gradeQuiz,
  QuizError,
  retryGrading,
  reviewableQuiz,
  runQuizGeneration,
  saveAnswer,
  startQuiz,
  startRetake,
  submitQuiz,
} from "@/lib/quiz/service";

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
  // The quiz page may already be in this tab's router cache (an earlier attempt).
  revalidatePath(`/learn/topics/${topicId}/quiz`);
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
    const removedPhoto = saveAnswer(db(), user.id, ...parsed.data);
    if (removedPhoto) await removeAnswerPhoto(dataPaths().uploadsDir, removedPhoto);
    return { ok: true };
  } catch (err) {
    if (err instanceof QuizError) return { ok: false, error: err.message };
    throw err;
  }
}

/** Hand the quiz in (S16): answers are locked, multiple choice is scored, and open answers are marked in the background (S17). */
export async function submitQuizAction(quizId: number): Promise<SaveResult> {
  const user = await requireUser("student");
  const id = Id.safeParse(quizId);
  if (!id.success) return { ok: false, error: "Quiz not found." };
  try {
    submitQuiz(db(), user.id, id.data);
    scheduleGrading(id.data);
  } catch (err) {
    if (err instanceof QuizError) return { ok: false, error: err.message };
    throw err;
  }
  refresh();
  return { ok: true };
}

function scheduleGrading(quizId: number) {
  const env = loadEnv();
  after(() => gradeQuiz(db(), quizId, { client: getAnthropic, model: env.TUTOR_MODEL, passMark: env.PASS_MARK }));
}

/** "Try again" when marking failed (S17). */
export async function retryGradingAction(form: FormData): Promise<void> {
  const user = await requireUser("student");
  const quizId = z.coerce.number().int().positive().parse(form.get("quizId"));
  if (retryGrading(db(), user.id, quizId)) scheduleGrading(quizId);
  refresh();
}

/**
 * "Review my mistakes" (S18): open a fresh tutor session that starts from the
 * quiz's missed questions. The topic page starts it with the chat's { review } request.
 */
export async function reviewMistakesAction(form: FormData): Promise<void> {
  const user = await requireUser("student");
  const topicId = z.coerce.number().int().positive().parse(form.get("topicId"));
  const quizId = z.coerce.number().int().positive().parse(form.get("quizId"));
  const context = getTutorContext(db(), user.id, topicId);
  if (!context || !reviewableQuiz(db(), user.id, topicId, quizId)) redirect(`/learn/topics/${topicId}/quiz`);
  // The review gets its own session; the lesson so far is kept with notes.
  if (sessionMessages(db(), openSession(db(), user.id, topicId).id).length > 0) {
    await rollOver(
      db(),
      { complete: chatAi(db()).complete },
      { studentId: user.id, topicId, topicTitle: context.topicTitle, objectives: context.objectives },
    );
  }
  // The topic page was seen before the review started a new session.
  revalidatePath(`/learn/topics/${topicId}`);
  redirect(`/learn/topics/${topicId}?review=${quizId}`);
}

/** Retake the quiz with new questions (S18): after the review, or any time once passed. */
export async function retakeQuizAction(form: FormData): Promise<void> {
  const user = await requireUser("student");
  const topicId = z.coerce.number().int().positive().parse(form.get("topicId"));
  try {
    const quiz = startRetake(db(), user.id, topicId);
    const model = loadEnv().TUTOR_MODEL;
    after(() => runQuizGeneration(db(), quiz.id, { client: getAnthropic, model }));
  } catch (err) {
    if (!(err instanceof QuizError)) throw err;
  }
  // The student is on the quiz page already: without this, the router can keep showing the old results.
  revalidatePath(`/learn/topics/${topicId}/quiz`);
  redirect(`/learn/topics/${topicId}/quiz`);
}
