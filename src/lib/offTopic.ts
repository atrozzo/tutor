import type { ChatMessage } from "@/db/schema";

/** After this many off-topic messages in a row, the redirect adds a reminder of the goal. */
export const OFF_TOPIC_STREAK = 3;

/** The fixed reply to an off-topic message (S13). The tutor model is never called for it. */
export function redirectText(subject: string, topic: string, streak: number): string {
  const redirect = `Let's stay on ${subject} — ask me about ${topic}.`;
  if (streak < OFF_TOPIC_STREAK) return redirect;
  return (
    `${redirect}\n\n` +
    `Remember, your goal right now is to learn **${topic}** and get ready for the quiz. ` +
    "Pick one of the objectives above to ask about, or tap a help button."
  );
}

/**
 * How many off-topic messages the student has sent in a row, counting back from
 * the end of the conversation. The app's own redirect replies don't break a run;
 * an on-topic message (or a reply from the tutor) does.
 */
export function offTopicStreak(messages: ChatMessage[]): number {
  let streak = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.hidden) continue;
    if (m.role === "assistant") {
      if (m.fromApp) continue;
      break;
    }
    if (m.guardVerdict !== "off_topic") break;
    streak++;
  }
  return streak;
}

/**
 * Whether the tutor model may see a message in its history or in a session
 * summary. Flagged messages (off-topic, unsafe, well-being) and the app's fixed
 * replies to them are left out, so such a request is never answered later either.
 * A message not checked yet (waiting for a retry) stays in.
 */
export function visibleToTutor(m: ChatMessage): boolean {
  if (m.role === "assistant") return !m.fromApp;
  return !m.guardVerdict || m.guardVerdict === "on_topic";
}
