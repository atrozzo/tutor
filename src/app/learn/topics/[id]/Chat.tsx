"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { ChatEvent } from "@/app/api/topics/[id]/chat/route";
import { startQuizAction } from "@/app/actions/quiz";
import { MicButton, useDictation, useSpeechAvailability, VoiceHint } from "@/components/Dictation";
import { Markdown } from "@/components/Markdown";
import { speakMessage, stopSpeaking, useCanSpeak, useSpeakingId } from "@/components/readAloud";
import { useHandsFree } from "@/components/useHandsFree";
import { useVoiceSettings, VoiceSettingsPanel } from "@/components/voiceSettings";
import type { HandsFreeState } from "@/lib/speech/handsFree";
import { buttonClass, inputClass } from "@/components/ui";
import { useHydrated } from "@/components/useHydrated";
import { HELP_KINDS, HELP_REQUESTS, type HelpKind } from "@/lib/helpRequests";
import { stripMarkers } from "@/lib/lessonMarkers";

type Msg = { id: number; role: "user" | "assistant"; content: string };
type Body = { message: string } | { retry: true } | { start: true } | { help: HelpKind } | { review: number };

const MAX_CHARS = 4000;

export function Chat({
  topicId,
  initialMessages,
  conversationStarted,
  initiallyUnanswered,
  initiallyQuizReady,
  reviewQuizId,
}: {
  topicId: number;
  /** Visible messages only (the hidden lesson kick-off is left out). */
  initialMessages: Msg[];
  /** Whether any message exists, hidden ones included. */
  conversationStarted: boolean;
  /** Whether the stored conversation ends with a question the tutor hasn't answered. */
  initiallyUnanswered: boolean;
  initiallyQuizReady: boolean;
  /** Start this (empty) conversation as a review of the quiz's mistakes instead of the lesson intro (S18). */
  reviewQuizId?: number;
}) {
  const [messages, setMessages] = useState<Msg[]>(initialMessages);
  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [unanswered, setUnanswered] = useState(initiallyUnanswered);
  const [quizReady, setQuizReady] = useState(initiallyQuizReady);
  const hydrated = useHydrated();
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const started = useRef(conversationStarted);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages, streaming, error, quizReady]);

  async function talk(body: Body) {
    setBusy(true);
    setError(null);
    setStreaming("");
    let gotUserEcho = false;
    try {
      const res = await fetch(`/api/topics/${topicId}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? "The tutor isn't available right now.");
      }
      if (!("message" in body)) setUnanswered(true); // the kick-off or retried question is now waiting
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line) continue;
          const event = JSON.parse(line) as ChatEvent;
          if (event.type === "user") {
            gotUserEcho = true;
            setUnanswered(true);
            setMessages((m) => [...m, event.message]);
          } else if (event.type === "delta") {
            setStreaming((s) => (s ?? "") + event.text);
          } else if (event.type === "done") {
            setUnanswered(false);
            setMessages((m) => [...m, event.message]);
            // Read the reply aloud when that's switched on (S21).
            const v = voiceRef.current;
            if (v.mode === "voice") speakMessage(event.message.id, event.message.content, { voiceURI: v.voiceURI, rate: v.rate });
            // Hands-free (S31): listen during the reply (to allow interrupting) and after it.
            handsFree.api.replied(event.message.content, v.mode === "voice" && canSpeakRef.current);
            setStreaming(null);
          } else if (event.type === "quiz_ready") {
            setQuizReady(true);
          } else if (event.type === "error") {
            handsFree.api.replyFailed(event.message);
            setError(event.message);
            setStreaming(null);
          }
        }
      }
    } catch (err) {
      const message = err instanceof Error && err.message ? err.message : "Couldn't reach the tutor. Check the connection and try again.";
      setError(message);
      handsFree.api.replyFailed(message);
      // The question never reached the server: give it back so nothing is lost.
      if ("message" in body && !gotUserEcho) setDraft(body.message);
    } finally {
      setStreaming(null);
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  // A brand-new conversation starts with the tutor's introduction to the topic,
  // or with the review of the quiz's mistakes.
  useEffect(() => {
    if (!hydrated || started.current) return;
    started.current = true;
    void talk(reviewQuizId ? { review: reviewQuizId } : { start: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated]);

  function send(raw: string): boolean {
    const text = raw.trim();
    if (!text || busy) return false;
    stopSpeaking(); // a new message stops the tutor talking
    handsFree.api.sentManually();
    setDraft("");
    void talk({ message: text });
    return true;
  }

  function submit(e?: FormEvent) {
    e?.preventDefault();
    if (dictation.listening) dictation.stop();
    send(draft);
  }

  // Voice mode (S22): replies are read aloud and the mic is offered; text-only mode has neither.
  // Remembered for the student on every device. Speaking stops when the student talks or leaves.
  const { settings: voiceSettings } = useVoiceSettings();
  const voiceMode = voiceSettings.mode === "voice";
  const canSpeak = useCanSpeak() && voiceMode;
  const voiceRef = useRef(voiceSettings);
  useEffect(() => {
    voiceRef.current = voiceSettings;
  }, [voiceSettings]);
  useEffect(() => () => stopSpeaking(), []);
  function startDictation() {
    stopSpeaking();
    dictation.start();
  }

  // Voice input (S20): the transcript goes into the box; optionally sent when the student stops.
  const micAvailability = useSpeechAvailability();
  const voice = voiceMode ? micAvailability : null;
  const autoSend = voiceSettings.autoSend;
  const dictation = useDictation({
    value: draft,
    setValue: setDraft,
    onFinished: (text) => {
      if (autoSend) send(text);
      else inputRef.current?.focus();
    },
  });
  // Switching to text-only stops the mic.
  const { listening, stop: stopListening } = dictation;
  useEffect(() => {
    if (!voiceMode && listening) stopListening();
  }, [voiceMode, listening, stopListening]);

  // Hands-free conversation (S31), in voice mode where the mic works.
  const handsFree = useHandsFree({ send, setDraft });
  const canSpeakRef = useRef(canSpeak);
  useEffect(() => {
    canSpeakRef.current = canSpeak;
  }, [canSpeak]);
  const handsFreeOn = handsFree.state !== "off";
  const handsFreeAvailable = voiceMode && micAvailability === "available";
  useEffect(() => {
    if (!handsFreeAvailable && handsFree.state !== "off") handsFree.api.stop();
  }, [handsFreeAvailable, handsFree.state, handsFree.api]);

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends, Shift+Enter adds a line; never send mid-composition (accents, IME).
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  }

  return (
    <section aria-label="Chat with your tutor" className="space-y-4">
      <div className="space-y-3" role="log" aria-label="Conversation" aria-busy={busy}>
        {messages.map((m) => (
          <Bubble key={m.id} id={m.id} role={m.role} text={m.content} canSpeak={canSpeak} />
        ))}
        {streaming !== null && <Bubble role="assistant" text={streaming} live />}
        {error && (
          <div role="alert" className="space-y-2 rounded-xl bg-red-500/10 px-4 py-3 text-red-800 dark:text-red-300">
            <p>{error}</p>
            {unanswered && (
              <button
                type="button"
                className="rounded-md border border-current px-3 py-1.5 text-sm"
                onClick={() => talk({ retry: true })}
                disabled={busy}
              >
                Retry
              </button>
            )}
          </div>
        )}
        {!error && !busy && unanswered && (
          <div className="flex items-center gap-3 text-sm">
            <span className="opacity-70">Your last question wasn&apos;t answered.</span>
            <button type="button" className="rounded-md border px-3 py-1.5" onClick={() => talk({ retry: true })}>
              Ask again
            </button>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {quizReady && (
        <div role="region" aria-label="Quiz" className="space-y-2 rounded-xl border-2 border-green-600 bg-green-500/10 px-4 py-4">
          <p className="text-lg font-semibold">You&apos;re ready for the quiz!</p>
          <p className="text-sm opacity-80">
            You&apos;ve covered every objective of this topic. The quiz has 5–10 questions on what you learned. You can still ask the
            tutor questions first.
          </p>
          <form action={startQuizAction}>
            <input type="hidden" name="topicId" value={topicId} />
            <button type="submit" className={buttonClass} disabled={!hydrated}>
              Take the quiz
            </button>
          </form>
        </div>
      )}

      <div role="group" aria-label="Ask for help" className="flex flex-wrap gap-2">
        {HELP_KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            onClick={() => talk({ help: kind })}
            // Nothing to explain until the tutor has said something.
            disabled={!hydrated || busy || !messages.some((m) => m.role === "assistant")}
            className="rounded-full border border-blue-600/40 px-3.5 py-1.5 text-sm text-blue-800 dark:text-blue-300 hover:bg-blue-600/10 disabled:opacity-40"
          >
            {HELP_REQUESTS[kind].label}
          </button>
        ))}
      </div>

      <VoiceSettingsPanel micAvailable={micAvailability === "available"} />

      {handsFreeAvailable && (
        <HandsFreeBar
          state={handsFree.state}
          note={handsFree.note}
          disabled={!hydrated}
          onToggle={() => {
            if (handsFreeOn) handsFree.api.stop();
            else {
              if (dictation.listening) dictation.stop();
              handsFree.api.start(busy);
            }
          }}
          onPause={() => handsFree.api.togglePause()}
        />
      )}

      <form onSubmit={submit} className="space-y-2">
        <label htmlFor="chat-input" className="sr-only">
          Your message
        </label>
        <div className="flex items-end gap-2">
          <textarea
            id="chat-input"
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            rows={2}
            maxLength={MAX_CHARS}
            placeholder="Answer or ask your tutor…  (Enter to send, Shift+Enter for a new line)"
            disabled={!hydrated}
            className={inputClass + " resize-y"}
            aria-describedby={dictation.listening ? "listening-note" : undefined}
          />
          {voice === "available" && !handsFreeOn && (
            <MicButton listening={dictation.listening} onStart={startDictation} onStop={dictation.stop} disabled={!hydrated || busy} />
          )}
        </div>
        {dictation.listening && (
          <p id="listening-note" role="status" className="text-sm text-red-700 dark:text-red-400">
            Listening… tap the mic (or let go) when you&apos;ve finished.
          </p>
        )}
        {dictation.error && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-400">
            {dictation.error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {voice && voice !== "available" ? <VoiceHint availability={voice} /> : <span />}
          <button type="submit" className={buttonClass} disabled={!hydrated || busy || !draft.trim()}>
            {busy ? "Tutor is replying…" : "Send"}
          </button>
        </div>
      </form>
    </section>
  );
}

function Bubble({ id, role, text, live, canSpeak }: { id?: number; role: "user" | "assistant"; text: string; live?: boolean; canSpeak?: boolean }) {
  if (role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-sm bg-blue-600 px-4 py-2.5 text-white" data-role="user">
          {text}
        </div>
      </div>
    );
  }
  const shown = stripMarkers(text, live);
  const bubble = (
    <div className="max-w-full rounded-2xl rounded-bl-sm bg-black/5 dark:bg-white/10 px-4 py-3" data-role="assistant" data-streaming={live ? "true" : undefined}>
      {shown ? <Markdown text={shown} /> : <span className="opacity-60">…</span>}
    </div>
  );
  if (live || !canSpeak || id === undefined || !shown) return bubble;
  return (
    <div>
      {bubble}
      <SpeakControls id={id} text={text} />
    </div>
  );
}

/** Stop / Replay on each tutor message (S21). */
function SpeakControls({ id, text }: { id: number; text: string }) {
  const { settings } = useVoiceSettings();
  const speakingId = useSpeakingId();
  const speaking = speakingId === id;
  return (
    <div className="mt-1 flex gap-2 pl-2 text-sm" role="group" aria-label="Read aloud">
      {speaking ? (
        <button type="button" onClick={stopSpeaking} className="rounded-full border border-current/30 px-3 py-1 opacity-80 hover:opacity-100" aria-label="Stop reading">
          ■ Stop
        </button>
      ) : (
        <button type="button" onClick={() => speakMessage(id, text, { voiceURI: settings.voiceURI, rate: settings.rate })} className="rounded-full border border-current/30 px-3 py-1 opacity-80 hover:opacity-100" aria-label="Replay this reply">
          ▶ Replay
        </button>
      )}
    </div>
  );
}

const HANDS_FREE_STATUS: Record<HandsFreeState, { icon: string; text: string; className: string }> = {
  off: { icon: "", text: "", className: "" },
  listening: { icon: "🎙", text: "Listening… just talk", className: "border-red-600 bg-red-500/10" },
  thinking: { icon: "⏳", text: "The tutor is thinking…", className: "border-blue-600 bg-blue-500/10" },
  speaking: { icon: "🔊", text: "The tutor is speaking. Talk to interrupt", className: "border-green-600 bg-green-500/10" },
  paused: { icon: "⏸", text: "Paused", className: "border-black/30 dark:border-white/30" },
};

/** Hands-free (S31): the on/off switch, a clear indicator of what's happening, and one tap to pause. */
function HandsFreeBar({
  state,
  note,
  disabled,
  onToggle,
  onPause,
}: {
  state: HandsFreeState;
  note: string | null;
  disabled: boolean;
  onToggle: () => void;
  onPause: () => void;
}) {
  const on = state !== "off";
  const status = HANDS_FREE_STATUS[state];
  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={onToggle}
        disabled={disabled}
        aria-pressed={on}
        className={`rounded-full border px-3 py-1.5 text-sm ${on ? "border-blue-600 bg-blue-600 text-white" : "hover:bg-black/5 dark:hover:bg-white/10"}`}
      >
        🎧 Hands-free {on ? "on" : "off"}
      </button>
      {on && (
        <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 px-4 py-3 ${status.className}`}>
          <p role="status" aria-live="polite" className="flex items-center gap-2 text-lg font-medium" data-hands-free={state}>
            <span aria-hidden="true" className={state === "listening" ? "animate-pulse" : ""}>
              {status.icon}
            </span>
            {status.text}
            {note && <span className="text-sm font-normal opacity-80">· {note}</span>}
          </p>
          <button type="button" onClick={onPause} className="rounded-lg border border-current px-4 py-2 text-base font-medium">
            {state === "paused" ? "▶ Carry on" : "⏸ Pause"}
          </button>
        </div>
      )}
    </div>
  );
}
