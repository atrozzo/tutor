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
    const { logger } = await import("./lib/log");
    logger.info("storage ready, migrations applied");

    const { resetInterruptedGenerations } = await import("./lib/topics/service");
    resetInterruptedGenerations(db());
    const { resetInterruptedOcr } = await import("./lib/ocr");
    resetInterruptedOcr(db());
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
      logger.info("nightly backups scheduled", { backupDir: paths.backupDir, hour: env.BACKUP_HOUR, keep: env.BACKUP_KEEP });
    }
    const { extractPending } = await import("./lib/extraction");
    extractPending(db(), dataPaths().uploadsDir)
      .then((n) => n > 0 && logger.info("extracted text from pending files", { files: n }))
      .catch((err) => logger.error("background extraction failed", { error: err instanceof Error ? err.name : "Error" }));
  }
}

/**
 * Any error Next.js catches while handling a request (S34): logged as JSON with
 * the request id and kept for the parent's error page. Never the request body.
 */
export async function onRequestError(
  err: unknown,
  request: { path: string; method: string; headers: { [key: string]: string | string[] | undefined } },
  context: { routeType: string; routePath: string },
) {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { reportError } = await import("./lib/log");
  const id = request.headers["x-request-id"];
  const source = `next.${context.routeType}:${context.routePath}`;
  const requestId = Array.isArray(id) ? id[0] : (id ?? null);
  let database = null;
  try {
    database = (await import("./db")).db();
  } catch {
    // No database (e.g. storage failed to open): still log the line.
  }
  reportError(database, source, err, { requestId });
}
