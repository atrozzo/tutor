import type Anthropic from "@anthropic-ai/sdk";
import { reportError } from "@/lib/log";
import { and, asc, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { MAX_ANSWER_CHARS, quizAnswers, quizQuestions, quizzes, topicProgress, type QuestionKind, type Quiz } from "@/db/schema";
import { describeAiError } from "@/lib/ai/client";
import { logUsage } from "@/lib/ai/usage";
import { getTutorContext } from "@/lib/chat";
import { recordQuizResult } from "@/lib/progress";
import { requestQuiz } from "./generate";
import { GradingError, requestGrades, type OpenAnswer } from "./grade";

/** End-of-topic quizzes (S15): created on request, generated in the background, stored with their keys. */

export class QuizError extends Error {
  override name = "QuizError";
}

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
  // Being written, being answered, or submitted (the retake comes after the review, S18).
  if (current && current.status !== "failed") return { quiz: current, generate: false };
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

/** A new attempt with new questions (S18): after the review, or any time once passed (practice). */
export function startRetake(db: Db, studentId: number, topicId: number, now: Date = new Date()): Quiz {
  requireQuizUnlocked(db, studentId, topicId);
  if (!canRetake(latestQuiz(db, studentId, topicId))) {
    throw new QuizError("Go over your mistakes with the tutor first: the retake opens after the review.");
  }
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
    reportError(db, "quiz.generate", err, { studentId: quiz.studentId, level: err instanceof QuizError ? "warn" : "error" });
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

export type StudentAnswer = {
  selectedOption: number | null;
  text: string | null;
  /** A worked problem answered with a photo (S32); `text` is what was read from it. */
  photo?: boolean;
};

export type StudentQuiz = {
  id: number;
  attempt: number;
  status: Quiz["status"];
  error: string | null;
  submittedAt: Date | null;
  questions: StudentQuestion[];
  /** The student's saved answers, by question id. */
  answers: Record<number, StudentAnswer>;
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
  const answers: Record<number, StudentAnswer> = {};
  for (const a of db
    .select({ questionId: quizAnswers.questionId, selectedOption: quizAnswers.selectedOption, text: quizAnswers.text, photoPath: quizAnswers.photoPath })
    .from(quizAnswers)
    .where(eq(quizAnswers.quizId, quiz.id))
    .all()) {
    answers[a.questionId] = { selectedOption: a.selectedOption, text: a.text, ...(a.photoPath ? { photo: true } : {}) };
  }
  return {
    id: quiz.id,
    attempt: quiz.attempt,
    status: quiz.status,
    error: quiz.error,
    submittedAt: quiz.submittedAt,
    questions,
    answers,
  };
}

// ---------------------------------------------------------------- answering (S16)

/** While a quiz is being written or answered, the tutor chat is closed. */
export function quizInProgress(db: Db, studentId: number, topicId: number): boolean {
  const status = latestQuiz(db, studentId, topicId)?.status;
  return status === "generating" || status === "ready";
}

export type AnswerInput = { selectedOption: number } | { text: string };

/** The question, if it belongs to an open (unsubmitted) quiz of this student. */
export function openQuestion(db: Db, studentId: number, quizId: number, questionId: number) {
  const row = db
    .select({ kind: quizQuestions.kind, options: quizQuestions.options, status: quizzes.status })
    .from(quizQuestions)
    .innerJoin(quizzes, eq(quizzes.id, quizQuestions.quizId))
    .where(and(eq(quizQuestions.id, questionId), eq(quizzes.id, quizId), eq(quizzes.studentId, studentId)))
    .get();
  if (!row) throw new QuizError("Question not found.");
  if (row.status !== "ready") throw new QuizError("This quiz has been submitted: answers can't be changed.");
  return row;
}

/**
 * Save (or clear) the student's answer to one question, as they go. An empty
 * text clears the answer. Only while the quiz is open. Returns the photo (S32)
 * of a cleared answer, for the caller to delete, or null.
 */
export function saveAnswer(db: Db, studentId: number, quizId: number, questionId: number, input: AnswerInput, now: Date = new Date()): string | null {
  const question = openQuestion(db, studentId, quizId, questionId);
  let values: { selectedOption: number | null; text: string | null };
  if (question.kind === "multiple_choice") {
    if (!("selectedOption" in input) || !Number.isInteger(input.selectedOption) || input.selectedOption < 0 || input.selectedOption >= (question.options?.length ?? 0)) {
      throw new QuizError("Choose one of the options.");
    }
    values = { selectedOption: input.selectedOption, text: null };
  } else {
    if (!("text" in input)) throw new QuizError("Write your answer.");
    if (input.text.length > MAX_ANSWER_CHARS) throw new QuizError(`Answers can be up to ${MAX_ANSWER_CHARS} characters.`);
    if (!input.text.trim()) {
      const removed = db.delete(quizAnswers).where(eq(quizAnswers.questionId, questionId)).returning({ photoPath: quizAnswers.photoPath }).get();
      return removed?.photoPath ?? null;
    }
    values = { selectedOption: null, text: input.text };
  }
  db.insert(quizAnswers)
    .values({ questionId, quizId, ...values, updatedAt: now })
    .onConflictDoUpdate({ target: quizAnswers.questionId, set: { ...values, updatedAt: now } })
    .run();
  return null;
}

/**
 * Hand the quiz in: answers are locked from now on. Multiple choice is scored at
 * once; every unanswered question gets 0 with a note. Open answers are marked
 * next by gradeQuiz. Unanswered questions are allowed.
 */
export function submitQuiz(db: Db, studentId: number, quizId: number, now: Date = new Date()): Quiz {
  return db.transaction((tx) => {
    const quiz = tx
      .update(quizzes)
      .set({ status: "submitted", submittedAt: now, gradeError: null })
      .where(and(eq(quizzes.id, quizId), eq(quizzes.studentId, studentId), eq(quizzes.status, "ready")))
      .returning()
      .get();
    if (!quiz) throw new QuizError("This quiz can't be submitted.");
    // better-sqlite3 runs one synchronous connection, so `db` reads inside the transaction.
    for (const { question, answer } of questionsWithAnswers(db, quizId)) {
      if (!answer || (answer.selectedOption === null && !answer.text?.trim())) {
        tx.insert(quizAnswers)
          .values({ questionId: question.id, quizId, updatedAt: now, score: 0, feedback: "Not answered." })
          .onConflictDoUpdate({ target: quizAnswers.questionId, set: { score: 0, feedback: "Not answered." } })
          .run();
      } else if (question.kind === "multiple_choice") {
        const right = answer.selectedOption === question.correctOption;
        tx.update(quizAnswers)
          .set({ score: right ? 1 : 0, feedback: right ? "Correct." : "Not quite." })
          .where(eq(quizAnswers.questionId, question.id))
          .run();
      }
    }
    return quiz;
  });
}

export function questionsWithAnswers(db: Db, quizId: number) {
  return db
    .select({ question: quizQuestions, answer: quizAnswers })
    .from(quizQuestions)
    .leftJoin(quizAnswers, eq(quizAnswers.questionId, quizQuestions.id))
    .where(eq(quizQuestions.quizId, quizId))
    .orderBy(asc(quizQuestions.position))
    .all();
}

// ---------------------------------------------------------------- marking (S17)

export type GradeDeps = QuizDeps & { passMark: number };

/**
 * Mark the open answers of a submitted quiz with the AI, then total the score,
 * decide Passed / Not yet against the pass mark and update the topic's progress.
 * Never throws: a failure is kept on the quiz so the student can try again.
 */
export async function gradeQuiz(db: Db, quizId: number, deps: GradeDeps): Promise<"graded" | "failed"> {
  const now = deps.now ?? (() => new Date());
  const quiz = db.select().from(quizzes).where(eq(quizzes.id, quizId)).get();
  if (!quiz || quiz.status !== "submitted") return "failed";
  try {
    const context = getTutorContext(db, quiz.studentId, quiz.topicId);
    if (!context) throw new QuizError("This topic isn't available any more.");
    const rows = questionsWithAnswers(db, quizId);
    const open: OpenAnswer[] = rows
      .filter(({ question, answer }) => question.kind !== "multiple_choice" && answer?.text?.trim() && answer.score === null)
      .map(({ question, answer }) => ({
        number: question.position,
        kind: question.kind,
        prompt: question.prompt,
        maxMarks: question.maxMarks,
        rubric: question.rubric,
        modelAnswer: question.modelAnswer,
        answer: answer!.text!,
        fromPhoto: !!answer!.photoPath,
      }));
    const grades = await requestGrades(deps.client(), {
      model: deps.model,
      subject: context.subjectName,
      topic: context.topicTitle,
      answers: open,
      onUsage: (usage, model) => logUsage(db, { feature: "grading", model, usage, studentId: quiz.studentId }),
    });

    db.transaction((tx) => {
      for (const g of grades) {
        const question = rows.find((r) => r.question.position === g.number)!.question;
        tx.update(quizAnswers).set({ score: g.score, feedback: g.feedback }).where(eq(quizAnswers.questionId, question.id)).run();
      }
      const marked = questionsWithAnswers(db, quizId);
      const score = marked.reduce((sum, r) => sum + (r.answer?.score ?? 0), 0);
      const maxScore = marked.reduce((sum, r) => sum + r.question.maxMarks, 0);
      const percent = maxScore > 0 ? Math.round((score / maxScore) * 100) : 0;
      const passed = percent >= deps.passMark;
      tx.update(quizzes)
        .set({ status: "graded", score, maxScore, percent, passed, gradedAt: now(), gradeError: null })
        .where(eq(quizzes.id, quizId))
        .run();
      recordQuizResult(db, quiz.studentId, quiz.topicId, percent, deps.passMark, now());
    });
    return "graded";
  } catch (err) {
    reportError(db, "quiz.grade", err, { studentId: quiz.studentId, level: err instanceof QuizError ? "warn" : "error" });
    const message = err instanceof QuizError || err instanceof GradingError ? err.message : describeAiError(err);
    db.update(quizzes).set({ gradeError: message }).where(eq(quizzes.id, quizId)).run();
    return "failed";
  }
}

/** "Try again" after marking failed: clears the error. Returns false if there's nothing to retry. */
export function retryGrading(db: Db, studentId: number, quizId: number): boolean {
  const res = db
    .update(quizzes)
    .set({ gradeError: null })
    .where(and(eq(quizzes.id, quizId), eq(quizzes.studentId, studentId), eq(quizzes.status, "submitted")))
    .run();
  return res.changes > 0;
}

/** On startup, marking cut short by a restart can't finish: let the student try again. */
export function resetInterruptedGrading(db: Db): void {
  db.update(quizzes)
    .set({ gradeError: "The app restarted before your answers were marked. Try again." })
    .where(and(eq(quizzes.status, "submitted"), isNull(quizzes.gradeError)))
    .run();
}

export type ResultQuestion = StudentQuestion & {
  correctOption: number | null;
  modelAnswer: string;
  rubric: { criterion: string; marks: number }[];
  answer: StudentAnswer | null;
  score: number | null;
  feedback: string | null;
  /** The AI's mark when the parent has changed it (S24), else null. */
  aiScore: number | null;
  /** The parent's note on their change (S24). */
  parentNote: string | null;
};

export type QuizResults = {
  id: number;
  attempt: number;
  status: "submitted" | "graded";
  submittedAt: Date | null;
  gradeError: string | null;
  score: number | null;
  maxScore: number;
  percent: number | null;
  passed: boolean | null;
  reviewedAt: Date | null;
  questions: ResultQuestion[];
};

/**
 * Results of the student's latest quiz on a topic, once submitted: answers,
 * marks and feedback, and now the answer keys too. Undefined before submission.
 */
export function quizResults(db: Db, studentId: number, topicId: number): QuizResults | undefined {
  const quiz = latestQuiz(db, studentId, topicId);
  return quiz ? resultsOf(db, quiz) : undefined;
}

/** Results of one submitted or marked quiz (any attempt), or undefined before submission. */
export function resultsOf(db: Db, quiz: Quiz): QuizResults | undefined {
  if (quiz.status !== "submitted" && quiz.status !== "graded") return undefined;
  const questions = questionsWithAnswers(db, quiz.id).map(({ question: q, answer: a }) => ({
    id: q.id,
    position: q.position,
    kind: q.kind,
    prompt: q.prompt,
    options: q.options,
    maxMarks: q.maxMarks,
    correctOption: q.correctOption,
    modelAnswer: q.modelAnswer,
    rubric: q.rubric,
    answer: a && (a.selectedOption !== null || a.text) ? { selectedOption: a.selectedOption, text: a.text, ...(a.photoPath ? { photo: true } : {}) } : null,
    score: a?.score ?? null,
    feedback: a?.feedback ?? null,
    aiScore: a?.aiScore ?? null,
    parentNote: a?.parentNote ?? null,
  }));
  return {
    id: quiz.id,
    attempt: quiz.attempt,
    status: quiz.status,
    submittedAt: quiz.submittedAt,
    gradeError: quiz.gradeError,
    score: quiz.score,
    maxScore: quiz.maxScore ?? questions.reduce((sum, q) => sum + q.maxMarks, 0),
    percent: quiz.percent,
    passed: quiz.passed,
    reviewedAt: quiz.reviewedAt,
    questions,
  };
}

// ---------------------------------------------------------------- review and retake (S18)

/** The hidden first turn of a quiz review: the student's mistakes, for the tutor to go over. */
export const REVIEW_KICKOFF_PREFIX = "[Quiz review]";

/** Questions that didn't get full marks. */
export function mistakes(results: QuizResults): ResultQuestion[] {
  return results.questions.filter((q) => q.score !== null && q.score < q.maxMarks);
}

/** The review kick-off: each question missed, the student's answer, the marks, the feedback and the key. */
export function reviewKickoff(results: QuizResults): string {
  const letter = (i: number) => String.fromCharCode(65 + i);
  const blocks = mistakes(results).map((q) => {
    const answer = q.options
      ? q.answer?.selectedOption != null
        ? `${letter(q.answer.selectedOption)}. ${q.options[q.answer.selectedOption]}`
        : "(not answered)"
      : q.answer?.text?.trim() || "(not answered)";
    const key = q.options && q.correctOption !== null ? `${letter(q.correctOption)}. ${q.options[q.correctOption]} — ${q.modelAnswer}` : q.modelAnswer;
    return [
      `Question ${q.position} (${q.score} of ${q.maxMarks} marks): ${q.prompt}`,
      q.options ? `Options: ${q.options.map((o, i) => `${letter(i)}. ${o}`).join(" | ")}` : "",
      `Student's answer: ${answer}`,
      q.feedback ? `Marker's feedback: ${q.feedback}` : "",
      q.parentNote ? `Parent's note on the mark: ${q.parentNote}` : "",
      `Correct answer: ${key}`,
    ]
      .filter(Boolean)
      .join("\n");
  });
  return (
    `${REVIEW_KICKOFF_PREFIX} The student scored ${results.percent}% on attempt ${results.attempt} of the end-of-topic quiz. ` +
    `Go over the questions they missed, as described in your rules.\n\n${blocks.join("\n\n")}`
  );
}

/** Whether the student may open a review of this quiz: graded, with something to go over. */
export function reviewableQuiz(db: Db, studentId: number, topicId: number, quizId: number): QuizResults | undefined {
  const results = quizResults(db, studentId, topicId);
  if (!results || results.id !== quizId || results.status !== "graded" || mistakes(results).length === 0) return undefined;
  return results;
}

/** Record that the review was opened (it unlocks the retake). */
export function markReviewed(db: Db, studentId: number, quizId: number, now: Date = new Date()): void {
  db.update(quizzes)
    .set({ reviewedAt: now })
    .where(and(eq(quizzes.id, quizId), eq(quizzes.studentId, studentId), isNull(quizzes.reviewedAt)))
    .run();
}

/** A retake is open once the latest quiz is graded and, if it wasn't passed, its mistakes were reviewed. */
export function canRetake(quiz: Pick<Quiz, "status" | "passed" | "reviewedAt"> | undefined): boolean {
  return !!quiz && quiz.status === "graded" && (quiz.passed === true || quiz.reviewedAt !== null);
}

export type Attempt = { id: number; attempt: number; submittedAt: Date | null; percent: number | null; passed: boolean | null; status: Quiz["status"] };

/** Every attempt at a topic's quiz, newest first (S18). */
export function listAttempts(db: Db, studentId: number, topicId: number): Attempt[] {
  return db
    .select({
      id: quizzes.id,
      attempt: quizzes.attempt,
      submittedAt: quizzes.submittedAt,
      percent: quizzes.percent,
      passed: quizzes.passed,
      status: quizzes.status,
    })
    .from(quizzes)
    .where(and(eq(quizzes.studentId, studentId), eq(quizzes.topicId, topicId)))
    .orderBy(desc(quizzes.attempt), desc(quizzes.id))
    .all();
}

/** Best and latest marked scores (percent), for the topic page. */
export function scoreSummary(attempts: Attempt[]): { best: number | null; latest: number | null } {
  const graded = attempts.filter((a) => a.status === "graded" && a.percent !== null);
  return {
    best: graded.length ? Math.max(...graded.map((a) => a.percent!)) : null,
    latest: graded[0]?.percent ?? null,
  };
}
