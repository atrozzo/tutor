// Backup and restore helpers (S28), in plain JavaScript so the restore script can
// run inside the Docker image without the app. No dependencies beyond Node and
// better-sqlite3: uploads are archived as a gzipped tar written and read here.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import Database from "better-sqlite3";

export const DB_FILE = "tutor.sqlite";
export const UPLOADS_FILE = "uploads.tar.gz";
export const MANIFEST_FILE = "backup.json";
export const BACKUP_PREFIX = "tutor-";

// ------------------------------------------------------------------ tar (ustar)

function header(name, size, type) {
  const h = Buffer.alloc(512);
  let prefix = "";
  let base = name;
  if (Buffer.byteLength(name) > 100) {
    // Split at a slash before the base name (skipping a directory's trailing slash).
    const cut = name.lastIndexOf("/", name.length - 2);
    if (cut <= 0) throw new Error(`Path too long for the archive: ${name}`);
    prefix = name.slice(0, cut);
    base = name.slice(cut + 1);
    if (Buffer.byteLength(base) > 100 || Buffer.byteLength(prefix) > 155) throw new Error(`Path too long for the archive: ${name}`);
  }
  h.write(base, 0, 100, "utf8");
  h.write(type === "5" ? "0000755\0" : "0000644\0", 100, 8, "ascii");
  h.write("0000000\0", 108, 8, "ascii");
  h.write("0000000\0", 116, 8, "ascii");
  h.write(size.toString(8).padStart(11, "0") + "\0", 124, 12, "ascii");
  h.write(Math.floor(Date.now() / 1000).toString(8).padStart(11, "0") + "\0", 136, 12, "ascii");
  h.write("        ", 148, 8, "ascii");
  h.write(type, 156, 1, "ascii");
  h.write("ustar\0" + "00", 257, 8, "ascii");
  h.write(prefix, 345, 155, "utf8");
  let sum = 0;
  for (const b of h) sum += b;
  h.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, 8, "ascii");
  return h;
}

/** Every file and folder under `dir`, as tar entries with forward-slash relative names. */
function walk(dir, rel = "") {
  const out = [];
  for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const name = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push({ name, dir: true }, ...walk(dir, name));
    else if (entry.isFile()) out.push({ name, dir: false });
  }
  return out;
}

/** Write a gzipped tar of a folder's contents. Returns the number of files. */
export function writeTarGz(sourceDir, file) {
  const chunks = [];
  let files = 0;
  if (fs.existsSync(sourceDir)) {
    for (const e of walk(sourceDir)) {
      if (e.dir) {
        chunks.push(header(`${e.name}/`, 0, "5"));
        continue;
      }
      const data = fs.readFileSync(path.join(sourceDir, e.name));
      chunks.push(header(e.name, data.length, "0"), data, Buffer.alloc((512 - (data.length % 512)) % 512));
      files++;
    }
  }
  chunks.push(Buffer.alloc(1024));
  fs.writeFileSync(file, zlib.gzipSync(Buffer.concat(chunks)));
  return files;
}

/** Unpack a gzipped tar written by writeTarGz into `targetDir`. Refuses paths that escape it. */
export function extractTarGz(file, targetDir) {
  const tar = zlib.gunzipSync(fs.readFileSync(file));
  const root = path.resolve(targetDir);
  fs.mkdirSync(root, { recursive: true });
  let files = 0;
  for (let off = 0; off + 512 <= tar.length; ) {
    const h = tar.subarray(off, off + 512);
    if (h.every((b) => b === 0)) break;
    const str = (start, len) => h.subarray(start, start + len).toString("utf8").replace(/\0.*$/s, "");
    const prefix = str(345, 155);
    const name = prefix ? `${prefix}/${str(0, 100)}` : str(0, 100);
    const size = parseInt(str(124, 12).trim() || "0", 8);
    const type = str(156, 1) || "0";
    const dest = path.resolve(root, name);
    if (dest !== root && !dest.startsWith(root + path.sep)) throw new Error(`Unsafe path in archive: ${name}`);
    off += 512;
    if (type === "5") fs.mkdirSync(dest, { recursive: true });
    else if (type === "0") {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, tar.subarray(off, off + size));
      files++;
    }
    off += Math.ceil(size / 512) * 512;
  }
  return files;
}

