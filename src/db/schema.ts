import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
import {
  CHAT_ROLES,
  DOCUMENT_KINDS,
  EXTRACTION_STATUSES,
  GUARD_VERDICTS,
  PROGRESS_STATUSES,
  QUESTION_KINDS,
  QUIZ_STATUSES,
  SECRET_KINDS,
  SUBJECT_CYCLES,
  SUBJECT_LEVELS,
  VOICE_MODES,
  TOPIC_GEN_STATUSES,
  TOPIC_STATUSES,
  USER_ROLES,
} from "./enums";

export * from "./enums";

/**
 * Key/value application settings (e.g. cost cap overrides set from the admin UI).
 */
export const appSettings = sqliteTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});


/** People who can sign in: one parent (admin) and the students. */
export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  role: text("role", { enum: USER_ROLES }).notNull(),
  displayName: text("display_name").notNull().unique(),
  /** School year for students, e.g. "Year 9"; null for the parent. */
  schoolYear: text("school_year"),
  /** Whether the user signs in with a password or a numeric PIN. */
  secretKind: text("secret_kind", { enum: SECRET_KINDS }).notNull(),
  /** scrypt hash of the password/PIN, never the secret itself. */
  secretHash: text("secret_hash").notNull(),
  failedAttempts: integer("failed_attempts").notNull().default(0),
  lockedUntil: integer("locked_until", { mode: "timestamp" }),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

/**
 * Server-side sessions. The browser holds a random token in an httpOnly cookie;
 * only its SHA-256 hash is stored here, so a leaked database can't be used to log in.
 */
export const sessions = sqliteTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export type User = typeof users.$inferSelect;

