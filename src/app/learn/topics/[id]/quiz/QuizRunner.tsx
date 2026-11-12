"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { saveAnswerAction, submitQuizAction } from "@/app/actions/quiz";
import { MicButton, useDictation, useSpeechAvailability, VoiceHint } from "@/components/Dictation";
import { speakMessage, stopSpeaking, useCanSpeak, useSpeakingId } from "@/components/readAloud";
import { useVoiceSettings, VoiceSettingsPanel } from "@/components/voiceSettings";
import { Markdown } from "@/components/Markdown";
import { buttonClass, inputClass } from "@/components/ui";
import { useHydrated } from "@/components/useHydrated";
import { AnswerPhoto } from "@/components/AnswerPhoto";
import { shrinkPhoto } from "@/lib/shrinkPhoto";
import type { QuestionKind } from "@/db/enums";
import type { StudentAnswer, StudentQuestion } from "@/lib/quiz/service";

const KIND_LABEL: Record<QuestionKind, string> = {
  multiple_choice: "Multiple choice",
  short_answer: "Short answer",
  worked_problem: "Worked problem",
};
const MAX_CHARS = 5000;
const SAVE_DELAY_MS = 500;

type SaveState = "saved" | "saving" | "error";

function answered(a: StudentAnswer | undefined): boolean {
  return !!a && (a.selectedOption !== null || !!a.text?.trim());
}

/**
 * Answer the quiz one question per screen (S16): progress, back/next, a review
 * screen, then submit. Every change is saved on the server as the student goes,
 * so answers survive a reload; the open question is kept in the address (?q=3).
 */
