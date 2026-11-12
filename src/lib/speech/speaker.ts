import { sentences, toSpeakable } from "./speakable";

/**
 * Text-to-speech behind one small interface (S21), so the browser's voices can
 * later be swapped for local Piper (S30). Only one thing speaks at a time.
 */
export interface Speaker {
  available(): boolean;
  /** Speak a tutor reply (Markdown); stops whatever was speaking. `onEnd` runs when it finishes or is stopped. */
  speak(markdown: string, opts: { onEnd: () => void; voiceURI?: string | null; rate?: number }): void;
  stop(): void;
}

/** The best voice for Irish English: the chosen one, else en-IE, en-GB, any English. */
export function pickVoice(voices: Pick<SpeechSynthesisVoice, "voiceURI" | "lang">[], chosen?: string | null) {
  return (
    voices.find((v) => chosen && v.voiceURI === chosen) ??
    voices.find((v) => v.lang.toLowerCase().replace("_", "-") === "en-ie") ??
    voices.find((v) => v.lang.toLowerCase().replace("_", "-") === "en-gb") ??
    voices.find((v) => v.lang.toLowerCase().startsWith("en"))
  );
}

let generation = 0;

export const webSpeaker: Speaker = {
  available() {
    return typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
  },
  speak(markdown, { onEnd, voiceURI, rate = 1 }) {
    const synth = window.speechSynthesis;
    synth.cancel();
    const mine = ++generation;
    const parts = sentences(toSpeakable(markdown));
    const voice = pickVoice(synth.getVoices(), voiceURI);
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      onEnd();
    };
    if (parts.length === 0) return finish();
    // One utterance per sentence: some browsers stop long utterances part-way.
    parts.forEach((text, i) => {
      const u = new SpeechSynthesisUtterance(text);
      if (voice) u.voice = voice as SpeechSynthesisVoice;
      u.lang = voice?.lang ?? "en-IE";
      u.rate = rate;
      if (i === parts.length - 1) u.onend = finish;
      u.onerror = finish;
      synth.speak(u);
    });
    stopCurrent = () => {
      if (mine === generation) finish();
    };
  },
  stop() {
    if (!this.available()) return;
    generation++;
    window.speechSynthesis.cancel();
    stopCurrent();
    stopCurrent = () => {};
  },
};
let stopCurrent: () => void = () => {};