/** A subject a parent sets up for one student (e.g. "Maths", GCSE, Higher). */
export const subjects = sqliteTable(
  "subjects",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    studentId: integer("student_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    cycle: text("cycle", { enum: SUBJECT_CYCLES }).notNull(),
    level: text("level", { enum: SUBJECT_LEVELS }).notNull(),
    /** Optional guidance passed to the tutor (e.g. "focus on exam technique"). */
    notes: text("notes"),
    /** Archived subjects are hidden from the student but kept with their history. */
    archivedAt: integer("archived_at", { mode: "timestamp" }),
    /** AI topic breakdown state (S06). */
    topicGenStatus: text("topic_gen_status", { enum: TOPIC_GEN_STATUSES }).notNull().default("idle"),
    topicGenError: text("topic_gen_error"),
    topicsGeneratedAt: integer("topics_generated_at", { mode: "timestamp" }),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => [index("subjects_student_idx").on(t.studentId)],
);

export type Subject = typeof subjects.$inferSelect;

/** An uploaded program/study file for one subject. The file itself lives under DATA_DIR/uploads. */
export const documents = sqliteTable(
  "documents",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    subjectId: integer("subject_id")
      .notNull()
      .references(() => subjects.id, { onDelete: "cascade" }),
    /** Name shown to the parent (as uploaded, cleaned up). Never used as a path. */
    originalName: text("original_name").notNull(),
    /** Random file name on disk, relative to the uploads folder: "<subjectId>/<uuid>.<ext>". */
    storagePath: text("storage_path").notNull().unique(),
    kind: text("kind", { enum: DOCUMENT_KINDS }).notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    /** SHA-256 of the content, to spot the same file uploaded twice. */
    sha256: text("sha256").notNull(),
    /** Text extraction: pending → done | needs_ocr (little or no text) | failed. */
    extractionStatus: text("extraction_status", { enum: EXTRACTION_STATUSES }).notNull().default("pending"),
    pageCount: integer("page_count"),
    charCount: integer("char_count"),
    extractionError: text("extraction_error"),
    extractedAt: integer("extracted_at", { mode: "timestamp" }),
    /** When the AI transcribed this scan or photo (S29); the parent can still edit the text. */
    transcribedAt: integer("transcribed_at", { mode: "timestamp" }),
    uploadedAt: integer("uploaded_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => [index("documents_subject_idx").on(t.subjectId)],
);

export type DocumentRow = typeof documents.$inferSelect;

/**
 * Extracted plain text, one row per document. Kept apart from `documents` so
 * listing files never loads megabytes of text. Deleted with its document.
 */
export const documentTexts = sqliteTable("document_texts", {
  documentId: integer("document_id")
    .primaryKey()
    .references(() => documents.id, { onDelete: "cascade" }),
  text: text("text").notNull(),
});

/** Where a topic's material comes from: a range of numbered text blocks in one document. */
export type TopicSourceRef = { documentId: number; fromBlock: number; toBlock: number };

/**
 * A study section of a subject. Each gets its own quiz (S15). Students see only
 * published topics; archived ones are hidden but kept, with any progress.
 */
export const topics = sqliteTable(
  "topics",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    subjectId: integer("subject_id")
      .notNull()
      .references(() => subjects.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    title: text("title").notNull(),
    objectives: text("objectives", { mode: "json" }).$type<string[]>().notNull(),
    sourceRefs: text("source_refs", { mode: "json" }).$type<TopicSourceRef[]>().notNull(),
    /** The material for this topic, cut from the documents; the tutor teaches from it. */
    sourceText: text("source_text").notNull(),
    /** The curriculum catalogue entry this topic was added from, e.g. "maths-gcse/quadratic-equations"; null otherwise. */
    catalogueRef: text("catalogue_ref"),
    status: text("status", { enum: TOPIC_STATUSES }).notNull().default("draft"),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
    publishedAt: integer("published_at", { mode: "timestamp" }),
  },
  (t) => [index("topics_subject_idx").on(t.subjectId, t.status, t.position)],
);

export type Topic = typeof topics.$inferSelect;

/** One row per Claude API call: model, tokens, cost, student and feature (S27). */
export const aiUsage = sqliteTable("ai_usage", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  feature: text("feature").notNull(),
  model: text("model").notNull(),
  inputTokens: integer("input_tokens").notNull(),
  outputTokens: integer("output_tokens").notNull(),
  cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
  cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
  /** Cost of the call in euro, from the price table when it was made (S27). */
  costEur: real("cost_eur").notNull().default(0),
  subjectId: integer("subject_id"),
  studentId: integer("student_id"),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

/**
 * One student's progress on one topic. Written by the lesson (S09) and the quiz
 * (S15); read by the learning path (S07) and the parent dashboard (S23).
 * Rows survive the topic being archived, so progress is never lost.
 */
export const topicProgress = sqliteTable(
  "topic_progress",
  {
    studentId: integer("student_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    topicId: integer("topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
    status: text("status", { enum: PROGRESS_STATUSES }).notNull(),
    /** Best quiz score in percent (0-100), null until a quiz is taken. */
    bestScore: integer("best_score"),
    quizAttempts: integer("quiz_attempts").notNull().default(0),
    startedAt: integer("started_at", { mode: "timestamp" }).notNull(),
    lastActivityAt: integer("last_activity_at", { mode: "timestamp" }).notNull(),
    passedAt: integer("passed_at", { mode: "timestamp" }),
  },
  (t) => [primaryKey({ columns: [t.studentId, t.topicId] }), index("progress_activity_idx").on(t.studentId, t.lastActivityAt)],
);

export type TopicProgress = typeof topicProgress.$inferSelect;

/**
 * A study session within a topic's conversation (S11). The tutor sees only the
 * open session's messages, plus the summaries of the student's earlier sessions.
 */
export const chatSessions = sqliteTable(
  "chat_sessions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    studentId: integer("student_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    topicId: integer("topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
    startedAt: integer("started_at", { mode: "timestamp" }).notNull(),
    /** Null while the session is open; set when it is summarised and closed. */
    endedAt: integer("ended_at", { mode: "timestamp" }),
    summary: text("summary"),
  },
  (t) => [index("chat_sessions_student_topic_idx").on(t.studentId, t.topicId, t.id)],
);

export type ChatSession = typeof chatSessions.$inferSelect;

/**
 * The tutor conversation for one student and topic. Text only and append-only:
 * replaying plain text (no thinking blocks) keeps every request valid under the
 * API's history check and lets the prompt cache reuse the earlier turns.
 */
export const chatMessages = sqliteTable(
  "chat_messages",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    studentId: integer("student_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    topicId: integer("topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
    /** Null only for messages written before sessions existed (backfilled by migration 0009). */
    sessionId: integer("session_id").references(() => chatSessions.id, { onDelete: "cascade" }),
    role: text("role", { enum: CHAT_ROLES }).notNull(),
    content: text("content").notNull(),
    /** Kept in the history the tutor sees but not shown to the student (e.g. the lesson kick-off). */
    hidden: integer("hidden", { mode: "boolean" }).notNull().default(false),
    /** A reply written by the app (e.g. the off-topic redirect), not by the tutor model (S13). */
    fromApp: integer("from_app", { mode: "boolean" }).notNull().default(false),
    /** The on-topic check of a student message (S12); null until checked. */
    guardVerdict: text("guard_verdict", { enum: GUARD_VERDICTS }),
    guardReason: text("guard_reason"),
    /** How long the check took, in milliseconds (target: under 1 s on average). */
    guardMs: integer("guard_ms"),
    /** When the parent acknowledged a flagged message (S25); well-being flags stay highlighted until then. */
    acknowledgedAt: integer("acknowledged_at", { mode: "timestamp" }),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => [index("chat_student_topic_idx").on(t.studentId, t.topicId, t.id)],
);

export type ChatMessage = typeof chatMessages.$inferSelect;

/**
 * An end-of-topic quiz (S15): one row per attempt. Questions, answer keys and
 * rubrics are generated together and stored; the student never sees the keys
 * before submitting.
 */
export const quizzes = sqliteTable(
  "quizzes",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    studentId: integer("student_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    topicId: integer("topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
    /** 1 for the first quiz on this topic, 2 for the first retake, ... */
    attempt: integer("attempt").notNull(),
    status: text("status", { enum: QUIZ_STATUSES }).notNull(),
    /** Why generation failed, for the student (status "failed"). */
    error: text("error"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    readyAt: integer("ready_at", { mode: "timestamp" }),
    /** When the student submitted their answers (S16); answers are locked from then on. */
    submittedAt: integer("submitted_at", { mode: "timestamp" }),
    /** Marks scored and available, and the percentage (S17); set when graded. */
    score: integer("score"),
    maxScore: integer("max_score"),
    percent: integer("percent"),
    passed: integer("passed", { mode: "boolean" }),
    gradedAt: integer("graded_at", { mode: "timestamp" }),
    /** Why marking the open answers failed (the student can try again). */
    gradeError: text("grade_error"),
    /** When the student opened "Review my mistakes" with the tutor (S18); a retake needs it if they didn't pass. */
    reviewedAt: integer("reviewed_at", { mode: "timestamp" }),
  },
  (t) => [index("quizzes_student_topic_idx").on(t.studentId, t.topicId)],
);

export type Quiz = typeof quizzes.$inferSelect;

/** One question of a quiz, with its answer key and marking rubric. */
export const quizQuestions = sqliteTable(
  "quiz_questions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    quizId: integer("quiz_id")
      .notNull()
      .references(() => quizzes.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    kind: text("kind", { enum: QUESTION_KINDS }).notNull(),
    /** Index into the topic's objectives (0-based) this question tests. */
    objectiveIndex: integer("objective_index").notNull(),
    prompt: text("prompt").notNull(),
    /** Multiple choice only: the options shown, in order. */
    options: text("options", { mode: "json" }).$type<string[]>(),
    /** Multiple choice only: index of the right option. Never sent to the student before submission. */
    correctOption: integer("correct_option"),
    /** A model answer (open questions) or a one-line explanation (multiple choice). Never sent before submission. */
    modelAnswer: text("model_answer").notNull(),
    /** What earns marks (open questions). Never sent before submission. */
    rubric: text("rubric", { mode: "json" }).$type<{ criterion: string; marks: number }[]>().notNull(),
    maxMarks: integer("max_marks").notNull(),
  },
  (t) => [index("quiz_questions_quiz_idx").on(t.quizId, t.position)],
);

export type QuizQuestion = typeof quizQuestions.$inferSelect;

/**
 * A student's answer to one quiz question (S16), saved as they go so it survives
 * a reload. Scores and feedback are added in S17.
 */
export const quizAnswers = sqliteTable("quiz_answers", {
  questionId: integer("question_id")
    .primaryKey()
    .references(() => quizQuestions.id, { onDelete: "cascade" }),
  quizId: integer("quiz_id")
    .notNull()
    .references(() => quizzes.id, { onDelete: "cascade" }),
  /** Multiple choice: index of the chosen option. */
  selectedOption: integer("selected_option"),
  /** Short answer / worked problem: the student's text. */
  text: text("text"),
  /** Worked problem answered with a photo (S32): the photo, relative to the uploads folder. `text` is its transcription. */
  photoPath: text("photo_path"),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  /** Marks for this answer (S17): multiple choice on submission, open answers once marked. */
  score: integer("score"),
  /** One or two lines of feedback for the student (S17). */
  feedback: text("feedback"),
  /** The mark the AI (or the multiple-choice check) gave, kept once the parent changes `score` (S24). */
  aiScore: integer("ai_score"),
  /** The parent's note on their latest change to this mark (S24), shown to the student. */
  parentNote: text("parent_note"),
});

export type QuizAnswer = typeof quizAnswers.$inferSelect;

/** Each student's voice settings (S22), remembered across devices. No row means the defaults. */
export const studentSettings = sqliteTable("student_settings", {
  studentId: integer("student_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  voiceMode: text("voice_mode", { enum: VOICE_MODES }).notNull().default("voice"),
  /** The chosen voice's URI; it only applies on devices that have that voice. */
  voiceURI: text("voice_uri"),
  /** Reading speed, 0.75 to 1.5. */
  rate: real("rate").notNull().default(1),
  /** Send a spoken message as soon as the student stops speaking. */
  autoSend: integer("auto_send", { mode: "boolean" }).notNull().default(false),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export type StudentSettings = typeof studentSettings.$inferSelect;

/**
 * Every change the parent made to a mark (S24): kept as a history and used as
 * labelled examples for the grading evals (S26).
 */
export const gradeOverrides = sqliteTable(
  "grade_overrides",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    quizId: integer("quiz_id")
      .notNull()
      .references(() => quizzes.id, { onDelete: "cascade" }),
    questionId: integer("question_id")
      .notNull()
      .references(() => quizQuestions.id, { onDelete: "cascade" }),
    aiScore: integer("ai_score").notNull(),
    previousScore: integer("previous_score").notNull(),
    newScore: integer("new_score").notNull(),
    note: text("note").notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [index("grade_overrides_question_idx").on(t.questionId, t.id)],
);

export type GradeOverride = typeof gradeOverrides.$inferSelect;

/**
 * Recent errors for the parent's error page (S34). Never message content: only
 * where it happened, the kind of error, a short message and the request id.
 */
export const errorLog = sqliteTable(
  "error_log",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    level: text("level", { enum: ["warn", "error"] }).notNull(),
    source: text("source").notNull(),
    requestId: text("request_id"),
    name: text("name").notNull(),
    message: text("message").notNull(),
    status: integer("status"),
    studentId: integer("student_id"),
  },
  (t) => [index("error_log_created_idx").on(t.createdAt)],
);

export type ErrorLogEntry = typeof errorLog.$inferSelect;
