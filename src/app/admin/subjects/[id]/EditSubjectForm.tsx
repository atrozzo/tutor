"use client";

import { useActionState } from "react";
import { updateSubjectAction, type SubjectFormState } from "@/app/actions/subjects";
import { buttonClass } from "@/components/ui";
import type { Subject } from "@/db/schema";
import { SubjectFields } from "../../SubjectFields";

const initialState: SubjectFormState = {};

export function EditSubjectForm({ subject }: { subject: Subject }) {
  const [state, formAction, pending] = useActionState(updateSubjectAction, initialState);

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="id" value={subject.id} />
      <SubjectFields idPrefix="edit" defaults={subject} errors={state.errors} />
      {state.message && (
        <p role="alert" className="text-red-600 dark:text-red-400">
          {state.message}
        </p>
      )}
      <button type="submit" className={buttonClass} disabled={pending}>
        {pending ? "Saving…" : "Save changes"}
      </button>
    </form>
  );
}
