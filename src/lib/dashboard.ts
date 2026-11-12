import { and, asc, eq, gte, inArray, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { chatMessages, quizAnswers, quizQuestions, quizzes, subjects, topicProgress, topics } from "@/db/schema";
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

// ---------------------------------------------------------------- weekly summary (S33)

const DAY_MS = 86_400_000;

/** The week (Monday, Irish time) `week` names (YYYY-MM-DD), or the current week; never in the future. */
export function resolveWeek(week: string | undefined, now: Date): string {
  const current = weekOf(now);
  if (!week || !/^\d{4}-\d{2}-\d{2}$/.test(week) || Number.isNaN(Date.parse(`${week}T12:00:00Z`))) return current;
  const monday = weekOf(new Date(`${week}T12:00:00Z`));
  return monday > current ? current : monday;
}

/** The moments a Monday-to-Sunday Irish week starts and ends (end exclusive). */
export function weekBounds(week: string): { start: Date; end: Date } {
  // Irish midnight: 00:00 GMT in winter, 23:00 UTC the day before in summer.
  const at = (day: string) => {
    for (const offset of [0, 1]) {
      const d = new Date(Date.parse(`${day}T00:00:00Z`) - offset * 3_600_000);
      if (weekOf(d) === weekOf(new Date(`${day}T12:00:00Z`)) && weekOf(new Date(d.getTime() - 1)) !== weekOf(d)) return d;
    }
    return new Date(`${day}T00:00:00Z`);
  };
  const next = new Date(Date.parse(`${week}T12:00:00Z`) + 7 * DAY_MS).toISOString().slice(0, 10);
  return { start: at(week), end: at(next) };
}

export type WeeklySummary = {
  week: string;
  minutes: number;
  previousMinutes: number;
  topicsPassed: { title: string; subjectName: string }[];
  quizzesMarked: number;
  averageScore: number | null;
};

/** One child's week: time studied (and the week before), topics passed, quizzes marked and their average. */
export function weeklySummary(db: Db, studentId: number, week: string): WeeklySummary {
  const { start, end } = weekBounds(week);
  const previous = new Date(Date.parse(`${week}T12:00:00Z`) - 7 * DAY_MS).toISOString().slice(0, 10);
  const times = activityTimes(db, studentId, new Date(weekBounds(previous).start.getTime()));
  // The two weeks up to and including this one (the last moment of the week, not the next Monday).
  const byWeek = new Map(studyTimeByWeek(times.filter((t) => t < end), new Date(end.getTime() - 1), 2).map((w) => [w.week, w.minutes]));

  const passed = db
    .select({ title: topics.title, subjectName: subjects.name, passedAt: topicProgress.passedAt })
    .from(topicProgress)
    .innerJoin(topics, eq(topics.id, topicProgress.topicId))
    .innerJoin(subjects, eq(subjects.id, topics.subjectId))
    .where(and(eq(topicProgress.studentId, studentId), gte(topicProgress.passedAt, start)))
    .all()
    .filter((r) => r.passedAt! < end)
    .map(({ title, subjectName }) => ({ title, subjectName }));

  const marked = db
    .select({ percent: quizzes.percent, gradedAt: quizzes.gradedAt })
    .from(quizzes)
    .where(and(eq(quizzes.studentId, studentId), eq(quizzes.status, "graded"), gte(quizzes.gradedAt, start)))
    .all()
    .filter((q) => q.gradedAt! < end && q.percent !== null);
  const averageScore = marked.length ? Math.round(marked.reduce((s, q) => s + q.percent!, 0) / marked.length) : null;

  return {
    week,
    minutes: byWeek.get(week) ?? 0,
    previousMinutes: byWeek.get(previous) ?? 0,
    topicsPassed: passed,
    quizzesMarked: marked.length,
    averageScore,
  };
}

export type WeakArea = {
  topicId: number;
  topicTitle: string;
  subjectName: string;
  objective: string;
  percent: number;
  marks: number;
  maxMarks: number;
  quizId: number;
};

/**
 * The objectives a child scored lowest on (S33), from each topic's latest marked
 * quiz, so a topic improved by a retake drops off. Only objectives below full
 * marks, lowest first.
 */
export function weakAreas(db: Db, studentId: number, limit = 5): WeakArea[] {
  const latest = new Map<number, number>();
  for (const q of db
    .select({ id: quizzes.id, topicId: quizzes.topicId })
    .from(quizzes)
    .innerJoin(topics, eq(topics.id, quizzes.topicId))
    .innerJoin(subjects, eq(subjects.id, topics.subjectId))
    .where(and(eq(quizzes.studentId, studentId), eq(quizzes.status, "graded"), isNull(subjects.archivedAt)))
    .orderBy(asc(quizzes.attempt), asc(quizzes.id))
    .all()) {
    latest.set(q.topicId, q.id);
  }
  if (latest.size === 0) return [];

  const rows = db
    .select({
      quizId: quizQuestions.quizId,
      objectiveIndex: quizQuestions.objectiveIndex,
      maxMarks: quizQuestions.maxMarks,
      score: quizAnswers.score,
      topicId: topics.id,
      topicTitle: topics.title,
      objectives: topics.objectives,
      subjectName: subjects.name,
    })
    .from(quizQuestions)
    .innerJoin(quizzes, eq(quizzes.id, quizQuestions.quizId))
    .innerJoin(topics, eq(topics.id, quizzes.topicId))
    .innerJoin(subjects, eq(subjects.id, topics.subjectId))
    .leftJoin(quizAnswers, eq(quizAnswers.questionId, quizQuestions.id))
    .where(inArray(quizQuestions.quizId, [...latest.values()]))
    .all();

  const byObjective = new Map<string, WeakArea>();
  for (const r of rows) {
    const key = `${r.topicId}:${r.objectiveIndex}`;
    const area = byObjective.get(key) ?? {
      topicId: r.topicId,
      topicTitle: r.topicTitle,
      subjectName: r.subjectName,
      objective: r.objectives[r.objectiveIndex] ?? `Objective ${r.objectiveIndex + 1}`,
      percent: 0,
      marks: 0,
      maxMarks: 0,
      quizId: r.quizId,
    };
    area.marks += r.score ?? 0;
    area.maxMarks += r.maxMarks;
    byObjective.set(key, area);
  }
  return [...byObjective.values()]
    .map((a) => ({ ...a, percent: a.maxMarks ? Math.round((a.marks / a.maxMarks) * 100) : 0 }))
    .filter((a) => a.marks < a.maxMarks)
    .sort((a, b) => a.percent - b.percent || a.subjectName.localeCompare(b.subjectName))
    .slice(0, limit);
}
