"use client";

import { useActionState, useEffect, useRef } from "react";
import { addTopicAction, updateTopicAction, type TopicFormState } from "@/app/actions/topics";
import { buttonClass, FieldError, inputClass } from "@/components/ui";

const initialState: TopicFormState = {};

function TopicFields({
  defaults,
  errors = {},
  idPrefix,
}: {
  defaults?: { title: string; objectives: string[] };
  errors?: Record<string, string>;
  idPrefix: string;
}) {
  return (
    <div className="space-y-3">
      <label className="block space-y-1">
        <span className="text-sm font-medium">Title</span>
        <input name="title" defaultValue={defaults?.title} className={inputClass} aria-describedby={`${idPrefix}-title-err`} />
        <FieldError id={`${idPrefix}-title-err`} message={errors.title} />
      </label>
      <label className="block space-y-1">
        <span className="text-sm font-medium">Learning objectives (one per line)</span>
        <textarea name="objectives" rows={5} defaultValue={defaults?.objectives.join("\n")} className={inputClass} />
        <FieldError message={errors.objectives} />
      </label>
    </div>
  );
}

/** Edit a topic's title and objectives (inside the topic's "Edit" panel). */
export function EditTopicForm({ topic }: { topic: { id: number; title: string; objectives: string[] } }) {
  const [state, formAction, pending] = useActionState(updateTopicAction, initialState);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const details = ref.current?.closest("details");
    if (state.ok && details) details.open = false;
  }, [state]);

  return (
    <form ref={ref} action={formAction} className="mt-3 space-y-3">
      <input type="hidden" name="id" value={topic.id} />
      <TopicFields idPrefix={`t${topic.id}`} defaults={topic} errors={state.errors} />
      {state.message && <p role="alert" className="text-red-600">{state.message}</p>}
      <button type="submit" className={buttonClass} disabled={pending}>
        {pending ? "Saving…" : "Save topic"}
      </button>
    </form>
  );
}

/** Parent adds a topic of their own (it starts as a draft). */
export function AddTopicForm({ subjectId }: { subjectId: number }) {
  const [state, formAction, pending] = useActionState(addTopicAction, initialState);
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (state.ok && ref.current) ref.current.open = false;
  }, [state]);

  return (
    <details ref={ref} className="rounded-lg border border-black/15 dark:border-white/20 p-3">
      <summary className="cursor-pointer font-medium">Add a topic</summary>
      <form action={formAction} className="mt-3 space-y-3">
        <input type="hidden" name="subjectId" value={subjectId} />
        <TopicFields idPrefix="new" errors={state.errors} />
        {state.message && <p role="alert" className="text-red-600">{state.message}</p>}
        <button type="submit" className={buttonClass} disabled={pending}>
          {pending ? "Adding…" : "Add topic"}
        </button>
      </form>
    </details>
  );
}
