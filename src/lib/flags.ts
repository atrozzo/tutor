import { and, desc, eq, gte, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { chatMessages, subjects, topics, users, type GuardVerdict } from "@/db/schema";

/** Verdicts the parent is told about. */
export const FLAGGED_VERDICTS: Exclude<GuardVerdict, "on_topic">[] = ["off_topic", "unsafe", "wellbeing"];

export type FlaggedMessage = {
  id: number;
  studentId: number;
  studentName: string;
  subjectName: string;
  topicTitle: string;
  content: string;
  verdict: GuardVerdict;
  reason: string | null;
  createdAt: Date;
};

/**
 * The log of off-topic (S13), unsafe and well-being (S14) messages for the parent
 * dashboard (S25): every checked student message with a non-on-topic verdict,
 * newest first. The verdict and reason are stored on the message itself (S12).
 */
export function listFlaggedMessages(
  db: Db,
  filter: { studentId?: number; verdicts?: GuardVerdict[]; since?: Date; limit?: number } = {},
): FlaggedMessage[] {
  const rows = db
    .select({
      id: chatMessages.id,
      studentId: users.id,
      studentName: users.displayName,
      subjectName: subjects.name,
      topicTitle: topics.title,
      content: chatMessages.content,
      verdict: chatMessages.guardVerdict,
      reason: chatMessages.guardReason,
      createdAt: chatMessages.createdAt,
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
      ),
    )
    .orderBy(desc(chatMessages.id))
    .limit(filter.limit ?? 200)
    .all();
  return rows.map((r) => ({ ...r, verdict: r.verdict! }));
}