// ------------------------------------------------------------------ backups

/** Folder name for a backup taken at `date`, sortable: tutor-2026-11-12T0300Z. */
export function backupName(date) {
  return `${BACKUP_PREFIX}${date.toISOString().slice(0, 16).replace(/:/g, "")}Z`;
}

/** Backups in a folder, newest first (only complete ones: those with a manifest). */
export function listBackups(backupDir) {
  if (!fs.existsSync(backupDir)) return [];
  return fs
    .readdirSync(backupDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name.startsWith(BACKUP_PREFIX) && fs.existsSync(path.join(backupDir, e.name, MANIFEST_FILE)))
    .map((e) => {
      const manifest = JSON.parse(fs.readFileSync(path.join(backupDir, e.name, MANIFEST_FILE), "utf8"));
      return { name: e.name, dir: path.join(backupDir, e.name), ...manifest, createdAt: new Date(manifest.createdAt) };
    })
    .sort((a, b) => b.name.localeCompare(a.name));
}

/**
 * Restore a backup into the app's data folder. The app must be stopped. The
 * current database and uploads are first saved as a backup of their own,
 * `before-restore-<time>` next to the backup being restored, so a restore can
 * itself be undone (restore that folder). Folders are emptied and refilled
 * rather than renamed, because in Docker they are volume mount points.
 */
export function restoreBackup(backupDir, { dbFile, uploadsDir }, now = new Date()) {
  const src = path.join(backupDir, DB_FILE);
  if (!fs.existsSync(src) || !fs.existsSync(path.join(backupDir, MANIFEST_FILE))) throw new Error(`Not a complete backup: ${backupDir}`);
  const check = new Database(src, { readonly: true });
  try {
    const result = check.pragma("integrity_check", { simple: true });
    if (result !== "ok") throw new Error(`The backup's database is damaged: ${result}`);
  } finally {
    check.close();
  }

  // Save the current data. The database files are copied as they are, with any
  // -wal/-shm, so nothing is lost even if the app wasn't shut down cleanly.
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  const keepDir = path.join(path.dirname(path.resolve(backupDir)), `before-restore-${stamp}`);
  fs.mkdirSync(keepDir, { recursive: true });
  let dbBytes = 0;
  for (const extra of ["", "-wal", "-shm"]) {
    if (!fs.existsSync(`${dbFile}${extra}`)) continue;
    fs.copyFileSync(`${dbFile}${extra}`, path.join(keepDir, `${DB_FILE}${extra}`));
    if (!extra) dbBytes = fs.statSync(dbFile).size;
  }
  const uploads = writeTarGz(uploadsDir, path.join(keepDir, UPLOADS_FILE));
  fs.writeFileSync(path.join(keepDir, MANIFEST_FILE), JSON.stringify({ createdAt: now.toISOString(), uploads, dbBytes, beforeRestore: true }, null, 2));

  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  for (const extra of ["", "-wal", "-shm"]) fs.rmSync(`${dbFile}${extra}`, { force: true });
  fs.copyFileSync(src, dbFile);

  fs.mkdirSync(uploadsDir, { recursive: true });
  for (const entry of fs.readdirSync(uploadsDir)) fs.rmSync(path.join(uploadsDir, entry), { recursive: true, force: true });
  const files = fs.existsSync(path.join(backupDir, UPLOADS_FILE)) ? extractTarGz(path.join(backupDir, UPLOADS_FILE), uploadsDir) : 0;
  return { files, keptAs: keepDir };
}
