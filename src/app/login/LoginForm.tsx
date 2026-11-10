"use client";

import { useActionState, useState } from "react";
import { loginAction, type LoginState } from "@/app/actions/auth";
import { buttonClass, inputClass } from "@/components/ui";
import { useHydrated } from "@/components/useHydrated";
import type { LoginProfile } from "@/lib/auth/accounts";

const initialState: LoginState = {};

export function LoginForm({ profiles }: { profiles: LoginProfile[] }) {
  const [state, formAction, pending] = useActionState(loginAction, initialState);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const selected = profiles.find((p) => p.id === selectedId);
  const hydrated = useHydrated();

  return (
    <div className="space-y-6">
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-3" aria-label="People">
        {profiles.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              onClick={() => setSelectedId(p.id)}
              disabled={!hydrated}
              aria-pressed={selectedId === p.id}
              className={
                "w-full rounded-xl border px-4 py-5 text-left text-lg font-medium transition " +
                (selectedId === p.id
                  ? "border-blue-600 ring-2 ring-blue-600"
                  : "border-black/20 dark:border-white/25 hover:bg-black/5 dark:hover:bg-white/10")
              }
            >
              {p.displayName}
              <span className="block text-sm font-normal opacity-60">{p.role === "parent" ? "Parent" : "Student"}</span>
            </button>
          </li>
        ))}
      </ul>

      {selected && (
        <form action={formAction} className="space-y-3">
          <input type="hidden" name="userId" value={selected.id} />
          <label className="block space-y-1">
            <span className="text-sm font-medium">
              {selected.secretKind === "pin" ? "PIN" : "Password"} for {selected.displayName}
            </span>
            <input
              key={selected.id}
              name="secret"
              type="password"
              inputMode={selected.secretKind === "pin" ? "numeric" : undefined}
              autoComplete="current-password"
              autoFocus
              required
              className={inputClass}
            />
          </label>
          {state.error && (
            <p role="alert" className="text-red-600 dark:text-red-400">
              {state.error}
            </p>
          )}
          <button type="submit" className={buttonClass} disabled={pending}>
            {pending ? "Signing in…" : "Sign in"}
          </button>
        </form>
      )}
    </div>
  );
}
