import type { ReactNode } from "react";

/** Centered page frame used by the auth and home screens. */
export function PageFrame({ title, subtitle, children, wide }: { title: string; subtitle?: string; children: ReactNode; wide?: boolean }) {
  return (
    <main className="flex flex-1 justify-center px-4 py-10">
      <div className={`w-full ${wide ? "max-w-4xl" : "max-w-xl"} space-y-6`}>
        <header className="space-y-1">
          <h1 className="text-3xl font-semibold">{title}</h1>
          {subtitle && <p className="opacity-75">{subtitle}</p>}
        </header>
        {children}
      </div>
    </main>
  );
}

export function Loading({ label = "Loading…" }: { label?: string }) {
  return <p className="opacity-60" aria-live="polite">{label}</p>;
}

export const inputClass =
  "w-full rounded-lg border border-black/20 dark:border-white/25 bg-transparent px-3 py-2.5 text-base " +
  "focus:outline-none focus:ring-2 focus:ring-blue-500";

export const buttonClass =
  "rounded-lg bg-blue-600 px-5 py-3 text-base font-medium text-white hover:bg-blue-700 " +
  "disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2";

export function FieldError({ message, id }: { message?: string; id?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="text-sm text-red-600 dark:text-red-400">
      {message}
    </p>
  );
}
