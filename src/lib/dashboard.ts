import { and, asc, eq, gte, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { chatMessages, quizAnswers, quizzes, subjects, topicProgress, topics } from "@/db/schema";
import type { PathStatus } from "@/lib/progress";

/**
 * The parent's progress dashboard (S23): per child and subject, every published
 * topic with its status, scores, attempts and last activity; topics that need
 * help; and study time per week.
 */

/** Below the pass mark after this many marked attempts: the topic needs help. */
export const NEEDS_HELP_ATTEMPTS = 2;

export type DashboardTopic = {
  id: number;
  position: number;
  title: string;
  status: PathStatus;
  bestScore: number | null;
  latestScore: number | null;
  attempts: number;
  lastActivityAt: Date | null;
  needsHelp: boolean;
  /** The latest submitted attempt, for the parent's review page (S24). */
  latestQuizId: number | null;
};

export type DashboardSubject = {
  id: number;
  name: string;
  cycle: string;
  level: string;
  topics: DashboardTopic[];
  passed: number;
};

/** A topic needs help when it isn't passed after two or more marked attempts. */
export function needsHelp(t: { status: PathStatus; attempts: number; bestScore: number | null }, passMark: number): boolean {
  return t.status !== "passed" && t.attempts >= NEEDS_HELP_ATTEMPTS && (t.bestScore ?? 0) < passMark;
}

/** Every active subject of a student, with its published topics in order and the student's progress on each. */
export function studentDashboard(db: Db, studentId: number, passMark: number): DashboardSubject[] {
  const rows = db
    .select({
      subjectId: subjects.id,
      subjectName: subjects.name,
      cycle: subjects.cycle,
      level: subjects.level,
      topicId: topics.id,
      position: topics.position,
      title: topics.title,
      status: topicProgress.status,
      bestScore: topicProgress.bestScore,
      attempts: topicProgress.quizAttempts,
      lastActivityAt: topicProgress.lastActivityAt,
    })
    .from(subjects)
    .leftJoin(topics, and(eq(topics.subjectId, subjects.id), eq(topics.status, "published")))
    .leftJoin(topicProgress, and(eq(topicProgress.topicId, topics.id), eq(topicProgress.studentId, studentId)))
    .where(and(eq(subjects.studentId, studentId), isNull(subjects.archivedAt)))
    .orderBy(asc(subjects.name), asc(topics.position), asc(topics.id))
    .all();
  const latest = latestScores(db, studentId);
  const latestQuiz = latestSubmittedQuiz(db, studentId);

  const bySubject = new Map<number, DashboardSubject>();
  for (const r of rows) {
    let subject = bySubject.get(r.subjectId);
    if (!subject) {
      subject = { id: r.subjectId, name: r.subjectName, cycle: r.cycle, level: r.level, topics: [], passed: 0 };
      bySubject.set(r.subjectId, subject);
    }
    if (r.topicId === null || r.position === null || r.title === null) continue;
    const topic = {
      id: r.topicId,
      position: r.position,
      title: r.title,
      status: (r.status ?? "not_started") as PathStatus,
      bestScore: r.bestScore,
      latestScore: latest.get(r.topicId) ?? null,
      attempts: r.attempts ?? 0,
      lastActivityAt: r.lastActivityAt,
    };
    subject.topics.push({ ...topic, needsHelp: needsHelp(topic, passMark), latestQuizId: latestQuiz.get(r.topicId) ?? null });
    if (topic.status === "passed") subject.passed++;
  }
  return [...bySubject.values()];
}

/** The latest marked quiz score per topic. */
function latestScores(db: Db, studentId: number): Map<number, number> {
  const rows = db
    .select({ topicId: quizzes.topicId, percent: quizzes.percent })
    .from(quizzes)
    .where(and(eq(quizzes.studentId, studentId), eq(quizzes.status, "graded")))
    .orderBy(asc(quizzes.attempt), asc(quizzes.id))
    .all();
  const out = new Map<number, number>();
  for (const r of rows) if (r.percent !== null) out.set(r.topicId, r.percent);
  return out;
}

/** The latest submitted or marked attempt per topic. */
function latestSubmittedQuiz(db: Db, studentId: number): Map<number, number> {
  const rows = db
    .select({ id: quizzes.id, topicId: quizzes.topicId, status: quizzes.status })
    .from(quizzes)
    .where(eq(quizzes.studentId, studentId))
    .orderBy(asc(quizzes.attempt), asc(quizzes.id))
    .all();
  const out = new Map<number, number>();
  for (const r of rows) if (r.status === "graded" || r.status === "submitted") out.set(r.topicId, r.id);
  return out;
}

// ---------------------------------------------------------------- study time

/** A gap longer than this between two actions counts as a break, not study. */
export const IDLE_MS = 5 * 60 * 1000;
/** Time credited for the last action before a break (reading the reply, thinking). */
export const TAIL_MS = 60 * 1000;
export const WEEKS_SHOWN = 8;

const dublinParts = new Intl.DateTimeFormat("en-IE", {
  timeZone: "Europe/Dublin",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  weekday: "short",
});
const WEEKDAY = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** The Monday (YYYY-MM-DD, Irish time) of the week a moment falls in. */
export function weekOf(date: Date): string {
  const parts = Object.fromEntries(dublinParts.formatToParts(date).map((p) => [p.type, p.value]));
  const day = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day));
  const monday = new Date(day - WEEKDAY.indexOf(parts.weekday) * 86_400_000);
  return monday.toISOString().slice(0, 10);
}

