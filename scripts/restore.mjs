#!/usr/bin/env node
// Restore a backup (S28). Stop the app first. Usage:
//   node scripts/restore.mjs <backup folder>     restore it into DATA_DIR
//   node scripts/restore.mjs --list [backup dir]  list backups, newest first
// In Docker (see README "Backups and restore"):
//   docker compose stop tutor
//   docker compose run --rm tutor node scripts/restore.mjs /backups/tutor-2026-11-12T0300Z
//   docker compose start tutor
import path from "node:path";
import { listBackups, restoreBackup } from "./backup-lib.mjs";

const dataDir = path.resolve(process.env.DATA_DIR ?? "./data");
const backupDir = path.resolve(process.env.BACKUP_DIR ?? path.join(dataDir, "backups"));
const [arg, extra] = process.argv.slice(2);

if (!arg || arg === "--help") {
  console.log("Usage: node scripts/restore.mjs <backup folder> | --list [backup dir]");
  process.exit(arg ? 0 : 1);
}
if (arg === "--list") {
  const all = listBackups(path.resolve(extra ?? backupDir));
  if (all.length === 0) console.log("No backups found.");
  for (const b of all) console.log(`${b.name}  ${b.createdAt.toISOString()}  ${b.uploads} files`);
  process.exit(0);
}

const target = path.isAbsolute(arg) || arg.includes(path.sep) ? path.resolve(arg) : path.join(backupDir, arg);
try {
  const { files, keptAs } = restoreBackup(target, { dbFile: path.join(dataDir, "db", "tutor.sqlite"), uploadsDir: path.join(dataDir, "uploads") });
  console.log(`Restored ${path.basename(target)}: database and ${files} uploaded files.`);
  console.log(`The previous data was saved in ${keptAs} (restore that folder to undo). Start the app again.`);
} catch (err) {
  console.error(`Restore failed: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
}
