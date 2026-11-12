"use server";

import { refresh } from "next/cache";
import { reportError } from "@/lib/log";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/dal";
import { backupNow } from "@/lib/backup";
import { dataPaths, loadEnv } from "@/lib/env";

/** "Back up now" (S28): the same backup as the nightly one. */
export async function backupNowAction(): Promise<void> {
  await requireUser("parent");
  const env = loadEnv();
  const paths = dataPaths(env);
  try {
    await backupNow(db(), { backupDir: paths.backupDir, uploadsDir: paths.uploadsDir, keep: env.BACKUP_KEEP });
  } catch (err) {
    // Also recorded as the last run; the panel shows the error.
    reportError(db(), "backup", err);
  }
  refresh();
}
