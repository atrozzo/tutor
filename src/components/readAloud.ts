"use client";

import { useSyncExternalStore } from "react";
import { webSpeaker, type Speaker } from "@/lib/speech/speaker";

/**
 * Which tutor message is being read aloud (S21), shared by every message on the
 * page so that only one speaks at a time.
 */
let speakingId: number | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
let speaker: Speaker = webSpeaker;

/** Tests and later providers (S30) can swap the speaker. */
export function setSpeaker(s: Speaker) {
  speaker = s;
}

export function speakMessage(id: number, markdown: string, opts: { voiceURI?: string | null; rate?: number } = {}) {
  if (!speaker.available()) return;
  speaker.stop();
  speakingId = id;
  notify();
  speaker.speak(markdown, {
    ...opts,
    onEnd: () => {
      if (speakingId === id) {
        speakingId = null;
        notify();
      }
    },
  });
}

export function stopSpeaking() {
  if (speakingId === null) return;
  speakingId = null;
  speaker.stop();
  notify();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** The id of the message being read aloud, or null. */
export function useSpeakingId(): number | null {
  return useSyncExternalStore(subscribe, () => speakingId, () => null);
}

/** Whether this device can read aloud (false on the server and until hydrated). */
export function useCanSpeak(): boolean {
  return useSyncExternalStore(
    () => () => {},
    () => speaker.available(),
    () => false,
  );
}

