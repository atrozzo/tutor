/**
 * Plain value lists shared by the database schema and the UI.
 * No imports here, so client components can use them without pulling in Drizzle.
 */
export const USER_ROLES = ["parent", "student"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const SECRET_KINDS = ["password", "pin"] as const;
export type SecretKind = (typeof SECRET_KINDS)[number];

/**
 * UK stages and GCSE tiers: Key Stage 3 is Years 7–9, GCSE is Years 10–11.
 * "Not tiered" is for Key Stage 3 and GCSE subjects that have one paper for everyone.
 */
export const SUBJECT_CYCLES = ["Key Stage 3", "GCSE"] as const;
export const SUBJECT_LEVELS = ["Foundation", "Higher", "Not tiered"] as const;
export type SubjectCycle = (typeof SUBJECT_CYCLES)[number];
export type SubjectLevel = (typeof SUBJECT_LEVELS)[number];

/** Program material formats the parent can upload. */
/** Program material formats the parent can upload; "image" is a photo or scan of a page (S29). */
export const DOCUMENT_KINDS = ["pdf", "docx", "txt", "md", "image"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

/** Text extraction state of an uploaded document (story S05). */
/**
 * pending → done | needs_ocr | failed. Scans and photos (needs_ocr) are transcribed by
 * Claude (transcribing, S29) and wait for the parent to check them (needs_review) before
 * they count as done.
 */
export const EXTRACTION_STATUSES = ["pending", "done", "needs_ocr", "transcribing", "needs_review", "failed"] as const;
export type ExtractionStatus = (typeof EXTRACTION_STATUSES)[number];

/** Per-file upload limit (story S04). */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/** File extensions accepted for upload (checked again on the server, by content). */
export const UPLOAD_EXTENSIONS = [".pdf", ".docx", ".txt", ".md", ".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif"] as const;
export const UNSUPPORTED_UPLOAD_MESSAGE =
  "Only PDF, Word (.docx), text (.txt), Markdown (.md) and photos (JPG, PNG, WebP, HEIC) can be uploaded.";

/** Topic lifecycle: students only ever see published topics (story S06). */
export const TOPIC_STATUSES = ["draft", "published", "archived"] as const;
export type TopicStatus = (typeof TOPIC_STATUSES)[number];

/** State of the AI topic breakdown for a subject. */
export const TOPIC_GEN_STATUSES = ["idle", "running", "failed"] as const;
export type TopicGenStatus = (typeof TOPIC_GEN_STATUSES)[number];

/** A student's progress on one topic (S07). "not_started" is implied by having no row. */
export const PROGRESS_STATUSES = ["in_progress", "quiz_pending", "passed"] as const;
export type ProgressStatus = (typeof PROGRESS_STATUSES)[number];

/** Who wrote a chat message (S08). */
export const CHAT_ROLES = ["user", "assistant"] as const;
export type ChatRole = (typeof CHAT_ROLES)[number];

/** The on-topic check's verdict on a student message (S12). */
export const GUARD_VERDICTS = ["on_topic", "off_topic", "unsafe", "wellbeing"] as const;
export type GuardVerdict = (typeof GUARD_VERDICTS)[number];

/**
 * State of an end-of-topic quiz: being written, failed, ready (being answered, S16),
 * submitted (answers locked, open answers being marked) or graded (S17).
 */
export const QUIZ_STATUSES = ["generating", "ready", "failed", "submitted", "graded"] as const;
export type QuizStatus = (typeof QUIZ_STATUSES)[number];

/** The three question types (S15). */
export const QUESTION_KINDS = ["multiple_choice", "short_answer", "worked_problem"] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

/** Longest answer a student can give to one question (S16). */
export const MAX_ANSWER_CHARS = 5000;

/** How a student uses the tutor (S22): voice (mic + replies read aloud) or text only. */
export const VOICE_MODES = ["voice", "text"] as const;
export type VoiceMode = (typeof VOICE_MODES)[number];

/** Reading speeds offered (S22). */
export const SPEECH_RATES = [0.75, 1, 1.25, 1.5] as const;