export function QuizRunner({
  quizId,
  questions,
  initialAnswers,
  initialIndex,
}: {
  quizId: number;
  questions: StudentQuestion[];
  initialAnswers: Record<number, StudentAnswer>;
  /** 0-based; questions.length is the review screen. */
  initialIndex: number;
}) {
  const hydrated = useHydrated();
  const [index, setIndex] = useState(Math.min(Math.max(initialIndex, 0), questions.length));
  const [answers, setAnswers] = useState(initialAnswers);
  const [saveState, setSaveState] = useState<Record<number, SaveState>>({});
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  /** The question whose photo is being read (S32), and a counter so a new photo isn't served from the cache. */
  const [readingPhoto, setReadingPhoto] = useState<number | null>(null);
  const [photoVersion, setPhotoVersion] = useState(0);
  const pending = useRef(new Map<number, { answer: { selectedOption: number } | { text: string }; timer?: ReturnType<typeof setTimeout> }>());

  const micAvailability = useSpeechAvailability();
  const { settings: voiceSettings } = useVoiceSettings();
  const canSpeak = useCanSpeak() && voiceSettings.mode === "voice";
  // Reading stops when the student moves to another question, or leaves.
  useEffect(() => {
    stopSpeaking();
  }, [index]);
  useEffect(() => () => stopSpeaking(), []);

  const total = questions.length;
  const reviewing = index === total;
  const question = questions[index];
  const answeredCount = questions.filter((q) => answered(answers[q.id])).length;

  // Keep the open question in the address, so a reload comes back to it.
  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("q", String(index + 1));
    window.history.replaceState(window.history.state, "", url);
  }, [index]);

  // Send the latest unsaved answer for one question.
  const send = useCallback(
    async (questionId: number) => {
      const entry = pending.current.get(questionId);
      if (!entry) return true;
      clearTimeout(entry.timer);
      pending.current.delete(questionId);
      setSaveState((s) => ({ ...s, [questionId]: "saving" }));
      try {
        const result = await saveAnswerAction(quizId, questionId, entry.answer);
        if (!result.ok) {
          setError(result.error);
          setSaveState((s) => ({ ...s, [questionId]: "error" }));
          return false;
        }
        // A newer change may be waiting; it shows "saving" until it's sent.
        if (!pending.current.has(questionId)) setSaveState((s) => ({ ...s, [questionId]: "saved" }));
        return true;
      } catch {
        // Offline or the server restarted: keep the answer (unless a newer one is waiting) and try again on the next move.
        if (!pending.current.has(questionId)) pending.current.set(questionId, { answer: entry.answer });
        setSaveState((s) => ({ ...s, [questionId]: "error" }));
        return false;
      }
    },
    [quizId],
  );

  // Saves for one question go one at a time, so an older answer can never land after a newer one.
  const inflight = useRef(new Map<number, Promise<boolean>>());
  const save = useCallback(
    (questionId: number) => {
      const previous = inflight.current.get(questionId) ?? Promise.resolve(true);
      const next = previous.then(() => send(questionId));
      inflight.current.set(questionId, next);
      void next.finally(() => {
        if (inflight.current.get(questionId) === next) inflight.current.delete(questionId);
      });
      return next;
    },
    [send],
  );

  const saveAll = useCallback(async () => {
    const ids = new Set([...pending.current.keys(), ...inflight.current.keys()]);
    const results = await Promise.all([...ids].map((id) => save(id)));
    return results.every(Boolean);
  }, [save]);

  // Send anything not yet saved when the page is hidden or closed.
  useEffect(() => {
    const flush = () => void saveAll();
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", flush);
    };
  }, [saveAll]);

  function change(q: StudentQuestion, answer: { selectedOption: number } | { text: string }) {
    setError(null);
    setAnswers((a) => ({
      ...a,
      [q.id]:
        "selectedOption" in answer
          ? { selectedOption: answer.selectedOption, text: null }
          : // Correcting the steps read from a photo keeps the photo; clearing the answer drops it.
            { selectedOption: null, text: answer.text, photo: !!a[q.id]?.photo && !!answer.text.trim() },
    }));
    const previous = pending.current.get(q.id);
    clearTimeout(previous?.timer);
    setSaveState((s) => ({ ...s, [q.id]: "saving" }));
    // A choice is saved at once; typing is saved after a short pause.
    const delay = "selectedOption" in answer ? 0 : SAVE_DELAY_MS;
    pending.current.set(q.id, { answer, timer: setTimeout(() => void save(q.id), delay) });
  }

  /** Answer a worked problem with a photo of the working (S32): the AI reads it and the steps become the answer. */
  async function answerWithPhoto(q: StudentQuestion, file: File) {
    setError(null);
    setReadingPhoto(q.id);
    try {
      // Anything typed is saved first, so it can't land after (and over) the steps from the photo.
      await save(q.id);
      const body = await shrinkPhoto(file);
      const res = await fetch(`/api/quizzes/${quizId}/answers/${q.id}/photo`, { method: "PUT", body });
      const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
      if (!res.ok || !data.text) {
        setError(data.error ?? "The photo couldn't be read. Try again.");
        return;
      }
      // Typed working that failed to save must not be retried over the steps from the photo.
      clearTimeout(pending.current.get(q.id)?.timer);
      pending.current.delete(q.id);
      setAnswers((a) => ({ ...a, [q.id]: { selectedOption: null, text: data.text!, photo: true } }));
      setSaveState((s) => ({ ...s, [q.id]: "saved" }));
      setPhotoVersion((v) => v + 1);
    } catch {
      setError("The photo couldn't be sent. Check your connection and try again.");
    } finally {
      setReadingPhoto(null);
    }
  }

  async function go(to: number) {
    if (question) await save(question.id);
    setError(null);
    setIndex(to);
  }

  async function submit() {
    setSubmitting(true);
    setError(null);
    if (!(await saveAll())) {
      setError((e) => e ?? "Some answers couldn't be saved. Check your connection and try again.");
      setSubmitting(false);
      return;
    }
    const result = await submitQuizAction(quizId);
    if (!result.ok) {
      setError(result.error);
      setSubmitting(false);
    }
    // On success the page re-renders as submitted.
  }

  const state = question ? saveState[question.id] : undefined;

  return (
    <div className="space-y-5">
      <VoiceSettingsPanel micAvailable={micAvailability === "available"} />
      <div className="space-y-2">
        <p className="flex justify-between text-sm font-medium">
          <span>{reviewing ? "Review your answers" : `Question ${index + 1} of ${total}`}</span>
          <span className="opacity-70">
            {answeredCount} of {total} answered
          </span>
        </p>
        <div
          role="progressbar"
          aria-label="Quiz progress"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={answeredCount}
          className="h-2 overflow-hidden rounded-full bg-black/10 dark:bg-white/15"
        >
          <div className="h-full bg-blue-600 transition-all" style={{ width: `${(answeredCount / total) * 100}%` }} />
        </div>
        <nav aria-label="Questions" className="flex flex-wrap gap-1.5">
          {questions.map((q, i) => (
            <button
              key={q.id}
              type="button"
              onClick={() => go(i)}
              disabled={!hydrated || submitting || readingPhoto !== null}
              aria-current={i === index ? "step" : undefined}
              aria-label={`Question ${i + 1}${answered(answers[q.id]) ? ", answered" : ""}`}
              className={`h-8 w-8 rounded-full border text-sm ${
                i === index ? "border-blue-600 ring-2 ring-blue-500" : "border-black/20 dark:border-white/25"
              } ${answered(answers[q.id]) ? "bg-blue-600 text-white" : ""}`}
            >
              {i + 1}
            </button>
          ))}
        </nav>
      </div>

      {question ? (
        <section aria-label={`Question ${index + 1}`} className="space-y-3 rounded-xl border border-black/15 dark:border-white/20 px-4 py-4">
          <p className="text-sm opacity-70">
            {KIND_LABEL[question.kind]} · {question.maxMarks} {question.maxMarks === 1 ? "mark" : "marks"}
          </p>
          <Markdown text={question.prompt} />
          {canSpeak && <ReadQuestion question={question} />}
          <AnswerInput
            question={question}
            answer={answers[question.id]}
            disabled={!hydrated || submitting || readingPhoto !== null}
            onChange={(a) => change(question, a)}
            photo={{ quizId, version: photoVersion, reading: readingPhoto === question.id, onPhoto: (file) => answerWithPhoto(question, file) }}
          />
          <p className="text-xs opacity-70" aria-live="polite" data-save-state={state ?? "idle"}>
            {state === "saving" ? "Saving…" : state === "saved" ? "Saved" : state === "error" ? "Not saved yet — it will be retried." : " "}
          </p>
        </section>
      ) : (
        <section aria-label="Review" className="space-y-3">
          <ol className="space-y-2">
            {questions.map((q, i) => (
              <li key={q.id} className="flex items-center justify-between gap-3 rounded-lg border border-black/10 dark:border-white/15 px-3 py-2">
                <span>
                  Question {i + 1} · {KIND_LABEL[q.kind]}
                </span>
                <span className={answered(answers[q.id]) ? "text-green-700 dark:text-green-400" : "font-medium text-amber-700 dark:text-amber-400"}>
                  {answered(answers[q.id]) ? "Answered" : "Not answered"}
                </span>
              </li>
            ))}
          </ol>
          {answeredCount < total && (
            <p role="note">
              {total - answeredCount} {total - answeredCount === 1 ? "question isn't" : "questions aren't"} answered yet. You can go back,
              or submit anyway (unanswered questions get no marks).
            </p>
          )}
          <p className="text-sm opacity-80">Once you submit, your answers can&apos;t be changed.</p>
        </section>
      )}

      {error && (
        <p role="alert" className="text-red-700 dark:text-red-400">
          {error}
        </p>
      )}

      <div className="flex flex-wrap justify-between gap-3">
        <button
          type="button"
          onClick={() => go(index - 1)}
          disabled={!hydrated || index === 0 || submitting || readingPhoto !== null}
          className="rounded-lg border px-5 py-3 disabled:opacity-40"
        >
          Back
        </button>
        {reviewing ? (
          <button type="button" onClick={submit} disabled={!hydrated || submitting || readingPhoto !== null} className={buttonClass}>
            {submitting ? "Submitting…" : "Submit quiz"}
          </button>
        ) : (
          <button type="button" onClick={() => go(index + 1)} disabled={!hydrated || submitting || readingPhoto !== null} className={buttonClass}>
            {index === total - 1 ? "Review answers" : "Next"}
          </button>
        )}
      </div>
    </div>
  );
}

