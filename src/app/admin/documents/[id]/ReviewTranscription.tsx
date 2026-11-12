"use client";

import { useDeferredValue, useState } from "react";
import { approveTranscriptionAction, transcribeAction } from "@/app/actions/documents";
import { Markdown } from "@/components/Markdown";
import { buttonClass } from "@/components/ui";
import { useHydrated } from "@/components/useHydrated";

const PREVIEW_CHARS = 20_000;

/**
 * Check and correct an AI transcription (S29): edit the text (maths in LaTeX),
 * see it rendered as the tutor will show it, then Save and use.
 */
export function ReviewTranscription({ id, subjectId, initial, approved }: { id: number; subjectId: number; initial: string; approved: boolean }) {
  const [text, setText] = useState(initial);
  const preview = useDeferredValue(text);
  const hydrated = useHydrated();
  return (
    <div className="space-y-4">
      <form action={approveTranscriptionAction} className="space-y-3">
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="subjectId" value={subjectId} />
        <label htmlFor="transcription" className="block font-medium">
          Transcription
        </label>
        <p id="transcription-hint" className="text-sm opacity-75">
          Compare it with the original and fix anything wrong. Maths is written in LaTeX between dollar signs, e.g. $x^2 + 3 = 7$; the preview
          below shows how it will look.
        </p>
        <textarea
          id="transcription"
          name="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-describedby="transcription-hint"
          rows={18}
          className="w-full rounded-lg border border-black/20 dark:border-white/25 bg-transparent p-3 font-mono text-sm"
        />
        <div className="flex flex-wrap gap-3">
          <button type="submit" disabled={!hydrated || !text.trim()} className={buttonClass}>
            {approved ? "Save changes" : "Save and use"}
          </button>
        </div>
      </form>
      <form action={transcribeAction}>
        <input type="hidden" name="id" value={id} />
        {!approved && (
          <button type="submit" className="rounded-md border px-3 py-1.5 text-sm">
            Transcribe again
          </button>
        )}
      </form>
      <section aria-label="Preview" className="space-y-2 rounded-lg border border-black/15 dark:border-white/20 p-4">
        <p className="text-sm font-medium opacity-70">Preview</p>
        <Markdown text={preview.slice(0, PREVIEW_CHARS)} />
        {preview.length > PREVIEW_CHARS && <p className="text-sm opacity-70">Preview shows the first {PREVIEW_CHARS.toLocaleString("en-IE")} characters.</p>}
      </section>
    </div>
  );
}
