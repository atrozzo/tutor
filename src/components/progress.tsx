import { STATUS_LABEL, type PathStatus } from "@/lib/progress";

const STATUS_STYLE: Record<PathStatus, string> = {
  not_started: "bg-black/5 dark:bg-white/10",
  in_progress: "bg-blue-500/15 text-blue-800 dark:text-blue-300",
  quiz_pending: "bg-amber-500/20 text-amber-900 dark:text-amber-300",
  passed: "bg-green-500/20 text-green-800 dark:text-green-300",
};

export function StatusBadge({ status }: { status: PathStatus }) {
  return (
    <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_STYLE[status]}`}>
      {status === "passed" && "✓ "}
      {STATUS_LABEL[status]}
    </span>
  );
}

/** "3 of 8 topics passed" with a bar. */
export function ProgressBar({ passed, total, label }: { passed: number; total: number; label: string }) {
  const pct = total === 0 ? 0 : Math.round((passed / total) * 100);
  return (
    <div className="space-y-1">
      <div
        className="h-2 overflow-hidden rounded-full bg-black/10 dark:bg-white/15"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={passed}
      >
        <div className="h-2 rounded-full bg-green-600" style={{ width: `${pct}%` }} />
      </div>
      <p className="text-sm opacity-70">
        {passed} of {total} topic{total === 1 ? "" : "s"} passed
      </p>
    </div>
  );
}
