"use client";

import { useActionState, useState } from "react";
import { setupAction, type SetupState } from "@/app/actions/auth";
import { buttonClass, FieldError, inputClass } from "@/components/ui";

const initialState: SetupState = {};

export function SetupForm({ schoolYears }: { schoolYears: string[] }) {
  const [state, formAction, pending] = useActionState(setupAction, initialState);
  const e = state.errors ?? {};

  return (
    <form action={formAction} className="space-y-8" noValidate>
      <fieldset className="space-y-3">
        <legend className="text-lg font-semibold">You (parent)</legend>
        <Field label="Your name" name="parent.displayName" error={e["parent.displayName"]} autoComplete="name" />
        <Field
          label="Password (at least 8 characters)"
          name="parent.password"
          type="password"
          error={e["parent.password"]}
          autoComplete="new-password"
        />
        <Field
          label="Confirm password"
          name="parent.confirmPassword"
          type="password"
          error={e["parent.confirmPassword"]}
          autoComplete="new-password"
        />
      </fieldset>

      {[0, 1].map((i) => (
        <StudentFields key={i} index={i} schoolYears={schoolYears} errors={e} />
      ))}

      <FieldError message={e["students"]} />
      {state.message && (
        <p role="alert" className="text-red-600 dark:text-red-400">
          {state.message}
        </p>
      )}
      <button type="submit" className={buttonClass} disabled={pending}>
        {pending ? "Creating accounts…" : "Create accounts"}
      </button>
    </form>
  );
}

function StudentFields({
  index,
  schoolYears,
  errors,
}: {
  index: number;
  schoolYears: string[];
  errors: Record<string, string>;
}) {
  const [kind, setKind] = useState<"pin" | "password">("pin");
  const p = `students.${index}`;

  return (
    <fieldset className="space-y-3">
      <legend className="text-lg font-semibold">Student {index + 1}</legend>
      <Field label="Name" name={`${p}.displayName`} error={errors[`${p}.displayName`]} />

      <label className="block space-y-1">
        <span className="text-sm font-medium">School year</span>
        <select name={`${p}.schoolYear`} className={inputClass} defaultValue="">
          <option value="" disabled>
            Choose…
          </option>
          {schoolYears.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
        <FieldError message={errors[`${p}.schoolYear`]} />
      </label>

      <div className="space-y-1">
        <span className="text-sm font-medium">Signs in with</span>
        <div className="flex gap-4">
          {(["pin", "password"] as const).map((k) => (
            <label key={k} className="flex items-center gap-2">
              <input
                type="radio"
                name={`${p}.secretKind`}
                value={k}
                checked={kind === k}
                onChange={() => setKind(k)}
              />
              {k === "pin" ? "PIN (4–8 digits)" : "Password"}
            </label>
          ))}
        </div>
      </div>

      <Field
        key={kind}
        label={kind === "pin" ? "PIN" : "Password (at least 8 characters)"}
        name={`${p}.secret`}
        type="password"
        inputMode={kind === "pin" ? "numeric" : undefined}
        error={errors[`${p}.secret`]}
        autoComplete="new-password"
      />
    </fieldset>
  );
}

function Field({
  label,
  name,
  error,
  type = "text",
  inputMode,
  autoComplete,
}: {
  label: string;
  name: string;
  error?: string;
  type?: string;
  inputMode?: "numeric";
  autoComplete?: string;
}) {
  const errorId = `${name}-error`;
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium">{label}</span>
      <input
        name={name}
        type={type}
        inputMode={inputMode}
        autoComplete={autoComplete}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className={inputClass}
      />
      <FieldError id={errorId} message={error} />
    </label>
  );
}
