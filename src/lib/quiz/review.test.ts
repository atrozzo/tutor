import Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMockAnthropic } from "../../../e2e/mock-anthropic.mjs";
import { testDb } from "@/test/db";
import { createInitialAccounts } from "../auth/accounts";
import { TUTOR_RULES } from "../chat";
import { getStudentTopic, markQuizPending } from "../progress";
import { createSubject } from "../subjects";
import { addTopic, publishTopics } from "../topics/service";
import {
  canRetake,
  gradeQuiz,
  latestQuiz,
  listAttempts,
  markReviewed,
  mistakes,
  QuizError,
  quizResults,
  REVIEW_KICKOFF_PREFIX,
  reviewableQuiz,
  reviewKickoff,
  runQuizGeneration,
  saveAnswer,
  scoreSummary,
  startQuiz,
  startRetake,
  studentQuiz,
  submitQuiz,
} from "./service";

const mock = createMockAnthropic();
let client: Anthropic;
beforeAll(async () => {
  client = new Anthropic({ apiKey: "test-key", baseURL: await mock.listen(), maxRetries: 0 });
});
afterAll(() => mock.close());

const OBJECTIVES = ["Explain what a leaf does", "Describe photosynthesis", "Name the parts of a leaf"];

async function setup() {
  const db = testDb();
  const [, luca, sofia] = await createInitialAccounts(db, {
    parent: { displayName: "Angelo", password: "parent-pass-1", confirmPassword: "parent-pass-1" },
    students: [
      { displayName: "Luca", schoolYear: "3rd Year", secretKind: "pin", secret: "1234" },
      { displayName: "Sofia", schoolYear: "5th Year", secretKind: "pin", secret: "5678" },
    ],
  });
  const subject = createSubject(db, luca.id, { name: "Science", cycle: "Junior Cycle", level: "Higher", notes: null });
  const topic = addTopic(db, subject.id, { title: "Leaves", objectives: OBJECTIVES });
  publishTopics(db, subject.id);
  markQuizPending(db, luca.id, topic.id);
  const deps = { client: () => client, model: "claude-sonnet-5-5", passMark: 70 };

  /** Take a quiz: multiple choice right or wrong, open answers with the given text (or none). */
  async function take(mcRight: boolean, text: string | null, start = () => startQuiz(db, luca.id, topic.id).quiz) {
    const quiz = start();
    await runQuizGeneration(db, quiz.id, deps);
    studentQuiz(db, luca.id, topic.id)!.questions.forEach((q) => {
      if (q.kind === "multiple_choice") saveAnswer(db, luca.id, quiz.id, q.id, { selectedOption: mcRight ? 1 : 0 });
      else if (text) saveAnswer(db, luca.id, quiz.id, q.id, { text });
    });
    submitQuiz(db, luca.id, quiz.id);
    await gradeQuiz(db, quiz.id, deps);
    return quiz;
  }
  return { db, luca, sofia, topic, take };
}

describe("reviewing mistakes (S18)", () => {
  it("the review starts from the missed questions only, with the answer, feedback and key", async () => {
    const { db, luca, topic, take } = await setup();
    await take(false, "Something"); // MC wrong, open answers half marks
    const results = quizResults(db, luca.id, topic.id)!;
    expect(mistakes(results).map((q) => q.position)).toEqual([1, 2, 3, 4, 5, 6, 7]);

    const kickoff = reviewKickoff(results);
    expect(kickoff.startsWith(REVIEW_KICKOFF_PREFIX)).toBe(true);
    expect(kickoff).toContain(`scored ${results.percent}% on attempt 1`);
    expect(kickoff).toContain("Question 1 (0 of 1 marks)");
    expect(kickoff).toContain("Student's answer: A. The first idea");
    expect(kickoff).toContain("Correct answer: B. The right idea");
    expect(kickoff).toContain("Question 2 (1 of 2 marks)");
    expect(kickoff).toContain("Student's answer: Something");
    expect(kickoff).toContain("Marker's feedback: Mock feedback for question 2");
    expect(TUTOR_RULES).toContain('starts with "[Quiz review]"');
  });

  it("only full-marks answers are left out; a perfect quiz has nothing to review", async () => {
    const { db, luca, topic, take } = await setup();
    const quiz = await take(true, "GRADE_FULL");
    expect(mistakes(quizResults(db, luca.id, topic.id)!)).toEqual([]);
    expect(reviewableQuiz(db, luca.id, topic.id, quiz.id)).toBeUndefined();
  });

  it("only the student's own, marked quiz can be reviewed", async () => {
    const { db, luca, sofia, topic, take } = await setup();
    const quiz = await take(false, null);
    expect(reviewableQuiz(db, luca.id, topic.id, quiz.id)).toBeDefined();
    expect(reviewableQuiz(db, sofia.id, topic.id, quiz.id)).toBeUndefined();
    expect(reviewableQuiz(db, luca.id, topic.id, quiz.id + 1)).toBeUndefined();
  });
});

describe("retaking (S18)", () => {
  it("is open after the review if not passed, at once if passed", async () => {
    expect(canRetake(undefined)).toBe(false);
    expect(canRetake({ status: "ready", passed: null, reviewedAt: null })).toBe(false);
    expect(canRetake({ status: "graded", passed: false, reviewedAt: null })).toBe(false);
    expect(canRetake({ status: "graded", passed: false, reviewedAt: new Date() })).toBe(true);
    expect(canRetake({ status: "graded", passed: true, reviewedAt: null })).toBe(true);

    const { db, luca, topic, take } = await setup();
    const first = await take(false, "Something");
    expect(() => startRetake(db, luca.id, topic.id)).toThrow(QuizError);
    markReviewed(db, luca.id, first.id);
    const retake = startRetake(db, luca.id, topic.id);
    expect(retake.attempt).toBe(2);
    // While the retake is open, another can't be started.
    expect(() => startRetake(db, luca.id, topic.id)).toThrow(/review/);
  });

  it("keeps every attempt, and the best and latest scores", async () => {
    const { db, luca, topic, take } = await setup();
    const first = await take(true, "Something"); // 3 + 4 = 7 / 11 → 64%
    markReviewed(db, luca.id, first.id);
    const second = await take(true, "GRADE_FULL", () => startRetake(db, luca.id, topic.id)); // 100%
    const third = await take(false, null, () => startRetake(db, luca.id, topic.id)); // passed, so open at once: 0%

    const attempts = listAttempts(db, luca.id, topic.id);
    expect(attempts.map((a) => [a.attempt, a.percent, a.passed])).toEqual([
      [3, 0, false],
      [2, 100, true],
      [1, 64, false],
    ]);
    expect(scoreSummary(attempts)).toEqual({ best: 100, latest: 0 });
    expect(getStudentTopic(db, luca.id, topic.id)).toMatchObject({ status: "passed", bestScore: 100 });
    expect(latestQuiz(db, luca.id, topic.id)?.id).toBe(third.id);
    expect(second.attempt).toBe(2);
  });

  it("a retake asks new questions", async () => {
    const { db, luca, topic, take } = await setup();
    const first = await take(false, null);
    const firstPrompts = quizResults(db, luca.id, topic.id)!.questions.map((q) => q.prompt);
    markReviewed(db, luca.id, first.id);
    await take(false, null, () => startRetake(db, luca.id, topic.id));
    const secondPrompts = quizResults(db, luca.id, topic.id)!.questions.map((q) => q.prompt);
    expect(secondPrompts.some((p) => firstPrompts.includes(p))).toBe(false);
  });
});
