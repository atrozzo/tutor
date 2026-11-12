/** Pure helpers for dictation (S20), kept apart from the browser API so they can be unit-tested. */

/** One recognition result as the Web Speech API reports it. */
export type RecognitionPiece = { transcript: string; isFinal: boolean };

/** Final and still-changing (interim) text from all results so far. */
export function splitResults(results: RecognitionPiece[]): { final: string; interim: string } {
  const join = (pieces: RecognitionPiece[]) =>
    pieces
      .map((p) => p.transcript.trim())
      .filter(Boolean)
      .join(" ");
  return { final: join(results.filter((r) => r.isFinal)), interim: join(results.filter((r) => !r.isFinal)) };
}

/**
 * The text box while dictating: what was typed before the mic was pressed, then
 * the spoken words. Spoken text is capitalised at the start of the box and joined
 * to earlier text with a space.
 */
export function withSpoken(before: string, spoken: string): string {
  const words = spoken.trim();
  if (!words) return before;
  const startsSentence = !before.trim() || /[.!?]\s*$/.test(before);
  const text = startsSentence ? words.charAt(0).toUpperCase() + words.slice(1) : words;
  if (!before) return text;
  return /\s$/.test(before) ? before + text : `${before} ${text}`;
}

export type SpeechErrorKind = "not-allowed" | "no-speech" | "audio-capture" | "network" | "other";

/** What to tell the student when dictation stops with an error. */
export function speechErrorMessage(kind: SpeechErrorKind): string | null {
  switch (kind) {
    case "not-allowed":
      return "The microphone is blocked. Allow it for this site in the browser settings, or type instead.";
    case "no-speech":
      return "I didn't hear anything. Tap the mic and try again.";
    case "audio-capture":
      return "No microphone was found. Check it's plugged in, or type instead.";
    case "network":
      return "Speech recognition needs an internet connection. Type instead, or try again.";
    default:
      return "Voice input stopped. Tap the mic to try again.";
  }
}

export function errorKind(code: string): SpeechErrorKind {
  if (code === "not-allowed" || code === "service-not-allowed") return "not-allowed";
  if (code === "no-speech" || code === "audio-capture" || code === "network") return code;
  return "other";
}
