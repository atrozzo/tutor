"use client";

import { useActionState, useId, useState } from "react";
import { overrideScoreAction, type OverrideState } from "@/app/actions/grades";
import { useHydrated } from "@/components/useHydrated";

/** "Change mark": a whole number from 0 to the question's marks, and a note saying why (S24). */
export function OverrideForm({ quizId, questionId, score, maxMarks }: { quizId: number; questionId: number; score: number; maxMarks: number }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState<OverrideState, FormData>(async (prev, form) => {
    const res = await overrideScoreAction(prev, form);
    if (res.ok) setOpen(false);
    return res;
  }, {});
  const hydrated = useHydrated();
  const id = useId();

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} disabled={!hydrated} className="rounded-md border px-3 py-1 text-sm">
        Change mark
      </button>
    );
  }
  return (
    <form action={action} className="space-y-2 rounded-lg border border-black/15 dark:border-white/20 px-3 py-3 text-sm" aria-label="Change mark">
      <input type="hidden" name="quizId" value={quizId} />
      <input type="hidden" name="questionId" value={questionId} />
      <label htmlFor={`${id}-score`} className="block font-medium">
        New mark (0–{maxMarks})
      </label>
      <input
        id={`${id}-score`}
        name="score"
        type="number"
        min={0}
        max={maxMarks}
        step={1}
        defaultValue={score}
        required
        className="w-24 rounded-md border border-black/20 dark:border-white/25 bg-transparent px-2 py-1"
      />
      <label htmlFor={`${id}-note`} className="block font-medium">
        Note (why you changed it — your child sees this)
      </label>
      <textarea
        id={`${id}-note`}
        name="note"
        required
        minLength={3}
        maxLength={500}
        rows={2}
        className="w-full rounded-md border border-black/20 dark:border-white/25 bg-transparent px-2 py-1"
      />
      {state.error && (
        <p role="alert" className="text-red-700 dark:text-red-400">
          {state.error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className="rounded-md bg-blue-600 px-3 py-1.5 text-white disabled:opacity-60">
          {pending ? "Saving…" : "Save mark"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="rounded-md border px-3 py-1.5">
          Cancel
        </button>
      </div>
    </form>
  );
}
