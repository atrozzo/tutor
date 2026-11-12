import Anthropic from "@anthropic-ai/sdk";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMockAnthropic } from "../../e2e/mock-anthropic.mjs";
import { chatMessages } from "@/db/schema";
import { testDb } from "@/test/db";
import { createInitialAccounts } from "./auth/accounts";
import { appendMessage } from "./chat";
import { resolveWeek, weakAreas, weekBounds, weeklySummary } from "./dashboard";
import { markQuizPending } from "./progress";
import { markReviewed, gradeQuiz, runQuizGeneration, saveAnswer, startQuiz, startRetake, studentQuiz, submitQuiz } from "./quiz/service";
import { createSubject } from "./subjects";
import { addTopic, publishTopics } from "./topics/service";

const mock = createMockAnthropic();
let client: Anthropic;
beforeAll(async () => {
  client = new Anthropic({ apiKey: "test-key", baseURL: await mock.listen(), maxRetries: 0 });
});
afterAll(() => mock.close());

describe("weeks", () => {
  it("resolve a requested week to its Monday, never in the future", () => {
    const now = new Date("2026-11-12T10:00:00Z");
    expect(resolveWeek(undefined, now)).toBe("2026-11-09");
    expect(resolveWeek("2026-11-05", now)).toBe("2026-11-02");
    expect(resolveWeek("2027-01-04", now)).toBe("2026-11-09");
    expect(resolveWeek("nonsense", now)).toBe("2026-11-09");
  });

  it("start and end at Irish midnight, in winter and summer", () => {
    expect(weekBounds("2026-11-09")).toEqual({ start: new Date("2026-11-09T00:00:00Z"), end: new Date("2026-11-16T00:00:00Z") });
    expect(weekBounds("2026-06-15")).toEqual({ start: new Date("2026-06-14T23:00:00Z"), end: new Date("2026-06-21T23:00:00Z") });
    // The week the clocks go forward (Sunday 29 March 2026).
    expect(weekBounds("2026-03-23")).toEqual({ start: new Date("2026-03-23T00:00:00Z"), end: new Date("2026-03-29T23:00:00Z") });
    // The week the clocks go back (Sunday 25 October 2026).
    expect(weekBounds("2026-10-19")).toEqual({ start: new Date("2026-10-18T23:00:00Z"), end: new Date("2026-10-26T00:00:00Z") });
  });
});

const OBJECTIVES = ["Explain what a leaf does", "Describe photosynthesis", "Name the parts of a leaf"];

async function setup() {
  const db = testDb();
  const [, luca] = await createInitialAccounts(db, {
    parent: { displayName: "Angelo", password: "parent-pass-1", confirmPassword: "parent-pass-1" },
    students: [{ displayName: "Luca", schoolYear: "3rd Year", secretKind: "pin", secret: "1234" }],
  });
  const subject = createSubject(db, luca.id, { name: "Science", cycle: "Junior Cycle", level: "Higher", notes: null });
  const topic = addTopic(db, subject.id, { title: "Leaves", objectives: OBJECTIVES });
  publishTopics(db, subject.id);
  markQuizPending(db, luca.id, topic.id);
  const deps = { client: () => client, model: "m", passMark: 70 };
  /** Take the quiz: per objective, MC right/wrong; open answers full or zero. */
  async function take(right: (objectiveIndex: number) => boolean, start = () => startQuiz(db, luca.id, topic.id).quiz) {
    const quiz = start();
    await runQuizGeneration(db, quiz.id, deps);
    const q = studentQuiz(db, luca.id, topic.id)!;
    for (const question of q.questions) {
      // The stand-in quiz: MC + short answer per objective (in order), then a worked problem on objective 1.
      const objective = question.position === q.questions.length ? 0 : Math.floor((question.position - 1) / 2);
      const ok = right(objective);
      saveAnswer(db, luca.id, quiz.id, question.id, question.kind === "multiple_choice" ? { selectedOption: ok ? 1 : 0 } : { text: ok ? "GRADE_FULL" : "GRADE_ZERO" });
    }
    submitQuiz(db, luca.id, quiz.id);
    await gradeQuiz(db, quiz.id, deps);
    return quiz;
  }
  return { db, luca, topic, take };
}

describe("weekly summary (S33)", () => {
  it("time studied against the week before, topics passed, quizzes marked and their average", async () => {
    const { db, luca, topic, take } = await setup();
    const now = new Date();
    const week = resolveWeek(undefined, now);
    // Two minutes of activity now, and a lone action a week earlier.
    for (const m of [0, 1, 2]) {
      const msg = appendMessage(db, luca.id, topic.id, "user", `m${m}`);
      db.update(chatMessages).set({ createdAt: new Date(now.getTime() - (2 - m) * 60_000) }).where(eq(chatMessages.id, msg.id)).run();
    }
    const old = appendMessage(db, luca.id, topic.id, "user", "old");
    db.update(chatMessages).set({ createdAt: new Date(now.getTime() - 7 * 86_400_000) }).where(eq(chatMessages.id, old.id)).run();

    const first = await take(() => false); // 0%
    markReviewed(db, luca.id, first.id);
    await take(() => true, () => startRetake(db, luca.id, topic.id)); // 100%: passed

    const w = weeklySummary(db, luca.id, week);
    expect(w.minutes).toBeGreaterThanOrEqual(3);
    expect(w.previousMinutes).toBe(1);
    expect(w.topicsPassed).toEqual([{ title: "Leaves", subjectName: "Science" }]);
    expect(w).toMatchObject({ quizzesMarked: 2, averageScore: 50 });

    // The week before has none of this.
    const before = new Date(Date.parse(`${week}T12:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10);
    expect(weeklySummary(db, luca.id, before)).toMatchObject({ topicsPassed: [], quizzesMarked: 0, averageScore: null, minutes: 1 });
  });
});

describe("weak areas (S33)", () => {
  it("lists the lowest-scoring objectives of each topic's latest quiz", async () => {
    const { db, luca, take } = await setup();
    // Objective 1 right; objectives 2 and 3 wrong.
    await take((o) => o === 0);
    const areas = weakAreas(db, luca.id);
    expect(areas.map((a) => [a.objective, a.percent])).toEqual([
      ["Describe photosynthesis", 0],
      ["Name the parts of a leaf", 0],
    ]);
    expect(areas[0]).toMatchObject({ topicTitle: "Leaves", subjectName: "Science", marks: 0, maxMarks: 3 });
  });

  it("a retake that fixes them clears them", async () => {
    const { db, luca, topic, take } = await setup();
    const first = await take(() => false);
    expect(weakAreas(db, luca.id)).toHaveLength(3);
    markReviewed(db, luca.id, first.id);
    await take(() => true, () => startRetake(db, luca.id, topic.id));
    expect(weakAreas(db, luca.id)).toEqual([]);
  });
});
