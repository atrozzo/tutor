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
 * The voice to read with: the chosen one, else Irish English, British, any English.
 * Only on-device voices are ever used: network voices (such as Chrome's "Google"
 * voices) would send the tutor's words to another company, and only the Claude
 * API may receive them. Undefined when the device has no on-device English voice,
 * and then nothing is read aloud.
 */
export function pickVoice<V extends VoiceInfo>(voices: V[], chosen?: string | null): V | undefined {
  const lang = (v: V) => v.lang.toLowerCase().replace("_", "-");
  const onDevice = voices.filter((v) => v.localService !== false && lang(v).startsWith("en"));
  return (
    onDevice.find((v) => chosen && v.voiceURI === chosen) ??
    onDevice.find((v) => lang(v) === "en-ie") ??
    onDevice.find((v) => lang(v) === "en-gb") ??
    onDevice[0]
  );
}

function hasSynthesis(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
}

let generation = 0;

export const webSpeaker: Speaker = {
  available() {
    // The voice list can arrive a moment after the page loads (see useCanSpeak).
    return hasSynthesis() && pickVoice(window.speechSynthesis.getVoices()) !== undefined;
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
    // No on-device voice: say nothing rather than let the browser pick a network voice.
    if (parts.length === 0 || !voice) return finish();
    // One utterance per sentence: some browsers stop long utterances part-way.
    parts.forEach((text, i) => {
      const u = new SpeechSynthesisUtterance(text);
      u.voice = voice as SpeechSynthesisVoice;
      u.lang = voice.lang;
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
    if (!hasSynthesis()) return;
    generation++;
    window.speechSynthesis.cancel();
    stopCurrent();
    stopCurrent = () => {};
  },
};
let stopCurrent: () => void = () => {};
