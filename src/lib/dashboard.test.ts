import { describe, expect, it } from "vitest";
import { quizzes } from "@/db/schema";
import { testDb } from "@/test/db";
import { createInitialAccounts } from "./auth/accounts";
import { appendMessage } from "./chat";
import { formatMinutes, needsHelp, studentDashboard, studentStudyTime, studyTimeByWeek, weekOf } from "./dashboard";
import { markQuizPending, recordQuizResult, startTopic } from "./progress";
import { createSubject, setSubjectArchived } from "./subjects";
import { addTopic, publishTopics } from "./topics/service";

const min = 60_000;

describe("weeks (Irish time, Monday to Sunday)", () => {
  it("finds the Monday of the week", () => {
    expect(weekOf(new Date("2026-11-11T10:00:00Z"))).toBe("2026-11-09"); // Wednesday
    expect(weekOf(new Date("2026-11-09T00:30:00Z"))).toBe("2026-11-09"); // Monday just after midnight
    expect(weekOf(new Date("2026-11-15T23:30:00Z"))).toBe("2026-11-09"); // Sunday night (GMT in winter)
    // Summer time: 23:30 UTC on Sunday is already Monday 00:30 in Ireland.
    expect(weekOf(new Date("2026-06-14T23:30:00Z"))).toBe("2026-06-15");
  });
});

describe("study time", () => {
  const now = new Date("2026-11-11T12:00:00Z");
  const at = (iso: string, plusMin = 0) => new Date(Date.parse(iso) + plusMin * min);

  it("counts time between actions, stops at breaks over 5 minutes, and adds a minute after the last action", () => {
    const times = [
      // Monday: 0, 2, 4 min, then a break, then 30 min later two actions 1 min apart.
      at("2026-11-09T16:00:00Z"),
      at("2026-11-09T16:00:00Z", 2),
      at("2026-11-09T16:00:00Z", 4),
      at("2026-11-09T16:00:00Z", 34),
      at("2026-11-09T16:00:00Z", 35),
      // Last week: one lone action.
      at("2026-11-04T16:00:00Z"),
    ];
    const weeks = studyTimeByWeek(times, now);
    expect(weeks).toHaveLength(8);
    expect(weeks.at(-1)).toEqual({ week: "2026-11-09", minutes: 4 + 1 + 1 + 1 });
    expect(weeks.at(-2)).toEqual({ week: "2026-11-02", minutes: 1 });
    expect(weeks[0]).toEqual({ week: "2026-09-21", minutes: 0 });
  });

  it("formats minutes", () => {
    expect(formatMinutes(0)).toBe("0 min");
    expect(formatMinutes(45)).toBe("45 min");
    expect(formatMinutes(60)).toBe("1 h");
    expect(formatMinutes(85)).toBe("1 h 25 min");
  });
});

describe("needs help", () => {
  it("is a topic not passed after 2 or more attempts", () => {
    expect(needsHelp({ status: "quiz_pending", attempts: 2, bestScore: 60 }, 70)).toBe(true);
    expect(needsHelp({ status: "quiz_pending", attempts: 1, bestScore: 40 }, 70)).toBe(false);
    expect(needsHelp({ status: "passed", attempts: 3, bestScore: 80 }, 70)).toBe(false);
    expect(needsHelp({ status: "in_progress", attempts: 0, bestScore: null }, 70)).toBe(false);
  });
});

describe("the dashboard for one child", () => {
  it("lists active subjects and published topics with status, best and latest score, attempts and last activity", async () => {
    const db = testDb();
    const [, luca, sofia] = await createInitialAccounts(db, {
      parent: { displayName: "Angelo", password: "parent-pass-1", confirmPassword: "parent-pass-1" },
      students: [
        { displayName: "Luca", schoolYear: "3rd Year", secretKind: "pin", secret: "1234" },
        { displayName: "Sofia", schoolYear: "5th Year", secretKind: "pin", secret: "5678" },
      ],
    });
    const science = createSubject(db, luca.id, { name: "Science", cycle: "Junior Cycle", level: "Higher", notes: null });
    const maths = createSubject(db, luca.id, { name: "Maths", cycle: "Junior Cycle", level: "Higher", notes: null });
    const old = createSubject(db, luca.id, { name: "Art", cycle: "Junior Cycle", level: "Common", notes: null });
    const leaves = addTopic(db, science.id, { title: "Leaves", objectives: ["x"] });
    const cells = addTopic(db, science.id, { title: "Cells", objectives: ["y"] });
    const roots = addTopic(db, science.id, { title: "Roots", objectives: ["z"] });
    addTopic(db, old.id, { title: "Colour", objectives: ["c"] });
    publishTopics(db, science.id);
    publishTopics(db, old.id);
    addTopic(db, science.id, { title: "Draft topic", objectives: ["d"] }); // not published
    setSubjectArchived(db, old.id, true);
    createSubject(db, sofia.id, { name: "Biology", cycle: "Leaving Cert", level: "Higher", notes: null });

    const day = new Date("2026-11-10T15:00:00Z");
    markQuizPending(db, luca.id, leaves.id, day);
    recordQuizResult(db, luca.id, leaves.id, 55, 70, day);
    recordQuizResult(db, luca.id, leaves.id, 62, 70, day);
    for (const [attempt, percent] of [[1, 55], [2, 62]] as const) {
      db.insert(quizzes).values({ studentId: luca.id, topicId: leaves.id, attempt, status: "graded", percent, createdAt: day }).run();
    }
    markQuizPending(db, luca.id, cells.id, day);
    recordQuizResult(db, luca.id, cells.id, 90, 70, day);
    startTopic(db, luca.id, roots.id, day);

    const dash = studentDashboard(db, luca.id, 70);
    expect(dash.map((s) => s.name)).toEqual(["Maths", "Science"]);
    expect(dash[0]).toMatchObject({ topics: [], passed: 0 });
    const science_ = dash[1];
    expect(science_.passed).toBe(1);
    expect(science_.topics.map((t) => [t.title, t.status, t.bestScore, t.latestScore, t.attempts, t.needsHelp])).toEqual([
      ["Leaves", "quiz_pending", 62, 62, 2, true],
      ["Cells", "passed", 90, null, 1, false],
      ["Roots", "in_progress", null, null, 0, false],
    ]);
    expect(science_.topics[0].lastActivityAt).toEqual(day);
    expect(studentDashboard(db, sofia.id, 70).map((s) => s.name)).toEqual(["Biology"]);
    expect(maths.name).toBe("Maths");
  });

  it("counts study time from the child's own messages only", async () => {
    const db = testDb();
    const [, luca, sofia] = await createInitialAccounts(db, {
      parent: { displayName: "Angelo", password: "parent-pass-1", confirmPassword: "parent-pass-1" },
      students: [
        { displayName: "Luca", schoolYear: "3rd Year", secretKind: "pin", secret: "1234" },
        { displayName: "Sofia", schoolYear: "5th Year", secretKind: "pin", secret: "5678" },
      ],
    });
    const science = createSubject(db, luca.id, { name: "Science", cycle: "Junior Cycle", level: "Higher", notes: null });
    const leaves = addTopic(db, science.id, { title: "Leaves", objectives: ["x"] });
    publishTopics(db, science.id);
    appendMessage(db, luca.id, leaves.id, "user", "one");
    appendMessage(db, luca.id, leaves.id, "assistant", "two");
    const weeks = studentStudyTime(db, luca.id);
    expect(weeks.at(-1)!.minutes).toBeGreaterThanOrEqual(1);
    expect(studentStudyTime(db, sofia.id).every((w) => w.minutes === 0)).toBe(true);
  });
});
