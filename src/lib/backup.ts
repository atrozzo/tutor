import fs from "node:fs";
import { reportError } from "@/lib/log";
import path from "node:path";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appSettings } from "@/db/schema";
import { BACKUP_PREFIX, backupName, DB_FILE, listBackups, MANIFEST_FILE, UPLOADS_FILE, writeTarGz } from "../../scripts/backup-lib.mjs";

/**
 * Nightly backups (S28): a consistent copy of the live database (SQLite's online
 * backup) and a .tar.gz of the uploads, in a dated folder under BACKUP_DIR. The
 * last BACKUP_KEEP are kept. Restore with scripts/restore.mjs (README).
 */

export type BackupPaths = { backupDir: string; uploadsDir: string };
export type BackupInfo = { name: string; dir: string; createdAt: Date; uploads: number; dbBytes: number };
export type LastRun = { at: string; ok: boolean; name?: string; error?: string };

const LAST_RUN = "backup_last_run";

export async function runBackup(db: Db, paths: BackupPaths & { keep: number }, now: Date = new Date()): Promise<BackupInfo> {
  const name = backupName(now);
  const final = path.join(paths.backupDir, name);
  const partial = `${final}.partial`;
  try {
    fs.mkdirSync(paths.backupDir, { recursive: true });
    fs.rmSync(partial, { recursive: true, force: true });
    fs.mkdirSync(partial);
    await db.$client.backup(path.join(partial, DB_FILE));
    const uploads = writeTarGz(paths.uploadsDir, path.join(partial, UPLOADS_FILE));
    const dbBytes = fs.statSync(path.join(partial, DB_FILE)).size;
    fs.writeFileSync(path.join(partial, MANIFEST_FILE), JSON.stringify({ createdAt: now.toISOString(), uploads, dbBytes }, null, 2));
    fs.rmSync(final, { recursive: true, force: true });
    fs.renameSync(partial, final);
    prune(paths.backupDir, paths.keep);
    recordRun(db, { at: now.toISOString(), ok: true, name });
    return { name, dir: final, createdAt: now, uploads, dbBytes };
  } catch (err) {
    fs.rmSync(partial, { recursive: true, force: true });
    recordRun(db, { at: now.toISOString(), ok: false, error: err instanceof Error ? err.message : String(err) });
    throw err;
  }
}

/** Keep the newest `keep` complete backups; remove older ones and leftovers of interrupted runs. */
export function prune(backupDir: string, keep: number): string[] {
  const removed: string[] = [];
  for (const b of listBackups(backupDir).slice(keep)) {
    fs.rmSync(b.dir, { recursive: true, force: true });
    removed.push(b.name);
  }
  for (const e of fs.readdirSync(backupDir, { withFileTypes: true })) {
    if (e.isDirectory() && e.name.startsWith(BACKUP_PREFIX) && e.name.endsWith(".partial")) {
      fs.rmSync(path.join(backupDir, e.name), { recursive: true, force: true });
    }
  }
  return removed;
}

export function backups(backupDir: string): BackupInfo[] {
  return listBackups(backupDir) as BackupInfo[];
}

function recordRun(db: Db, run: LastRun) {
  const value = JSON.stringify(run);
  db.insert(appSettings)
    .values({ key: LAST_RUN, value, updatedAt: new Date() })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } })
    .run();
}

export function lastRun(db: Db): LastRun | null {
  const row = db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, LAST_RUN)).get();
  return row ? (JSON.parse(row.value) as LastRun) : null;
}

const dublinDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Dublin", year: "numeric", month: "2-digit", day: "2-digit" });
const dublinHour = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Dublin", hour: "2-digit", hourCycle: "h23" });

/** A backup is due once a day, from `hour` (Irish time), if none was made since that time today. */
export function backupDue(latest: Date | null, now: Date, hour: number): boolean {
  if (Number(dublinHour.format(now)) < hour) return false;
  if (!latest) return true;
  const today = dublinDay.format(now);
  return dublinDay.format(latest) !== today || Number(dublinHour.format(latest)) < hour;
}

export type BackupHealth = { latest: BackupInfo | null; count: number; last: LastRun | null; stale: boolean };

/** What the parent sees: the latest backup, how many are kept, the last run, and whether it's overdue (over 2 days). */
export function backupHealth(db: Db, backupDir: string, now: Date = new Date()): BackupHealth {
  const all = backups(backupDir);
  const latest = all[0] ?? null;
  const stale = !latest || now.getTime() - latest.createdAt.getTime() > 2 * 24 * 60 * 60 * 1000;
  return { latest, count: all.length, last: lastRun(db), stale };
}

// On globalThis: the scheduler (instrumentation) and "Back up now" (server action)
// can load this module in different bundles of the same process.
const state = globalThis as unknown as { __tutorBackupRunning?: boolean };

/** Make a backup now unless one is already running. */
export async function backupNow(db: Db, paths: BackupPaths & { keep: number }, now?: Date): Promise<BackupInfo | null> {
  if (state.__tutorBackupRunning) return null;
  state.__tutorBackupRunning = true;
  try {
    return await runBackup(db, paths, now);
  } finally {
    state.__tutorBackupRunning = false;
  }
}

/** Check every 15 minutes whether the nightly backup is due (also catches up after the computer was off). */
export function startBackupSchedule(db: () => Db, paths: BackupPaths & { keep: number; hour: number }): () => void {
  const check = () => {
    const latest = backups(paths.backupDir)[0]?.createdAt ?? null;
    if (!backupDue(latest, new Date(), paths.hour)) return;
    backupNow(db(), paths).catch((err) => reportError(db(), "backup", err));
  };
  const first = setTimeout(check, 60_000);
  const timer = setInterval(check, 15 * 60_000);
  first.unref?.();
  timer.unref?.();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
