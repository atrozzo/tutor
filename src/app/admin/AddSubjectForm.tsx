"use client";

import { useActionState, useEffect, useRef } from "react";
import { createSubjectAction, type SubjectFormState } from "@/app/actions/subjects";
import { buttonClass } from "@/components/ui";
import { SubjectFields } from "./SubjectFields";

const initialState: SubjectFormState = {};

export function AddSubjectForm({ studentId, studentName }: { studentId: number; studentName: string }) {
  const [state, formAction, pending] = useActionState(createSubjectAction, initialState);
  const detailsRef = useRef<HTMLDetailsElement>(null);

  // Close the panel after a successful add (React resets the form fields).
  useEffect(() => {
    if (state.ok && detailsRef.current) detailsRef.current.open = false;
  }, [state]);

  return (
    <details ref={detailsRef} className="rounded-lg border border-black/15 dark:border-white/20 p-3">
      <summary className="cursor-pointer font-medium">Add a subject for {studentName}</summary>
      <form action={formAction} className="mt-3 space-y-3">
        <input type="hidden" name="studentId" value={studentId} />
        <SubjectFields idPrefix={`add-${studentId}`} errors={state.errors} />
        {state.message && (
          <p role="alert" className="text-red-600 dark:text-red-400">
            {state.message}
          </p>
        )}
        <button type="submit" className={buttonClass} disabled={pending}>
          {pending ? "Adding…" : "Add subject"}
        </button>
      </form>
    </details>
  );
}
