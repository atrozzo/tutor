import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { openDb } from "@/db/client";
import { runMigrations } from "@/db/migrate";
import { users } from "@/db/schema";
import { extractTarGz, listBackups, restoreBackup, writeTarGz } from "../../scripts/backup-lib.mjs";
import { backupDue, backupHealth, lastRun, prune, runBackup } from "./backup";

const tmp: string[] = [];
function tempDir() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "tutor-backup-"));
  tmp.push(d);
  return d;
}
afterEach(() => {
  for (const d of tmp.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

/** A data folder like the app's: a migrated database with a user, and some uploads. */
function dataFolder() {
  const root = tempDir();
  const dbFile = path.join(root, "db", "tutor.sqlite");
  const uploadsDir = path.join(root, "uploads");
  const db = openDb(dbFile);
  runMigrations(db);
  db.insert(users).values({ role: "student", displayName: "Luca", secretKind: "pin", secretHash: "x" }).run();
  fs.mkdirSync(path.join(uploadsDir, "3", "deep"), { recursive: true });
  fs.writeFileSync(path.join(uploadsDir, "3", "notes.txt"), "Leaves make food.");
  fs.writeFileSync(path.join(uploadsDir, "3", "deep", "scan.pdf"), Buffer.from([0, 1, 2, 255, 254, 0]));
  return { root, dbFile, uploadsDir, db, backupDir: path.join(root, "backups") };
}

describe("uploads archive", () => {
  it("round-trips files, folders, binary content and long names", () => {
    const src = tempDir();
    const long = `${"a".repeat(60)}/${"b".repeat(60)}/${"c".repeat(90)}.txt`;
    fs.mkdirSync(path.join(src, path.dirname(long)), { recursive: true });
    fs.writeFileSync(path.join(src, long), "long");
    fs.mkdirSync(path.join(src, "empty"));
    const longEmpty = `${"d".repeat(60)}/${"e".repeat(60)}`; // a folder name over 100 bytes
    fs.mkdirSync(path.join(src, longEmpty), { recursive: true });
    fs.writeFileSync(path.join(src, "bin.dat"), Buffer.alloc(1500, 7));
    const file = path.join(tempDir(), "u.tar.gz");
    expect(writeTarGz(src, file)).toBe(2);
    const out = tempDir();
    expect(extractTarGz(file, out)).toBe(2);
    expect(fs.readFileSync(path.join(out, long), "utf8")).toBe("long");
    expect(fs.readFileSync(path.join(out, "bin.dat"))).toEqual(Buffer.alloc(1500, 7));
    expect(fs.statSync(path.join(out, "empty")).isDirectory()).toBe(true);
    expect(fs.statSync(path.join(out, longEmpty)).isDirectory()).toBe(true);
  });

  it("an archive of a missing folder is empty; paths escaping the target are refused", () => {
    const file = path.join(tempDir(), "e.tar.gz");
    expect(writeTarGz(path.join(tempDir(), "nope"), file)).toBe(0);
    expect(extractTarGz(file, tempDir())).toBe(0);

    // Hand-made archive with "../evil".
    const h = Buffer.alloc(512);
    h.write("../evil", 0);
    h.write("0000644\0", 100);
    h.write("00000000004\0", 124);
    h.write("0", 156);
    const bad = path.join(tempDir(), "bad.tar.gz");
    fs.writeFileSync(bad, zlib.gzipSync(Buffer.concat([h, Buffer.from("evil"), Buffer.alloc(508 + 1024)])));
    expect(() => extractTarGz(bad, tempDir())).toThrow(/Unsafe path/);
  });
});

describe("nightly backups (S28)", () => {
  it("copy the live database and archive the uploads into a dated folder", async () => {
    const d = dataFolder();
    const now = new Date("2026-11-12T03:05:00Z");
    const info = await runBackup(d.db, { backupDir: d.backupDir, uploadsDir: d.uploadsDir, keep: 14 }, now);
    expect(info).toMatchObject({ name: "tutor-2026-11-12T0305Z", uploads: 2 });
    const copy = new Database(path.join(info.dir, "tutor.sqlite"), { readonly: true });
    expect(copy.prepare("select display_name from users").all()).toEqual([{ display_name: "Luca" }]);
    copy.close();
    expect(listBackups(d.backupDir).map((b: { name: string }) => b.name)).toEqual(["tutor-2026-11-12T0305Z"]);
    expect(lastRun(d.db)).toMatchObject({ ok: true, name: "tutor-2026-11-12T0305Z" });
    expect(backupHealth(d.db, d.backupDir, new Date("2026-11-13T10:00:00Z"))).toMatchObject({ count: 1, stale: false });
    expect(backupHealth(d.db, d.backupDir, new Date("2026-11-16T10:00:00Z")).stale).toBe(true);
  });

  it("keep the last 14 and clear leftovers of interrupted runs", async () => {
    const d = dataFolder();
    for (let i = 0; i < 16; i++) {
      await runBackup(d.db, { backupDir: d.backupDir, uploadsDir: d.uploadsDir, keep: 14 }, new Date(Date.UTC(2026, 10, 1 + i, 3)));
    }
    fs.mkdirSync(path.join(d.backupDir, "tutor-2026-12-01T0300Z.partial"));
    prune(d.backupDir, 14);
    const names = listBackups(d.backupDir).map((b: { name: string }) => b.name);
    expect(names).toHaveLength(14);
    expect(names[0]).toBe("tutor-2026-11-16T0300Z");
    expect(names.at(-1)).toBe("tutor-2026-11-03T0300Z");
    expect(fs.readdirSync(d.backupDir).some((n) => n.endsWith(".partial"))).toBe(false);
  });

  it("record a failure for the parent", async () => {
    const d = dataFolder();
    fs.writeFileSync(d.backupDir, "not a folder");
    await expect(runBackup(d.db, { backupDir: d.backupDir, uploadsDir: d.uploadsDir, keep: 14 })).rejects.toThrow();
    expect(lastRun(d.db)).toMatchObject({ ok: false, error: expect.any(String) });
  });

  it("run once a day from the backup hour (Irish time), catching up if the computer was off", () => {
    const at = (iso: string) => new Date(iso);
    expect(backupDue(null, at("2026-11-12T02:59:00Z"), 3)).toBe(false); // before 03:00
    expect(backupDue(null, at("2026-11-12T03:00:00Z"), 3)).toBe(true);
    expect(backupDue(at("2026-11-12T03:01:00Z"), at("2026-11-12T20:00:00Z"), 3)).toBe(false); // done today
    expect(backupDue(at("2026-11-11T03:01:00Z"), at("2026-11-12T09:00:00Z"), 3)).toBe(true); // catch up
    expect(backupDue(at("2026-11-12T01:00:00Z"), at("2026-11-12T04:00:00Z"), 3)).toBe(true); // earlier today, before the hour
    // Summer: 02:30 UTC is 03:30 in Ireland.
    expect(backupDue(null, at("2026-07-12T02:30:00Z"), 3)).toBe(true);
  });
});

describe("restore (documented procedure)", () => {
  it("brings back the database and uploads, keeping the current data aside", async () => {
    const d = dataFolder();
    const info = await runBackup(d.db, { backupDir: d.backupDir, uploadsDir: d.uploadsDir, keep: 14 });
    // Things go wrong after the backup.
    d.db.insert(users).values({ role: "student", displayName: "Sofia", secretKind: "pin", secretHash: "y" }).run();
    fs.rmSync(path.join(d.uploadsDir, "3", "notes.txt"));
    d.db.$client.close(); // the app is stopped for a restore

    const res = restoreBackup(info.dir, { dbFile: d.dbFile, uploadsDir: d.uploadsDir }, new Date("2026-11-12T10:00:00Z"));
    expect(res.files).toBe(2);
    const restored = new Database(d.dbFile, { readonly: true });
    expect(restored.prepare("select display_name from users").all()).toEqual([{ display_name: "Luca" }]);
    restored.close();
    expect(fs.readFileSync(path.join(d.uploadsDir, "3", "notes.txt"), "utf8")).toBe("Leaves make food.");
    // The data from before the restore is itself a restorable backup (with Sofia, without notes.txt).
    const kept = path.join(d.backupDir, "before-restore-2026-11-12T10-00-00-000Z");
    expect(res.keptAs).toBe(kept);
    const undo = restoreBackup(kept, { dbFile: d.dbFile, uploadsDir: d.uploadsDir }, new Date("2026-11-12T10:05:00Z"));
    expect(undo.files).toBe(1);
    const undone = new Database(d.dbFile, { readonly: true });
    expect(undone.prepare("select display_name from users order by id").all()).toEqual([{ display_name: "Luca" }, { display_name: "Sofia" }]);
    undone.close();
    expect(fs.existsSync(path.join(d.uploadsDir, "3", "notes.txt"))).toBe(false);
    expect(listBackups(d.backupDir).map((b: { name: string }) => b.name)).toEqual([info.name]); // never pruned or listed
  });

  it("refuses an incomplete or damaged backup", () => {
    const d = dataFolder();
    expect(() => restoreBackup(tempDir(), { dbFile: d.dbFile, uploadsDir: d.uploadsDir })).toThrow(/Not a complete backup/);
  });

  it("works through the restore script, as in the README", async () => {
    const d = dataFolder();
    const info = await runBackup(d.db, { backupDir: d.backupDir, uploadsDir: d.uploadsDir, keep: 14 });
    d.db.$client.close();
    fs.rmSync(d.uploadsDir, { recursive: true });
    const env = { ...process.env, DATA_DIR: d.root, BACKUP_DIR: d.backupDir };
    const list = execFileSync(process.execPath, ["scripts/restore.mjs", "--list"], { env, encoding: "utf8" });
    expect(list).toContain(info.name);
    const out = execFileSync(process.execPath, ["scripts/restore.mjs", info.name], { env, encoding: "utf8" });
    expect(out).toContain(`Restored ${info.name}: database and 2 uploaded files.`);
    expect(fs.readFileSync(path.join(d.uploadsDir, "3", "notes.txt"), "utf8")).toBe("Leaves make food.");
  });
});
