"use client";

import { useActionState } from "react";
import { setProviderAction, type ProviderState } from "@/app/actions/usage";
import { useHydrated } from "@/components/useHydrated";
import type { AiProvider } from "@/lib/ai/client";

type Option = { value: AiProvider; label: string; models: string; configured: boolean };

/** Which AI runs the tutor chat (ADR-10): radio buttons and Save. Providers without a key are shown but can't be chosen. */
export function ProviderForm({ current, options }: { current: AiProvider; options: Option[] }) {
  const [state, action, pending] = useActionState<ProviderState, FormData>(setProviderAction, {});
  const hydrated = useHydrated();
  return (
    <form action={action} className="space-y-3" aria-label="AI provider">
      <fieldset className="space-y-2">
        <legend className="font-medium">AI for the tutor chat, on-topic check and session notes</legend>
        {options.map((o) => (
          <label key={o.value} className={`flex items-start gap-2 ${o.configured ? "" : "opacity-60"}`}>
            <input type="radio" name="provider" value={o.value} defaultChecked={o.value === current} disabled={!o.configured} className="mt-1.5" />
            <span>
              {o.label} <span className="text-sm opacity-70">({o.models})</span>
              {!o.configured && <span className="block text-sm">Needs {o.value === "openai" ? "OPENAI_API_KEY" : "ANTHROPIC_API_KEY"} in the .env file.</span>}
            </span>
          </label>
        ))}
      </fieldset>
      <button type="submit" disabled={!hydrated || pending} className="rounded-md bg-blue-600 px-4 py-2 text-white disabled:opacity-60">
        {pending ? "Saving…" : "Save AI choice"}
      </button>
      {state.error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {state.error}
        </p>
      )}
      {state.ok && !pending && (
        <p role="status" className="text-sm text-green-700 dark:text-green-400">
          Saved. New messages use this AI.
        </p>
      )}
    </form>
  );
}
