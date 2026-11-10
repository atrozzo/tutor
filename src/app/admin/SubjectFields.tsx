"use client";

import { FieldError, inputClass } from "@/components/ui";
import { SUBJECT_CYCLES, SUBJECT_LEVELS } from "@/db/enums";

export type SubjectDefaults = { name?: string; cycle?: string; level?: string; notes?: string | null };

/** The shared inputs of the add and edit subject forms. */
export function SubjectFields({
  defaults = {},
  errors = {},
  idPrefix,
}: {
  defaults?: SubjectDefaults;
  errors?: Record<string, string>;
  idPrefix: string;
}) {
  return (
    <div className="space-y-3">
      <label className="block space-y-1">
        <span className="text-sm font-medium">Subject name</span>
        <input
          name="name"
          defaultValue={defaults.name}
          placeholder="e.g. Maths"
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={errors.name ? `${idPrefix}-name-error` : undefined}
          className={inputClass}
        />
        <FieldError id={`${idPrefix}-name-error`} message={errors.name} />
      </label>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="text-sm font-medium">Cycle</span>
          <select name="cycle" defaultValue={defaults.cycle ?? ""} className={inputClass}>
            <option value="" disabled>
              Choose…
            </option>
            {SUBJECT_CYCLES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <FieldError message={errors.cycle} />
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium">Level</span>
          <select name="level" defaultValue={defaults.level ?? ""} className={inputClass}>
            <option value="" disabled>
              Choose…
            </option>
            {SUBJECT_LEVELS.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
          <FieldError message={errors.level} />
        </label>
      </div>

      <label className="block space-y-1">
        <span className="text-sm font-medium">Notes for the tutor (optional)</span>
        <textarea
          name="notes"
          rows={3}
          defaultValue={defaults.notes ?? ""}
          placeholder="e.g. Exam in June. Needs extra practice with algebra."
          className={inputClass}
        />
        <FieldError message={errors.notes} />
      </label>
    </div>
  );
}