type PhotoProps = { quizId: number; version: number; reading: boolean; onPhoto: (file: File) => void };

function AnswerInput({
  question,
  answer,
  disabled,
  onChange,
  photo,
}: {
  question: StudentQuestion;
  answer: StudentAnswer | undefined;
  disabled: boolean;
  onChange: (a: { selectedOption: number } | { text: string }) => void;
  photo: PhotoProps;
}) {
  if (question.kind === "multiple_choice" && question.options) {
    return (
      <fieldset className="space-y-2">
        <legend className="sr-only">Choose one answer</legend>
        {question.options.map((option, i) => (
          <label
            key={i}
            className="flex cursor-pointer items-start gap-3 rounded-lg border border-black/15 dark:border-white/20 px-3 py-2 has-[:checked]:border-blue-600 has-[:checked]:bg-blue-600/10"
          >
            <input
              type="radio"
              name={`q${question.id}`}
              value={i}
              checked={answer?.selectedOption === i}
              onChange={() => onChange({ selectedOption: i })}
              disabled={disabled}
              aria-label={`Option ${String.fromCharCode(65 + i)}`}
              className="mt-1.5"
            />
            <span className="font-medium">{String.fromCharCode(65 + i)}.</span>
            <span className="flex-1">
              <Markdown text={option} />
            </span>
          </label>
        ))}
      </fieldset>
    );
  }

  return (
    <TextAnswer
      key={question.id}
      question={question}
      text={answer?.text ?? ""}
      hasPhoto={!!answer?.photo}
      disabled={disabled}
      onChange={onChange}
      photo={photo}
    />
  );
}

