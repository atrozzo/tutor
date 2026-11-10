/**
 * The tutor ends a message with this marker when every objective has been
 * covered and it has offered the quiz (S09). It stays in the stored history
 * (so the tutor sees what it said) but is never shown to the student.
 * No imports: used on both the server and in the browser.
 */
export const QUIZ_READY_MARKER = "[[QUIZ_READY]]";

export function hasQuizReady(text: string): boolean {
  return text.includes(QUIZ_READY_MARKER);
}

/**
 * Remove the marker for display. While a reply is still streaming, the marker
 * can arrive in pieces ("[[QUI"), so a trailing partial marker is hidden too.
 */
export function stripMarkers(text: string, streaming = false): string {
  let out = text.split(QUIZ_READY_MARKER).join("");
  if (streaming) {
    for (let n = QUIZ_READY_MARKER.length - 1; n > 0; n--) {
      if (out.endsWith(QUIZ_READY_MARKER.slice(0, n))) {
        out = out.slice(0, -n);
        break;
      }
    }
  }
  return out.trimEnd();
}
