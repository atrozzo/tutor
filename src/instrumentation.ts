/**
 * Runs once when the Next.js server starts, before it handles requests.
 * Creates the data folders and applies database migrations (S01), then, in
 * the background, reads any uploaded files whose text isn't extracted yet,
 * e.g. because the server restarted mid-way (S05).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { db, initStorage } = await import("./db");
    initStorage();
    console.log("[tutor] storage ready, migrations applied");

    const { resetInterruptedGenerations } = await import("./lib/topics/service");
    resetInterruptedGenerations(db());
    const { resetInterruptedGrading, resetInterruptedQuizzes } = await import("./lib/quiz/service");
    resetInterruptedQuizzes(db());
    resetInterruptedGrading(db());

    const { dataPaths, loadEnv } = await import("./lib/env");
    const env = loadEnv();
    if (env.BACKUP_ENABLED) {
      // Nightly backups (S28).
      const { startBackupSchedule } = await import("./lib/backup");
      const paths = dataPaths(env);
      startBackupSchedule(db, { backupDir: paths.backupDir, uploadsDir: paths.uploadsDir, keep: env.BACKUP_KEEP, hour: env.BACKUP_HOUR });
      console.log(`[tutor] nightly backups to ${paths.backupDir} after ${env.BACKUP_HOUR}:00, keeping ${env.BACKUP_KEEP}`);
    }
    const { extractPending } = await import("./lib/extraction");
    extractPending(db(), dataPaths().uploadsDir)
      .then((n) => n > 0 && console.log(`[tutor] extracted text from ${n} pending file(s)`))
      .catch((err) => console.error("[tutor] background extraction failed", err));
  }
}