/** Short answer or worked problem: typed, or spoken with the mic (S20). */
function TextAnswer({
  question,
  text,
  hasPhoto,
  disabled,
  onChange,
  photo,
}: {
  question: StudentQuestion;
  text: string;
  hasPhoto: boolean;
  disabled: boolean;
  onChange: (a: { text: string }) => void;
  photo: PhotoProps;
}) {
  const worked = question.kind === "worked_problem";
  const { settings } = useVoiceSettings();
  const availability = useSpeechAvailability();
  // Text-only mode (S22): no mic and no hint.
  const voice = settings.mode === "voice" ? availability : null;
  const dictation = useDictation({ value: text, setValue: (t) => onChange({ text: t }) });
  const { listening, stop: stopListening } = dictation;
  useEffect(() => {
    if (!voice && listening) stopListening();
  }, [voice, listening, stopListening]);
  return (
    <div className="space-y-2">
      <label htmlFor={`answer-${question.id}`} className="block font-medium">
        {worked ? "Your working" : "Your answer"}
      </label>
      {worked && (
        <p id={`hint-${question.id}`} className="text-sm opacity-75">
          Write each step on its own line. For maths use dollar signs, e.g. $x^2 + 3 = 7$. Or take a photo of your working on paper.
        </p>
      )}
      {worked && <PhotoButtons disabled={disabled} reading={photo.reading} replacing={!!text.trim()} onPhoto={photo.onPhoto} />}
      {photo.reading && (
        <p role="status" className="text-sm">
          Reading your working…
        </p>
      )}
      {worked && hasPhoto && !photo.reading && (
        <div role="region" aria-label="Your photo" className="space-y-2 rounded-lg border border-blue-600/40 bg-blue-600/5 px-3 py-2">
          <p className="text-sm">
            <strong>Check the steps below match your photo.</strong> Fix anything that was read wrong before you submit: the steps are
            what gets marked.
          </p>
          <AnswerPhoto quizId={photo.quizId} questionId={question.id} version={photo.version} label="Photo of your working" />
        </div>
      )}
      <div className="flex items-end gap-2">
        <textarea
          id={`answer-${question.id}`}
          value={text}
          onChange={(e) => onChange({ text: e.target.value })}
          disabled={disabled}
          maxLength={MAX_CHARS}
          rows={worked ? 10 : 4}
          aria-describedby={worked ? `hint-${question.id}` : undefined}
          className={`${inputClass} ${worked ? "font-mono text-sm" : ""}`}
        />
        {voice === "available" && (
          <MicButton listening={dictation.listening} onStart={dictation.start} onStop={dictation.stop} disabled={disabled} />
        )}
      </div>
      {dictation.listening && (
        <p role="status" className="text-sm text-red-700 dark:text-red-400">
          Listening… tap the mic (or let go) when you&apos;ve finished.
        </p>
      )}
      {dictation.error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {dictation.error}
        </p>
      )}
      {voice && voice !== "available" && <VoiceHint availability={voice} />}
      {worked && text.trim() && (
        <div role="region" aria-label="Preview" className="rounded-lg bg-black/5 dark:bg-white/10 px-3 py-2">
          <p className="text-xs font-medium opacity-70">Preview</p>
          {/* Each line of working on its own line. */}
          <Markdown text={text.replace(/\n/g, "  \n")} />
        </div>
      )}
    </div>
  );
}

