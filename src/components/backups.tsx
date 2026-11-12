import { backupNowAction } from "@/app/actions/backup";
import type { BackupHealth } from "@/lib/backup";
import { formatDateTime } from "@/lib/format";

const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** Backups at a glance for the parent (S28): the latest, how many are kept, problems, and "Back up now". */
export function BackupPanel({ health, keep, hour }: { health: BackupHealth; keep: number; hour: number }) {
  const failed = health.last && !health.last.ok;
  const warn = failed || health.stale;
  return (
    <section
      aria-label="Backups"
      className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
        warn ? "border-2 border-amber-600 bg-amber-500/10" : "border-black/15 dark:border-white/20"
      }`}
    >
      <div className="space-y-0.5">
        <p className="font-medium">
          {warn && <span aria-hidden="true">⚠ </span>}
          Backups
        </p>
        {health.latest ? (
          <p>
            Last backup {formatDateTime(health.latest.createdAt)} ({size(health.latest.dbBytes)} database, {health.latest.uploads}{" "}
            {health.latest.uploads === 1 ? "file" : "files"}) · {health.count} of {keep} kept
          </p>
        ) : (
          <p>No backup yet.</p>
        )}
        {failed && <p role="alert">The last backup failed: {health.last!.error}</p>}
        {!failed && health.stale && health.latest && <p>The last backup is more than 2 days old.</p>}
        <p className="opacity-70">Every night after {String(hour).padStart(2, "0")}:00. See the README for restoring.</p>
      </div>
      <form action={backupNowAction}>
        <button type="submit" className="rounded-md border px-3 py-1.5 hover:bg-black/5 dark:hover:bg-white/10">
          Back up now
        </button>
      </form>
    </section>
  );
}
