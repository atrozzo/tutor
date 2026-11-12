"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { HandsFree, type HandsFreeState } from "@/lib/speech/handsFree";
import { webSpeechProvider, type SpeechProvider } from "@/lib/speech/provider";
import { speechErrorMessage, withSpoken } from "@/lib/speech/transcript";
import { stopSpeaking, useSpeakingId } from "./readAloud";

export type HandsFreeApi = {
  start: (tutorBusy: boolean) => void;
  stop: () => void;
  togglePause: () => void;
  replied: (text: string, willSpeak: boolean) => void;
  replyFailed: (reason: string) => void;
  sentManually: () => void;
};

/**
 * Hands-free conversation for the chat (S31): opens the mic one utterance at a
 * time, sends what was said, listens again after (and during) the tutor's reply.
 */
export function useHandsFree({
  send,
  setDraft,
  provider = webSpeechProvider,
}: {
  send: (text: string) => void;
  setDraft: (text: string) => void;
  provider?: SpeechProvider;
}): { state: HandsFreeState; note: string | null; api: HandsFreeApi } {
  const [state, setState] = useState<HandsFreeState>("off");
  const [note, setNote] = useState<string | null>(null);
  const ctl = useRef<HandsFree | null>(null);
  const session = useRef<{ abort: () => void } | null>(null);
  const token = useRef(0);
  const sendRef = useRef(send);
  const draftRef = useRef(setDraft);
  useEffect(() => {
    sendRef.current = send;
    draftRef.current = setDraft;
  });

  useEffect(() => {
    const stopListening = () => {
      token.current++; // anything the old session still reports is ignored
      session.current?.abort();
      session.current = null;
    };
    const c = new HandsFree({
      listen: () => {
        stopListening();
        const mine = token.current;
        try {
          session.current = provider.start({
            singleUtterance: true,
            onText: (t) => {
              if (mine !== token.current) return;
              c.heard(t);
              if (c.state === "listening") draftRef.current(t);
            },
            onEnd: (t) => {
              if (mine !== token.current) return;
              session.current = null;
              c.utteranceEnded(withSpoken("", t));
            },
            onError: (kind) => {
              if (mine !== token.current) return;
              session.current = null;
              if (kind === "no-speech") c.utteranceEnded("");
              else c.failed(speechErrorMessage(kind) ?? "The microphone stopped.");
            },
          });
        } catch {
          c.failed(speechErrorMessage("other") ?? "The microphone stopped.");
        }
      },
      stopListening,
      stopSpeaking,
      send: (text) => sendRef.current(text),
      onState: (s, n) => {
        setState(s);
        setNote(n ?? null);
      },
    });
    ctl.current = c;
    // Leaving the page turns it off.
    return () => {
      c.stop();
      ctl.current = null;
    };
  }, [provider]);

  // The tutor finished speaking (or was interrupted).
  const speakingId = useSpeakingId();
  useEffect(() => {
    if (speakingId === null) ctl.current?.doneSpeaking();
  }, [speakingId]);

  const api = useMemo<HandsFreeApi>(
    () => ({
      start: (busy) => ctl.current?.start(busy),
      stop: () => ctl.current?.stop(),
      togglePause: () => ctl.current?.togglePause(),
      replied: (text, willSpeak) => ctl.current?.replied(text, willSpeak),
      replyFailed: (reason) => ctl.current?.replyFailed(reason),
      sentManually: () => ctl.current?.sentManually(),
    }),
    [],
  );
  return { state, note, api };
}
