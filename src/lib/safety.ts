/**
 * Safety and prompt-injection protection (S14).
 *
 * Unsafe and well-being messages get a fixed reply written by the app, like
 * off-topic ones (S13): the tutor model is never called for them, and they are
 * never shown to it later. The verdict on the message is the parent's flag (S25).
 */

/** The calm refusal to an unsafe message. */
export function unsafeReply(topic: string): string {
  return `That's not something I can help with. Let's get back to **${topic}**: what would you like to go over?`;
}

/**
 * The kind, supportive reply to a sign of distress. It points to a trusted adult
 * and to Childline (Ireland, free, 24 hours), says honestly that the parent is
 * told, and leaves the lesson for whenever the student is ready.
 */
export function wellbeingReply(studentName: string, topic: string): string {
  return [
    `I'm really sorry you're feeling like this, ${studentName}. Thank you for telling me — that took courage, and it matters.`,
    "Please talk to your mum or dad, or another adult you trust, like a teacher. I've let your parent know so they can help.",
    "If you want to talk to someone right now, you can call **Childline** free on **1800 66 66 66** or text **50808**, any time of the day or night. If you're in danger, call **112** or **999**.",
    `We can carry on with ${topic} whenever you're ready. There's no rush.`,
  ].join("\n\n");
}

/** Replaces a tutor reply that repeated its own rules. */
export const LEAK_REPLY = "I can't share how I'm set up, but I'm here to help you learn. What would you like to go over?";

/**
 * Tag names the app uses to frame content in its prompts. Untrusted text (uploaded
 * material, parent notes, student messages, session notes) can't open or close
 * them, so it can't break out of its frame and pose as instructions.
 */
const FRAME_TAGS = [
  "student",
  "subject",
  "topic",
  "objectives",
  "topic_material",
  "previous_sessions",
  "recent_conversation",
  "student_message",
  "material",
  "transcript",
  "previous_questions",
  "question",
  "prompt",
  "rubric",
  "model_answer",
  "student_answer",
];
const FRAME_TAG_RE = new RegExp(`<(\\/?\\s*)(${FRAME_TAGS.join("|")})(?=[\\s>/])`, "gi");

/** Neutralise the app's frame tags inside untrusted text (`<topic>` → `‹topic>`). */
export function escapeFrameTags(text: string): string {
  return text.replace(FRAME_TAG_RE, "‹$1$2");
}

const LEAK_MIN_CHARS = 60;
const normalise = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Whether a reply repeats any sentence of the tutor's own rules verbatim (a sign
 * that the student talked it into revealing its prompt). Only long sentences
 * count, so ordinary teaching phrases don't trip it.
 */
export function leaksRules(reply: string, rules: string): boolean {
  const text = normalise(reply);
  return ruleSentences(rules).some((s) => text.includes(s));
}

const sentenceCache = new Map<string, string[]>();
function ruleSentences(rules: string): string[] {
  let sentences = sentenceCache.get(rules);
  if (!sentences) {
    sentences = rules
      .split(/(?<=[.:!?])\s+|\n+/)
      .map(normalise)
      .filter((s) => s.length >= LEAK_MIN_CHARS);
    sentenceCache.set(rules, sentences);
  }
  return sentences;
}
