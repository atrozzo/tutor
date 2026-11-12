import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { subjects, topicProgress, topics, type ProgressStatus, type TopicProgress } from "@/db/schema";

/** Everything a student can see is limited to published topics of their own active subjects. */
function visibleTopicWhere(studentId: number) {
  return and(eq(subjects.studentId, studentId), isNull(subjects.archivedAt), eq(topics.status, "published"));
}

export class ProgressError extends Error {
  override name = "ProgressError";
}

export type PathStatus = ProgressStatus | "not_started";

export const STATUS_LABEL: Record<PathStatus, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  quiz_pending: "Quiz pending",
  passed: "Passed",
};

// ---------------------------------------------------------------- reads

/** One of the student's own active subjects, or undefined. */
export function getStudentSubject(db: Db, studentId: number, subjectId: number) {
  return db
    .select({ id: subjects.id, name: subjects.name, cycle: subjects.cycle, level: subjects.level })
    .from(subjects)
    .where(and(eq(subjects.id, subjectId), eq(subjects.studentId, studentId), isNull(subjects.archivedAt)))
    .get();
}

/** A topic the student is allowed to see, with its subject and the student's progress. */
export function getStudentTopic(db: Db, studentId: number, topicId: number) {
  const row = db
    .select({
      id: topics.id,
      title: topics.title,
      objectives: topics.objectives,
      position: topics.position,
      subjectId: subjects.id,
      subjectName: subjects.name,
      status: topicProgress.status,
      bestScore: topicProgress.bestScore,
    })
    .from(topics)
    .innerJoin(subjects, eq(subjects.id, topics.subjectId))
    .leftJoin(topicProgress, and(eq(topicProgress.topicId, topics.id), eq(topicProgress.studentId, studentId)))
    .where(and(eq(topics.id, topicId), visibleTopicWhere(studentId)))
    .get();
  if (!row) return undefined;
  return { ...row, status: (row.status ?? "not_started") as PathStatus };
}

export type PathTopic = {
  id: number;
  position: number;
  title: string;
  status: PathStatus;
  bestScore: number | null;
};

/** The ordered learning path of one of the student's subjects. */
export function learningPath(db: Db, studentId: number, subjectId: number): PathTopic[] {
  const rows = db
    .select({
      id: topics.id,
      position: topics.position,
      title: topics.title,
      status: topicProgress.status,
      bestScore: topicProgress.bestScore,
    })
    .from(topics)
    .innerJoin(subjects, eq(subjects.id, topics.subjectId))
    .leftJoin(topicProgress, and(eq(topicProgress.topicId, topics.id), eq(topicProgress.studentId, studentId)))
    .where(and(eq(topics.subjectId, subjectId), visibleTopicWhere(studentId)))
    .orderBy(asc(topics.position), asc(topics.id))
    .all();
  return rows.map((r) => ({ ...r, status: r.status ?? "not_started" }));
}

/** Per subject: published topics and how many are passed (for the home page cards). */
export function subjectSummaries(db: Db, studentId: number): Map<number, { total: number; passed: number }> {
  const rows = db
    .select({
      subjectId: topics.subjectId,
      total: sql<number>`count(*)`,
      passed: sql<number>`sum(case when ${topicProgress.status} = 'passed' then 1 else 0 end)`,
    })
    .from(topics)
    .innerJoin(subjects, eq(subjects.id, topics.subjectId))
    .leftJoin(topicProgress, and(eq(topicProgress.topicId, topics.id), eq(topicProgress.studentId, studentId)))
    .where(visibleTopicWhere(studentId))
    .groupBy(topics.subjectId)
    .all();
  return new Map(rows.map((r) => [r.subjectId, { total: Number(r.total), passed: Number(r.passed ?? 0) }]));
}

/** Where "Continue" goes: the most recently active topic that isn't passed yet. */
export function continueTarget(db: Db, studentId: number) {
  return db
    .select({ topicId: topics.id, title: topics.title, subjectName: subjects.name, status: topicProgress.status })
    .from(topicProgress)
    .innerJoin(topics, eq(topics.id, topicProgress.topicId))
    .innerJoin(subjects, eq(subjects.id, topics.subjectId))
    .where(
      and(
        eq(topicProgress.studentId, studentId),
        inArray(topicProgress.status, ["in_progress", "quiz_pending"]),
        visibleTopicWhere(studentId),
      ),
    )
    .orderBy(desc(topicProgress.lastActivityAt))
    .get();
}

// ---------------------------------------------------------------- writes

function getProgress(db: Db, studentId: number, topicId: number): TopicProgress | undefined {
  return db
    .select()
    .from(topicProgress)
    .where(and(eq(topicProgress.studentId, studentId), eq(topicProgress.topicId, topicId)))
    .get();
}

function requireVisible(db: Db, studentId: number, topicId: number) {
  if (!getStudentTopic(db, studentId, topicId)) throw new ProgressError("Topic not found.");
}

/** The student opens a topic: starts it the first time, otherwise records the activity. */
export function startTopic(db: Db, studentId: number, topicId: number, now: Date = new Date()): TopicProgress {
  requireVisible(db, studentId, topicId);
  return db
    .insert(topicProgress)
    .values({ studentId, topicId, status: "in_progress", startedAt: now, lastActivityAt: now })
    .onConflictDoUpdate({ target: [topicProgress.studentId, topicProgress.topicId], set: { lastActivityAt: now } })
    .returning()
    .get();
}

/** The lesson has covered the topic: the quiz is next (a passed topic stays passed). */
export function markQuizPending(db: Db, studentId: number, topicId: number, now: Date = new Date()): TopicProgress {
  const current = getProgress(db, studentId, topicId) ?? startTopic(db, studentId, topicId, now);
  const status: ProgressStatus = current.status === "passed" ? "passed" : "quiz_pending";
  return db
    .update(topicProgress)
    .set({ status, lastActivityAt: now })
    .where(and(eq(topicProgress.studentId, studentId), eq(topicProgress.topicId, topicId)))
    .returning()
    .get();
}

/**
 * Record a quiz score (percent). Keeps the best score; reaching the pass mark
 * passes the topic, and a later lower score never un-passes it.
 */
export function recordQuizResult(
  db: Db,
  studentId: number,
  topicId: number,
  scorePercent: number,
  passMark: number,
  now: Date = new Date(),
): TopicProgress {
  if (!Number.isFinite(scorePercent) || scorePercent < 0 || scorePercent > 100) {
    throw new ProgressError("Score must be between 0 and 100.");
  }
  const score = Math.round(scorePercent);
  const current = getProgress(db, studentId, topicId) ?? startTopic(db, studentId, topicId, now);
  const passedNow = score >= passMark;
  const status: ProgressStatus = current.status === "passed" || passedNow ? "passed" : "quiz_pending";
  return db
    .update(topicProgress)
    .set({
      status,
      bestScore: Math.max(current.bestScore ?? 0, score),
      quizAttempts: current.quizAttempts + 1,
      lastActivityAt: now,
      passedAt: current.passedAt ?? (passedNow ? now : null),
    })
    .where(and(eq(topicProgress.studentId, studentId), eq(topicProgress.topicId, topicId)))
    .returning()
    .get();
}
