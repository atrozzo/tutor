import type Anthropic from "@anthropic-ai/sdk";
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { quizQuestions, quizzes, topicProgress, type QuestionKind, type Quiz } from "@/db/schema";
import { describeAiError } from "@/lib/ai/client";
import { logUsage } from "@/lib/ai/usage";
import { getTutorContext } from "@/lib/chat";
import { requestQuiz } from "./generate";

/** End-of-topic quizzes (S15): created on request, generated in the background, stored with their keys. */

export class QuizError extends Error {}

export type QuizDeps = { client: () => Anthropic; model: string; now?: () => Date };

export function latestQuiz(db: Db, studentId: number, topicId: number): Quiz | undefined {
  return db
    .select()
    .from(quizzes)
    .where(and(eq(quizzes.studentId, studentId), eq(quizzes.topicId, topicId)))
    .orderBy(desc(quizzes.attempt), desc(quizzes.id))
    .get();
}

function requireQuizUnlocked(db: Db, studentId: number, topicId: number): void {
  if (!getTutorContext(db, studentId, topicId)) throw new QuizError("Topic not found.");
  const progress = db
    .select({ status: topicProgress.status })
    .from(topicProgress)
    .where(and(eq(topicProgress.studentId, studentId), eq(topicProgress.topicId, topicId)))
    .get();
  if (progress?.status !== "quiz_pending" && progress?.status !== "passed") {
    throw new QuizError("Finish the lesson with the tutor first: the quiz opens when every objective is covered.");
  }
}

/**
 * Open the quiz for a topic. Reuses the current attempt while it is being written
 * or waiting to be answered; a failed one is tried again. Returns the quiz and
 * whether generation needs to run.
 */
export function startQuiz(db: Db, studentId: number, topicId: number, now: Date = new Date()): { quiz: Quiz; generate: boolean } {
  requireQuizUnlocked(db, studentId, topicId);
  const current = latestQuiz(db, studentId, topicId);
  if (current?.status === "ready" || current?.status === "generating") return { quiz: current, generate: false };
  if (current?.status === "failed") {
    const quiz = db
      .update(quizzes)
      .set({ status: "generating", error: null, createdAt: now })
      .where(and(eq(quizzes.id, current.id), eq(quizzes.status, "failed")))
      .returning()
      .get();
    return quiz ? { quiz, generate: true } : { quiz: latestQuiz(db, studentId, topicId)!, generate: false };
  }
  return { quiz: createAttempt(db, studentId, topicId, now), generate: true };
}

/** A new attempt with new questions (the retake, wired to the results page in S18). */
export function startRetake(db: Db, studentId: number, topicId: number, now: Date = new Date()): Quiz {
  requireQuizUnlocked(db, studentId, topicId);
  if (latestQuiz(db, studentId, topicId)?.status === "generating") throw new QuizError("A quiz is already being written.");
  return createAttempt(db, studentId, topicId, now);
}

function createAttempt(db: Db, studentId: number, topicId: number, now: Date): Quiz {
  const attempt = (latestQuiz(db, studentId, topicId)?.attempt ?? 0) + 1;
  return db.insert(quizzes).values({ studentId, topicId, attempt, status: "generating", createdAt: now }).returning().get();
}

/** Question texts of the student's earlier attempts at this topic, so a retake asks new ones. */
export function previousPrompts(db: Db, studentId: number, topicId: number, beforeQuizId: number): string[] {
  return db
    .select({ prompt: quizQuestions.prompt })
    .from(quizQuestions)
    .innerJoin(quizzes, eq(quizzes.id, quizQuestions.quizId))
    .where(and(eq(quizzes.studentId, studentId), eq(quizzes.topicId, topicId), ne(quizzes.id, beforeQuizId)))
    .orderBy(asc(quizzes.id), asc(quizQuestions.position))
    .all()
    .map((r) => r.prompt);
}

/**
 * Write the questions for a quiz in "generating" state and store them with their
 * keys and rubrics. Never throws: a failure is recorded on the quiz.
 */
export async function runQuizGeneration(db: Db, quizId: number, deps: QuizDeps): Promise<"ready" | "failed"> {
  const now = deps.now ?? (() => new Date());
  const quiz = db.select().from(quizzes).where(eq(quizzes.id, quizId)).get();
  if (!quiz || quiz.status !== "generating") return "failed";
  try {
    const context = getTutorContext(db, quiz.studentId, quiz.topicId);
    if (!context) throw new QuizError("This topic isn't available any more.");
    const questions = await requestQuiz(deps.client(), {
      model: deps.model,
      context,
      previousPrompts: previousPrompts(db, quiz.studentId, quiz.topicId, quiz.id),
      onUsage: (usage, model) => logUsage(db, { feature: "quiz", model, usage, studentId: quiz.studentId }),
    });
    db.transaction((tx) => {
      tx.delete(quizQuestions).where(eq(quizQuestions.quizId, quizId)).run();
      questions.forEach((q, i) => tx.insert(quizQuestions).values({ quizId, position: i + 1, ...q }).run());
      tx.update(quizzes).set({ status: "ready", error: null, readyAt: now() }).where(eq(quizzes.id, quizId)).run();
    });
    return "ready";
  } catch (err) {
    const message = err instanceof QuizError ? err.message : describeAiError(err);
    db.update(quizzes).set({ status: "failed", error: message }).where(eq(quizzes.id, quizId)).run();
    return "failed";
  }
}

/** On startup, a quiz left "generating" by a restart can't finish: mark it failed so it can be tried again. */
export function resetInterruptedQuizzes(db: Db): void {
  db.update(quizzes)
    .set({ status: "failed", error: "The app restarted before the quiz was ready. Try again." })
    .where(inArray(quizzes.status, ["generating"]))
    .run();
}

// ---------------------------------------------------------------- what the student sees

export type StudentQuestion = {
  id: number;
  position: number;
  kind: QuestionKind;
  prompt: string;
  options: string[] | null;
  maxMarks: number;
};

export type StudentQuiz = {
  id: number;
  attempt: number;
  status: Quiz["status"];
  error: string | null;
  questions: StudentQuestion[];
};

/**
 * The student's view of their latest quiz on a topic. Only the question text,
 * options and marks: answer keys, model answers and rubrics are never selected,
 * so they can't reach the page before submission.
 */
export function studentQuiz(db: Db, studentId: number, topicId: number): StudentQuiz | undefined {
  const quiz = latestQuiz(db, studentId, topicId);
  if (!quiz) return undefined;
  const questions = db
    .select({
      id: quizQuestions.id,
      position: quizQuestions.position,
      kind: quizQuestions.kind,
      prompt: quizQuestions.prompt,
      options: quizQuestions.options,
      maxMarks: quizQuestions.maxMarks,
    })
    .from(quizQuestions)
    .where(eq(quizQuestions.quizId, quiz.id))
    .orderBy(asc(quizQuestions.position))
    .all();
  return { id: quiz.id, attempt: quiz.attempt, status: quiz.status, error: quiz.error, questions };
}