export type StudyWeek = { week: string; minutes: number };

/**
 * Study time per week from activity timestamps (messages and quiz answers):
 * the time between consecutive actions counts as study unless it is a break
 * (longer than 5 minutes), plus one minute for the last action before a break.
 * The last `weeks` weeks up to `now`, oldest first, including empty weeks.
 */
export function studyTimeByWeek(times: Date[], now: Date, weeks = WEEKS_SHOWN): StudyWeek[] {
  const sorted = times.map((t) => t.getTime()).sort((a, b) => a - b);
  const ms = new Map<string, number>();
  const add = (at: number, amount: number) => {
    const key = weekOf(new Date(at));
    ms.set(key, (ms.get(key) ?? 0) + amount);
  };
  for (let i = 0; i < sorted.length; i++) {
    const gap = i + 1 < sorted.length ? sorted[i + 1] - sorted[i] : Infinity;
    add(sorted[i], gap <= IDLE_MS ? gap : TAIL_MS);
  }
  const out: StudyWeek[] = [];
  const thisWeek = weekOf(now);
  for (let i = weeks - 1; i >= 0; i--) {
    const week = new Date(Date.parse(`${thisWeek}T12:00:00Z`) - i * 7 * 86_400_000).toISOString().slice(0, 10);
    out.push({ week, minutes: Math.round((ms.get(week) ?? 0) / 60_000) });
  }
  return out;
}

/** Activity timestamps of a student since a date: their messages, the tutor's replies and saved quiz answers. */
export function activityTimes(db: Db, studentId: number, since: Date): Date[] {
  const messages = db
    .select({ at: chatMessages.createdAt })
    .from(chatMessages)
    .where(and(eq(chatMessages.studentId, studentId), eq(chatMessages.hidden, false), gte(chatMessages.createdAt, since)))
    .all();
  const answers = db
    .select({ at: quizAnswers.updatedAt })
    .from(quizAnswers)
    .innerJoin(quizzes, eq(quizzes.id, quizAnswers.quizId))
    .where(and(eq(quizzes.studentId, studentId), gte(quizAnswers.updatedAt, since)))
    .all();
  return [...messages, ...answers].map((r) => r.at);
}

/** Study time per week for the dashboard (the last eight weeks). */
export function studentStudyTime(db: Db, studentId: number, now: Date = new Date()): StudyWeek[] {
  const since = new Date(Date.parse(`${weekOf(now)}T00:00:00Z`) - (WEEKS_SHOWN * 7 + 1) * 86_400_000);
  return studyTimeByWeek(activityTimes(db, studentId, since), now);
}

/** "1 h 25 min", "40 min", "0 min". */
export function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
