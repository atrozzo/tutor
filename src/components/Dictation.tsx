"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type PointerEvent, type MouseEvent } from "react";
import { webSpeechProvider, type SpeechProvider } from "@/lib/speech/provider";
import { speechErrorMessage, withSpoken } from "@/lib/speech/transcript";

/** How long the mic button must be held for releasing it to stop listening (push-to-talk). */
const HOLD_MS = 450;
const subscribe = () => () => {};

/** "available" | "unsupported" | "insecure", or null until the page runs in the browser. */
export function useSpeechAvailability(provider: SpeechProvider = webSpeechProvider) {
  return useSyncExternalStore(subscribe, () => provider.availability(), () => null);
}

/**
 * Dictation into a text box (S20): what's heard appears live in the box after
 * what was already typed, and can be edited before sending.
 */
export function useDictation({
  value,
  setValue,
  onFinished,
  provider = webSpeechProvider,
}: {
  value: string;
  setValue: (text: string) => void;
  /** Called with the box's text when the student stops speaking (for auto-send). */
  onFinished?: (text: string) => void;
  provider?: SpeechProvider;
}) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const session = useRef<{ stop: () => void; abort: () => void } | null>(null);
  const valueRef = useRef(value);
  const finishedRef = useRef(onFinished);
  useEffect(() => {
    valueRef.current = value;
    finishedRef.current = onFinished;
  });

  const start = useCallback(() => {
    if (session.current) return;
    setError(null);
    const before = valueRef.current;
    let heard = "";
    // Every value dictation has written (React may not have shown the latest yet).
    const written = new Set([before]);
    // If the student edits the box while speaking, their edit wins: dictation stops writing to it.
    const edited = () => !written.has(valueRef.current);
    try {
      session.current = provider.start({
        onText: (text) => {
          heard = text;
          if (edited()) return;
          const next = withSpoken(before, text);
          written.add(next);
          setValue(next);
        },
        onEnd: (finalText) => {
          session.current = null;
          setListening(false);
          if (edited()) return;
          const text = withSpoken(before, finalText || heard);
          written.add(text);
          setValue(text);
          if ((finalText || heard).trim()) finishedRef.current?.(text);
        },
        onError: (kind) => {
          session.current = null;
          setListening(false);
          setError(speechErrorMessage(kind));
        },
      });
      setListening(true);
    } catch {
      setError(speechErrorMessage("other"));
    }
  }, [provider, setValue]);

  const stop = useCallback(() => session.current?.stop(), []);

  // Leaving the page stops the microphone.
  useEffect(() => () => session.current?.abort(), []);

  return { listening, error, start, stop };
}

/**
 * The mic button: tap to start and tap again to stop, or hold it down while
 * speaking and let go to stop (push-to-talk). Space/Enter toggle it too.
 */
export function MicButton({
  listening,
  onStart,
  onStop,
  disabled,
}: {
  listening: boolean;
  onStart: () => void;
  onStop: () => void;
  disabled?: boolean;
}) {
  const press = useRef<{ at: number; started: boolean } | null>(null);

  function down(e: PointerEvent<HTMLButtonElement>) {
    if (e.button !== 0) return;
    press.current = { at: Date.now(), started: !listening };
    if (!listening) onStart();
  }
  function up() {
    const p = press.current;
    press.current = null;
    if (!p) return;
    // Held down while speaking → release stops. A second tap stops too.
    if (!p.started || Date.now() - p.at >= HOLD_MS) onStop();
  }
  function click(e: MouseEvent<HTMLButtonElement>) {
    // Keyboard (Space/Enter) arrives as a click without pointer events.
    if (e.detail === 0) (listening ? onStop : onStart)();
  }

  return (
    <button
      type="button"
      onPointerDown={down}
      onPointerUp={up}
      onPointerLeave={() => press.current && up()}
      onClick={click}
      onContextMenu={(e) => e.preventDefault()}
      disabled={disabled}
      aria-pressed={listening}
      aria-label={listening ? "Stop speaking" : "Speak"}
      title={listening ? "Tap to stop" : "Tap to speak, or hold while you speak"}
      className={`flex h-12 w-12 shrink-0 touch-none select-none items-center justify-center rounded-full border text-xl disabled:opacity-40 ${
        listening ? "animate-pulse border-red-600 bg-red-600 text-white" : "border-blue-600/50 text-blue-700 dark:text-blue-300 hover:bg-blue-600/10"
      }`}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <rect x="9" y="3" width="6" height="11" rx="3" />
        <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
      </svg>
    </button>
  );
}

/** Shown instead of the mic where dictation can't work; typing still does. */
export function VoiceHint({ availability }: { availability: "unsupported" | "insecure" }) {
  return (
    <p className="text-xs opacity-70" role="note" aria-label="Voice input">
      {availability === "insecure"
        ? "Voice input needs a secure connection: it works on the computer running the tutor (localhost) or over HTTPS. You can type instead."
        : "Voice input isn't available in this browser (use Chrome, Edge or Safari). You can type instead."}
    </p>
  );
}

const AUTO_SEND_KEY = "tutor.voice.autoSend";
const autoSendListeners = new Set<() => void>();

/** "Send when I stop speaking", remembered on this device (moves to per-student settings in S22). */
export function useAutoSend(): [boolean, (on: boolean) => void] {
  const value = useSyncExternalStore(
    (cb) => {
      autoSendListeners.add(cb);
      return () => autoSendListeners.delete(cb);
    },
    () => {
      try {
        return localStorage.getItem(AUTO_SEND_KEY) === "true";
      } catch {
        return false;
      }
    },
    () => false,
  );
  const set = useCallback((on: boolean) => {
    try {
      localStorage.setItem(AUTO_SEND_KEY, String(on));
    } catch {
      // Private mode: the setting just isn't remembered.
    }
    autoSendListeners.forEach((cb) => cb());
  }, []);
  return [value, set];
}
