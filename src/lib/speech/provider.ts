import { errorKind, splitResults, type RecognitionPiece, type SpeechErrorKind } from "./transcript";

/**
 * Speech-to-text behind one small interface (S20), so the browser's Web Speech
 * API can later be swapped for local Whisper (S30) without touching the UI.
 */
export interface SpeechProvider {
  /** Whether dictation can work here: an API is present and the page is secure (HTTPS or localhost). */
  availability(): "available" | "unsupported" | "insecure";
  /** Start listening. `onText` gets everything heard so far (final and interim); `onEnd` the final text. */
  start(handlers: {
    onText: (heard: string) => void;
    onEnd: (finalText: string) => void;
    onError: (kind: SpeechErrorKind) => void;
    /** One utterance only: the browser stops by itself when the speaker pauses (hands-free, S31). Default: keep listening. */
    singleUtterance?: boolean;
  }): { stop: () => void; abort: () => void };
}

type RecognitionResultList = ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { results: RecognitionResultList }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};
type RecognitionCtor = new () => Recognition;

function recognitionClass(): RecognitionCtor | undefined {
  if (typeof window === "undefined") return undefined;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

/** Chrome, Edge and Safari (iPad/iPhone/Mac) dictation, in Irish English. */
export const webSpeechProvider: SpeechProvider = {
  availability() {
    if (!recognitionClass()) return "unsupported";
    if (!window.isSecureContext) return "insecure";
    return "available";
  },
  start({ onText, onEnd, onError, singleUtterance }) {
    const Ctor = recognitionClass();
    if (!Ctor) throw new Error("Speech recognition isn't available.");
    const rec = new Ctor();
    rec.lang = "en-IE";
    rec.continuous = !singleUtterance;
    rec.interimResults = true;
    let finalText = "";
    let failed = false;
    rec.onresult = (e) => {
      const pieces: RecognitionPiece[] = Array.from(e.results, (r) => ({ transcript: r[0]?.transcript ?? "", isFinal: r.isFinal }));
      const { final, interim } = splitResults(pieces);
      finalText = final;
      onText([final, interim].filter(Boolean).join(" "));
    };
    rec.onerror = (e) => {
      if (e.error === "aborted") return;
      failed = true;
      onError(errorKind(e.error));
    };
    let heard = "";
    const original = rec.onresult;
    rec.onresult = (e) => {
      original?.(e);
      heard = Array.from(e.results, (r) => r[0]?.transcript ?? "").join(" ");
    };
    rec.onend = () => {
      // Some browsers end a single utterance without marking the last words final.
      if (!failed) onEnd(finalText || (singleUtterance ? heard.trim() : ""));
    };
    rec.start();
    return { stop: () => rec.stop(), abort: () => rec.abort() };
  },
};
