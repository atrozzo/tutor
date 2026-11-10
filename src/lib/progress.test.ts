import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { topics } from "@/db/schema";
import { testDb } from "@/test/db";
import { createInitialAccounts } from "./auth/accounts";
import {
  continueTarget,
  getStudentSubject,
  getStudentTopic,
  learningPath,
  markQuizPending,
  ProgressError,
  recordQuizResult,
  startTopic,
  subjectSummaries,
} from "./progress";
import { createSubject, setSubjectArchived } from "./subjects";
import { addTopic, deleteTopic, publishTopics } from "./topics/service";

const t = (min: number) => new Date(Date.UTC(2026, 10, 10, 10, min));

async function setup() {
  const db = testDb();
  const [, luca, sofia] = await createInitialAccounts(db, {
    parent: { displayName: "Angelo", password: "parent-pass-1", confirmPassword: "parent-pass-1" },
    students: [
      { displayName: "Luca", schoolYear: "3rd Year", secretKind: "pin", secret: "1234" },
      { displayName: "Sofia", schoolYear: "5th Year", secretKind: "pin", secret: "5678" },
    ],
  });
  const maths = createSubject(db, luca.id, { name: "Maths", cycle: "Junior Cycle", level: "Higher", notes: null });
  const history = createSubject(db, luca.id, { name: "History", cycle: "Junior Cycle", level: "Common", notes: null });
  const biology = createSubject(db, sofia.id, { name: "Biology", cycle: "Leaving Cert", level: "Higher", notes: null });
  const add = (subjectId: number, title: string) => addTopic(db, subjectId, { title, objectives: [`Learn ${title}`] });
  const [fractions, algebra, geometry] = ["Fractions", "Algebra", "Geometry"].map((n) => add(maths.id, n));
  const normans = add(history.id, "Normans");
  const cells = add(biology.id, "Cells");
  for (const s of [maths, history, biology]) publishTopics(db, s.id);
  return { db, luca, sofia, maths, history, biology, fractions, algebra, geometry, normans, cells };
}

describe("learning path", () => {
  it("lists the subject's published topics in order, all not started at first", async () => {
    const { db, luca, maths, fractions } = await setup();
    addTopic(db, maths.id, { title: "Draft topic", objectives: ["x"] }); // not published
    const path = learningPath(db, luca.id, maths.id);
    expect(path.map((p) => [p.position, p.title, p.status, p.bestScore])).toEqual([
      [1, "Fractions", "not_started", null],
      [2, "Algebra", "not_started", null],
      [3, "Geometry", "not_started", null],
    ]);
    expect(getStudentTopic(db, luca.id, fractions.id)).toMatchObject({ title: "Fractions", subjectName: "Maths", status: "not_started" });
  });

  it("never shows another student's subjects or topics, or archived ones", async () => {
    const { db, luca, sofia, maths, history, cells, fractions } = await setup();
    expect(learningPath(db, sofia.id, maths.id)).toEqual([]);
    expect(getStudentSubject(db, sofia.id, maths.id)).toBeUndefined();
    expect(getStudentTopic(db, luca.id, cells.id)).toBeUndefined();
    expect(() => startTopic(db, luca.id, cells.id)).toThrow(ProgressError);

    setSubjectArchived(db, history.id, true);
    expect(getStudentSubject(db, luca.id, history.id)).toBeUndefined();
    deleteTopic(db, fractions.id); // published → archived
    expect(learningPath(db, luca.id, maths.id).map((p) => p.title)).toEqual(["Algebra", "Geometry"]);
  });
});

describe("status changes", () => {
  it("not started → in progress → quiz pending → passed, keeping the best score", async () => {
    const { db, luca, maths, fractions } = await setup();
    startTopic(db, luca.id, fractions.id, t(0));
    expect(learningPath(db, luca.id, maths.id)[0]).toMatchObject({ status: "in_progress", bestScore: null });

    markQuizPending(db, luca.id, fractions.id, t(5));
    expect(learningPath(db, luca.id, maths.id)[0].status).toBe("quiz_pending");

    const failed = recordQuizResult(db, luca.id, fractions.id, 55, 70, t(10));
    expect(failed).toMatchObject({ status: "quiz_pending", bestScore: 55, quizAttempts: 1, passedAt: null });

    const passed = recordQuizResult(db, luca.id, fractions.id, 82.4, 70, t(20));
    expect(passed).toMatchObject({ status: "passed", bestScore: 82, quizAttempts: 2 });
    expect(passed.passedAt).toEqual(t(20));

    // A later, lower score keeps the topic passed and the best score.
    const retake = recordQuizResult(db, luca.id, fractions.id, 40, 70, t(30));
    expect(retake).toMatchObject({ status: "passed", bestScore: 82, quizAttempts: 3 });
    expect(retake.passedAt).toEqual(t(20));
    expect(markQuizPending(db, luca.id, fractions.id).status).toBe("passed");
  });

  it("starting again only records activity, and the exact pass mark passes", async () => {
    const { db, luca, fractions } = await setup();
    startTopic(db, luca.id, fractions.id, t(0));
    const again = startTopic(db, luca.id, fractions.id, t(9));
    expect(again).toMatchObject({ status: "in_progress", startedAt: t(0), lastActivityAt: t(9) });
    expect(recordQuizResult(db, luca.id, fractions.id, 70, 70).status).toBe("passed");
  });

  it("rejects impossible scores", async () => {
    const { db, luca, fractions } = await setup();
    expect(() => recordQuizResult(db, luca.id, fractions.id, 101, 70)).toThrow(ProgressError);
    expect(() => recordQuizResult(db, luca.id, fractions.id, Number.NaN, 70)).toThrow(ProgressError);
  });
});

describe("continue and summaries", () => {
  it("continue opens the most recently active topic that isn't passed", async () => {
    const { db, luca, fractions, algebra, normans } = await setup();
    expect(continueTarget(db, luca.id)).toBeUndefined();

    startTopic(db, luca.id, fractions.id, t(0));
    startTopic(db, luca.id, normans.id, t(5));
    markQuizPending(db, luca.id, algebra.id, t(3));
    expect(continueTarget(db, luca.id)).toMatchObject({ topicId: normans.id, subjectName: "History" });

    recordQuizResult(db, luca.id, normans.id, 90, 70, t(10)); // passed: no longer a "continue" target
    expect(continueTarget(db, luca.id)).toMatchObject({ topicId: algebra.id, status: "quiz_pending" });

    startTopic(db, luca.id, fractions.id, t(20)); // activity moves it to the front
    expect(continueTarget(db, luca.id)?.topicId).toBe(fractions.id);
  });

  it("continue skips topics that are no longer visible", async () => {
    const { db, luca, fractions } = await setup();
    startTopic(db, luca.id, fractions.id, t(0));
    db.update(topics).set({ status: "archived" }).where(eq(topics.id, fractions.id)).run();
    expect(continueTarget(db, luca.id)).toBeUndefined();
  });

  it("summarises passed / total per subject for the student", async () => {
    const { db, luca, sofia, maths, history, biology, fractions } = await setup();
    recordQuizResult(db, luca.id, fractions.id, 100, 70);
    const lucas = subjectSummaries(db, luca.id);
    expect(lucas.get(maths.id)).toEqual({ total: 3, passed: 1 });
    expect(lucas.get(history.id)).toEqual({ total: 1, passed: 0 });
    expect(lucas.has(biology.id)).toBe(false);
    expect(subjectSummaries(db, sofia.id).get(biology.id)).toEqual({ total: 1, passed: 0 });
  });
});
