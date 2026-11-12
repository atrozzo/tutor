"use client";

import { useActionState } from "react";
import { setCapAction, type CapState } from "@/app/actions/usage";
import { useHydrated } from "@/components/useHydrated";

export function CapForm({ cap }: { cap: number }) {
  const [state, action, pending] = useActionState<CapState, FormData>(setCapAction, {});
  const hydrated = useHydrated();
  return (
    <form action={action} className="flex flex-wrap items-end gap-3" aria-label="Monthly cap">
      <label className="space-y-1">
        <span className="block text-sm font-medium">Monthly cap (€)</span>
        <input
          name="cap"
          type="number"
          min={1}
          max={1000}
          step="0.5"
          defaultValue={cap}
          required
          className="w-32 rounded-md border border-black/20 dark:border-white/25 bg-transparent px-2 py-1.5"
        />
      </label>
      <button type="submit" disabled={!hydrated || pending} className="rounded-md bg-blue-600 px-4 py-2 text-white disabled:opacity-60">
        {pending ? "Saving…" : "Save cap"}
      </button>
      {state.error && (
        <p role="alert" className="w-full text-sm text-red-700 dark:text-red-400">
          {state.error}
        </p>
      )}
      {state.ok && !pending && (
        <p role="status" className="w-full text-sm text-green-700 dark:text-green-400">
          Saved.
        </p>
      )}
    </form>
  );
}