/** Take a photo of the working (camera on a phone or tablet) or choose one already taken (S32). */
function PhotoButtons({
  disabled,
  reading,
  replacing,
  onPhoto,
}: {
  disabled: boolean;
  reading: boolean;
  replacing: boolean;
  onPhoto: (file: File) => void;
}) {
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);
  function picked(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // the same photo can be chosen again
    if (!file) return;
    if (replacing && !window.confirm("Replace your working with the steps from this photo?")) return;
    onPhoto(file);
  }
  const off = disabled || reading;
  return (
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={() => camera.current?.click()} disabled={off} className="rounded-lg border px-3 py-2 text-sm disabled:opacity-40">
        📷 Take a photo
      </button>
      <button type="button" onClick={() => library.current?.click()} disabled={off} className="rounded-lg border px-3 py-2 text-sm disabled:opacity-40">
        Upload a photo
      </button>
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={picked} aria-label="Camera for a photo" />
      <input ref={library} type="file" accept="image/*,.heic,.heif" hidden onChange={picked} aria-label="Choose a photo" />
    </div>
  );
}

/** In voice mode, the question (and its options) can be read aloud (S22). */
function ReadQuestion({ question }: { question: StudentQuestion }) {
  const { settings } = useVoiceSettings();
  const speakingId = useSpeakingId();
  const id = -1000 - question.id;
  const text = question.options
    ? `${question.prompt}\n\n${question.options.map((o, i) => `${String.fromCharCode(65 + i)}: ${o}`).join("\n")}`
    : question.prompt;
  return speakingId === id ? (
    <button type="button" onClick={stopSpeaking} className="rounded-full border px-3 py-1 text-sm" aria-label="Stop reading">
      ■ Stop
    </button>
  ) : (
    <button
      type="button"
      onClick={() => speakMessage(id, text, { voiceURI: settings.voiceURI, rate: settings.rate })}
      className="rounded-full border px-3 py-1 text-sm"
      aria-label="Read the question aloud"
    >
      ▶ Read the question
    </button>
  );
}
