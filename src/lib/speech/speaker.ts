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

type VoiceInfo = Pick<SpeechSynthesisVoice, "voiceURI" | "lang"> & { localService?: boolean };

/**
 * The best voice for Irish English: the chosen one (only if it's on-device, S22),
 * else en-IE, en-GB, any English.
 * Within each language, on-device voices come first: network voices (such as
 * Chrome's "Google" voices) send the reply text to a third party.
 */
export function pickVoice<V extends VoiceInfo>(voices: V[], chosen?: string | null): V | undefined {
  const lang = (v: V) => v.lang.toLowerCase().replace("_", "-");
  const best = (match: (v: V) => boolean) => {
    const all = voices.filter(match);
    return all.find((v) => v.localService !== false) ?? all[0];
  };
  return (
    voices.find((v) => chosen && v.voiceURI === chosen && v.localService !== false) ??
    best((v) => lang(v) === "en-ie") ??
    best((v) => lang(v) === "en-gb") ??
    best((v) => lang(v).startsWith("en"))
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
