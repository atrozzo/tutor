import Anthropic from "@anthropic-ai/sdk";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMockAnthropic } from "../../../e2e/mock-anthropic.mjs";
import { gradeOverrides } from "@/db/schema";
import { testDb } from "@/test/db";
import { createInitialAccounts } from "../auth/accounts";
import { getStudentTopic, markQuizPending } from "../progress";
import { createSubject } from "../subjects";
import { addTopic, publishTopics } from "../topics/service";
import { gradingExamples, latestReviewableAttempt, overrideScore, parentAttempt } from "./override";
import { gradeQuiz, QuizError, quizResults, reviewKickoff, runQuizGeneration, saveAnswer, startQuiz, studentQuiz, submitQuiz } from "./service";

const mock = createMockAnthropic();
let client: Anthropic;
beforeAll(async () => {
  client = new Anthropic({ apiKey: "test-key", baseURL: await mock.listen(), maxRetries: 0 });
});
afterAll(() => mock.close());

const PASS = 70;

/** A marked quiz: MC right, open answers half marks (stand-in API) → 7 / 11 = 64%, not passed. */
async function markedQuiz() {
  const db = testDb();
  const [, luca] = await createInitialAccounts(db, {
    parent: { displayName: "Angelo", password: "parent-pass-1", confirmPassword: "parent-pass-1" },
    students: [{ displayName: "Luca", schoolYear: "3rd Year", secretKind: "pin", secret: "1234" }],
  });
  const subject = createSubject(db, luca.id, { name: "Science", cycle: "Junior Cycle", level: "Higher", notes: null });
  const topic = addTopic(db, subject.id, { title: "Leaves", objectives: ["Explain what a leaf does", "Describe photosynthesis", "Name the parts of a leaf"] });
  publishTopics(db, subject.id);
  markQuizPending(db, luca.id, topic.id);
  const deps = { client: () => client, model: "m", passMark: PASS };
  const { quiz } = startQuiz(db, luca.id, topic.id);
  await runQuizGeneration(db, quiz.id, deps);
  for (const q of studentQuiz(db, luca.id, topic.id)!.questions) {
    saveAnswer(db, luca.id, quiz.id, q.id, q.kind === "multiple_choice" ? { selectedOption: 1 } : { text: "Leaves make food" });
  }
  submitQuiz(db, luca.id, quiz.id);
  await gradeQuiz(db, quiz.id, deps);
  const results = quizResults(db, luca.id, topic.id)!;
  const open = results.questions.filter((q) => q.kind !== "multiple_choice");
  return { db, luca, topic, quiz, results, open };
}

describe("grade overrides (S24)", () => {
  it("the parent sees questions, answers, AI marks and feedback for any attempt", async () => {
    const { db, luca, topic, quiz } = await markedQuiz();
    const view = parentAttempt(db, quiz.id)!;
    expect(view).toMatchObject({ studentName: "Luca", subjectName: "Science", topicTitle: "Leaves" });
    expect(view.results).toMatchObject({ score: 7, maxScore: 11, percent: 64, passed: false });
    expect(view.results.questions[1]).toMatchObject({ answer: { text: "Leaves make food" }, score: 1, feedback: expect.stringContaining("Mock feedback") });
    expect(view.results.questions[1].rubric.length).toBeGreaterThan(0);
    expect(latestReviewableAttempt(db, luca.id, topic.id)).toBe(quiz.id);
  });

  it("changing a mark keeps the AI's mark, recalculates totals and can pass the topic", async () => {
    const { db, luca, topic, quiz, open } = await markedQuiz();
    // 7/11 → raise one open answer from 1 to 2 marks: 8/11 = 73% → passed.
    const after = overrideScore(db, { quizId: quiz.id, questionId: open[0].id, score: 2, note: "Good enough: they named both parts." }, PASS);
    expect(after).toMatchObject({ score: 8, percent: 73, passed: true });
    expect(after.questions.find((q) => q.id === open[0].id)).toMatchObject({ score: 2, aiScore: 1, parentNote: "Good enough: they named both parts." });
    expect(getStudentTopic(db, luca.id, topic.id)).toMatchObject({ status: "passed", bestScore: 73 });

    // Changing it back takes the pass away; the AI's original mark is still kept, and every change is in the history.
    const back = overrideScore(db, { quizId: quiz.id, questionId: open[0].id, score: 1, note: "On reflection, the AI was right." }, PASS);
    expect(back).toMatchObject({ score: 7, percent: 64, passed: false });
    expect(back.questions.find((q) => q.id === open[0].id)).toMatchObject({ score: 1, aiScore: 1 });
    expect(getStudentTopic(db, luca.id, topic.id)).toMatchObject({ status: "quiz_pending", bestScore: 64 });
    expect(db.select().from(gradeOverrides).where(eq(gradeOverrides.questionId, open[0].id)).all().map((o) => [o.aiScore, o.previousScore, o.newScore])).toEqual([
      [1, 1, 2],
      [1, 2, 1],
    ]);
    expect(parentAttempt(db, quiz.id)!.history.get(open[0].id)).toHaveLength(2);
  });

  it("checks the mark, the note and the quiz", async () => {
    const { db, quiz, open, results } = await markedQuiz();
    const q = open[0];
    expect(() => overrideScore(db, { quizId: quiz.id, questionId: q.id, score: q.maxMarks + 1, note: "too many" }, PASS)).toThrow(/at most/);
    expect(() => overrideScore(db, { quizId: quiz.id, questionId: q.id, score: -1, note: "negative" }, PASS)).toThrow();
    expect(() => overrideScore(db, { quizId: quiz.id, questionId: q.id, score: 1, note: " " }, PASS)).toThrow(/note/);
    expect(() => overrideScore(db, { quizId: quiz.id + 99, questionId: q.id, score: 1, note: "wrong quiz" }, PASS)).toThrow(QuizError);
    expect(() => overrideScore(db, { quizId: quiz.id, questionId: results.questions.at(-1)!.id + 99, score: 1, note: "wrong question" }, PASS)).toThrow(
      QuizError,
    );
  });

  it("the student sees the change and the tutor's review knows about it", async () => {
    const { db, luca, topic, quiz, open } = await markedQuiz();
    overrideScore(db, { quizId: quiz.id, questionId: open[1].id, score: 0, note: "This copies the question." }, PASS);
    const results = quizResults(db, luca.id, topic.id)!;
    expect(results.questions.find((q) => q.id === open[1].id)).toMatchObject({ score: 0, aiScore: 1, parentNote: "This copies the question." });
    expect(reviewKickoff(results)).toContain("Parent's note on the mark: This copies the question.");
  });

  it("corrections become labelled grading examples (latest per question, open questions only)", async () => {
    const { db, quiz, open, results } = await markedQuiz();
    overrideScore(db, { quizId: quiz.id, questionId: open[0].id, score: 2, note: "first" }, PASS);
    overrideScore(db, { quizId: quiz.id, questionId: open[0].id, score: 0, note: "second" }, PASS);
    const mc = results.questions.find((q) => q.kind === "multiple_choice")!;
    overrideScore(db, { quizId: quiz.id, questionId: mc.id, score: 0, note: "ambiguous options" }, PASS);
    expect(gradingExamples(db)).toEqual([
      expect.objectContaining({ prompt: open[0].prompt, answer: "Leaves make food", aiScore: 1, parentScore: 0, note: "second", maxMarks: 2 }),
    ]);
  });
});
