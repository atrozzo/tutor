import { and, asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db/client";
import { gradeOverrides, quizAnswers, quizQuestions, quizzes, subjects, topicProgress, topics, users } from "@/db/schema";
import { listAttempts, questionsWithAnswers, QuizError, resultsOf, type Attempt, type QuizResults } from "./service";

/**
 * Parent review of a quiz attempt and grade overrides (S24). The parent can set
 * any question's mark with a note: the AI's mark is kept, the totals and the
 * topic's progress are recalculated, and every change is kept for the grading
 * evals (S26).
 */

export const OverrideInput = z.object({
  score: z.number().int().min(0),
  note: z.string().trim().min(3, "Add a short note saying why.").max(500),
});

/** Total, percent and pass of a quiz from its current marks. */
function retotal(db: Db, quizId: number, passMark: number) {
  const rows = questionsWithAnswers(db, quizId);
  const score = rows.reduce((sum, r) => sum + (r.answer?.score ?? 0), 0);
  const maxScore = rows.reduce((sum, r) => sum + r.question.maxMarks, 0);
  const percent = maxScore > 0 ? Math.round((score / maxScore) * 100) : 0;
  db.update(quizzes).set({ score, maxScore, percent, passed: percent >= passMark }).where(eq(quizzes.id, quizId)).run();
}

/**
 * Bring a topic's progress in line with its marked attempts: the best score is
 * the best attempt; the topic is passed if that reaches the pass mark. A parent's
 * correction can also take a pass away (the topic goes back to Quiz pending).
 */
export function recomputeProgress(db: Db, studentId: number, topicId: number, passMark: number, now: Date = new Date()): void {
  const graded = db
    .select({ percent: quizzes.percent })
    .from(quizzes)
    .where(and(eq(quizzes.studentId, studentId), eq(quizzes.topicId, topicId), eq(quizzes.status, "graded")))
    .all();
  const current = db
    .select()
    .from(topicProgress)
    .where(and(eq(topicProgress.studentId, studentId), eq(topicProgress.topicId, topicId)))
    .get();
  if (!current || graded.length === 0) return;
  const best = Math.max(...graded.map((g) => g.percent ?? 0));
  const passed = best >= passMark;
  db.update(topicProgress)
    .set({
      bestScore: best,
      status: passed ? "passed" : current.status === "passed" ? "quiz_pending" : current.status,
      passedAt: passed ? (current.passedAt ?? now) : null,
    })
    .where(and(eq(topicProgress.studentId, studentId), eq(topicProgress.topicId, topicId)))
    .run();
}

/** Set one question's mark on a marked quiz, with the parent's note. Returns the updated results. */
export function overrideScore(
  db: Db,
  input: { quizId: number; questionId: number; score: number; note: string },
  passMark: number,
  now: Date = new Date(),
): QuizResults {
  const { score, note } = OverrideInput.parse({ score: input.score, note: input.note });
  return db.transaction(() => {
    const quiz = db.select().from(quizzes).where(eq(quizzes.id, input.quizId)).get();
    if (!quiz || quiz.status !== "graded") throw new QuizError("Only marked quizzes can be changed.");
    const row = db
      .select({ question: quizQuestions, answer: quizAnswers })
      .from(quizQuestions)
      .leftJoin(quizAnswers, eq(quizAnswers.questionId, quizQuestions.id))
      .where(and(eq(quizQuestions.id, input.questionId), eq(quizQuestions.quizId, quiz.id)))
      .get();
    if (!row || !row.answer || row.answer.score === null) throw new QuizError("Question not found.");
    if (score > row.question.maxMarks) throw new QuizError(`The mark can be at most ${row.question.maxMarks}.`);

    const aiScore = row.answer.aiScore ?? row.answer.score;
    db.insert(gradeOverrides)
      .values({ quizId: quiz.id, questionId: row.question.id, aiScore, previousScore: row.answer.score, newScore: score, note, createdAt: now })
      .run();
    db.update(quizAnswers).set({ score, aiScore, parentNote: note }).where(eq(quizAnswers.questionId, row.question.id)).run();
    retotal(db, quiz.id, passMark);
    recomputeProgress(db, quiz.studentId, quiz.topicId, passMark, now);
    return resultsOf(db, db.select().from(quizzes).where(eq(quizzes.id, quiz.id)).get()!)!;
  });
}

export type ParentAttempt = {
  studentId: number;
  studentName: string;
  subjectName: string;
  topicId: number;
  topicTitle: string;
  results: QuizResults;
  attempts: Attempt[];
  history: Map<number, { previousScore: number; newScore: number; note: string; createdAt: Date }[]>;
};

/** Everything the parent's attempt page shows; undefined for a quiz that isn't submitted yet. */
export function parentAttempt(db: Db, quizId: number): ParentAttempt | undefined {
  const row = db
    .select({ quiz: quizzes, studentName: users.displayName, subjectName: subjects.name, topicTitle: topics.title })
    .from(quizzes)
    .innerJoin(users, eq(users.id, quizzes.studentId))
    .innerJoin(topics, eq(topics.id, quizzes.topicId))
    .innerJoin(subjects, eq(subjects.id, topics.subjectId))
    .where(eq(quizzes.id, quizId))
    .get();
  if (!row) return undefined;
  const results = resultsOf(db, row.quiz);
  if (!results) return undefined;
  const history = new Map<number, { previousScore: number; newScore: number; note: string; createdAt: Date }[]>();
  for (const h of db.select().from(gradeOverrides).where(eq(gradeOverrides.quizId, quizId)).orderBy(asc(gradeOverrides.id)).all()) {
    history.set(h.questionId, [...(history.get(h.questionId) ?? []), h]);
  }
  return {
    studentId: row.quiz.studentId,
    studentName: row.studentName,
    subjectName: row.subjectName,
    topicId: row.quiz.topicId,
    topicTitle: row.topicTitle,
    results,
    attempts: listAttempts(db, row.quiz.studentId, row.quiz.topicId),
    history,
  };
}

/** The latest submitted or marked attempt at a topic (for the dashboard's link). */
export function latestReviewableAttempt(db: Db, studentId: number, topicId: number): number | undefined {
  return db
    .select({ id: quizzes.id, status: quizzes.status })
    .from(quizzes)
    .where(and(eq(quizzes.studentId, studentId), eq(quizzes.topicId, topicId)))
    .orderBy(desc(quizzes.attempt), desc(quizzes.id))
    .all()
    .find((q) => q.status === "graded" || q.status === "submitted")?.id;
}

export type GradingExample = {
  questionKind: string;
  prompt: string;
  rubric: { criterion: string; marks: number }[];
  modelAnswer: string;
  answer: string;
  maxMarks: number;
  aiScore: number;
  parentScore: number;
  note: string;
};

/**
 * The parent's corrections as labelled grading examples for the evals (S26):
 * for each question the parent changed, the latest mark they gave.
 */
export function gradingExamples(db: Db): GradingExample[] {
  const rows = db
    .select({ o: gradeOverrides, q: quizQuestions, a: quizAnswers })
    .from(gradeOverrides)
    .innerJoin(quizQuestions, eq(quizQuestions.id, gradeOverrides.questionId))
    .innerJoin(quizAnswers, eq(quizAnswers.questionId, gradeOverrides.questionId))
    .orderBy(asc(gradeOverrides.id))
    .all();
  const latest = new Map<number, (typeof rows)[number]>();
  for (const r of rows) latest.set(r.q.id, r);
  return [...latest.values()]
    .filter(({ q }) => q.kind !== "multiple_choice")
    .map(({ o, q, a }) => ({
      questionKind: q.kind,
      prompt: q.prompt,
      rubric: q.rubric,
      modelAnswer: q.modelAnswer,
      answer: a.text ?? "",
      maxMarks: q.maxMarks,
      aiScore: o.aiScore,
      parentScore: o.newScore,
      note: o.note,
    }));
}
