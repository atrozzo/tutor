import { and, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { chatMessages, subjects, topics, users, type GuardVerdict } from "@/db/schema";

/** Verdicts the parent is told about. */
export const FLAGGED_VERDICTS: Exclude<GuardVerdict, "on_topic">[] = ["off_topic", "unsafe", "wellbeing"];
export type FlaggedVerdict = (typeof FLAGGED_VERDICTS)[number];

export const VERDICT_LABEL: Record<FlaggedVerdict, string> = {
  wellbeing: "Well-being",
  unsafe: "Unsafe",
  off_topic: "Off-topic",
};

export type FlaggedMessage = {
  id: number;
  studentId: number;
  studentName: string;
  subjectName: string;
  topicId: number;
  topicTitle: string;
  content: string;
  verdict: FlaggedVerdict;
  reason: string | null;
  createdAt: Date;
  acknowledgedAt: Date | null;
};

/**
 * The log of off-topic (S13), unsafe and well-being (S14) messages for the parent
 * (S25): every checked student message with a flagged verdict, newest first.
 * The verdict and reason are stored on the message itself (S12).
 */
export function listFlaggedMessages(
  db: Db,
  filter: { studentId?: number; verdicts?: GuardVerdict[]; since?: Date; limit?: number; unacknowledged?: boolean } = {},
): FlaggedMessage[] {
  const rows = db
    .select({
      id: chatMessages.id,
      studentId: users.id,
      studentName: users.displayName,
      subjectName: subjects.name,
      topicId: topics.id,
      topicTitle: topics.title,
      content: chatMessages.content,
      verdict: chatMessages.guardVerdict,
      reason: chatMessages.guardReason,
      createdAt: chatMessages.createdAt,
      acknowledgedAt: chatMessages.acknowledgedAt,
    })
    .from(chatMessages)
    .innerJoin(users, eq(users.id, chatMessages.studentId))
    .innerJoin(topics, eq(topics.id, chatMessages.topicId))
    .innerJoin(subjects, eq(subjects.id, topics.subjectId))
    .where(
      and(
        eq(chatMessages.role, "user"),
        inArray(chatMessages.guardVerdict, filter.verdicts ?? FLAGGED_VERDICTS),
        filter.studentId ? eq(chatMessages.studentId, filter.studentId) : undefined,
        filter.since ? gte(chatMessages.createdAt, filter.since) : undefined,
        filter.unacknowledged ? isNull(chatMessages.acknowledgedAt) : undefined,
      ),
    )
    .orderBy(desc(chatMessages.id))
    .limit(filter.limit ?? 200)
    .all();
  return rows.map((r) => ({ ...r, verdict: r.verdict as FlaggedVerdict }));
}

/** Well-being flags the parent hasn't acknowledged yet: shown at the top of the parent area until they are. */
export function unacknowledgedWellbeing(db: Db, studentId?: number): FlaggedMessage[] {
  return listFlaggedMessages(db, { verdicts: ["wellbeing"], unacknowledged: true, studentId });
}

/** Mark a flagged message as seen by the parent. Returns false if it isn't a flagged message. */
export function acknowledgeFlag(db: Db, messageId: number, now: Date = new Date()): boolean {
  const res = db
    .update(chatMessages)
    .set({ acknowledgedAt: now })
    .where(
      and(
        eq(chatMessages.id, messageId),
        eq(chatMessages.role, "user"),
        inArray(chatMessages.guardVerdict, FLAGGED_VERDICTS),
        isNull(chatMessages.acknowledgedAt),
      ),
    )
    .run();
  return res.changes > 0;
}

/** How many flagged messages of each kind, per child (for the filter chips). */
export function flagCounts(db: Db, studentId?: number): Record<FlaggedVerdict, number> {
  const rows = db
    .select({ verdict: chatMessages.guardVerdict, n: sql<number>`count(*)` })
    .from(chatMessages)
    .where(
      and(
        eq(chatMessages.role, "user"),
        inArray(chatMessages.guardVerdict, FLAGGED_VERDICTS),
        studentId ? eq(chatMessages.studentId, studentId) : undefined,
      ),
    )
    .groupBy(chatMessages.guardVerdict)
    .all();
  const out: Record<FlaggedVerdict, number> = { wellbeing: 0, unsafe: 0, off_topic: 0 };
  for (const r of rows) out[r.verdict as FlaggedVerdict] = Number(r.n);
  return out;
}
