import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDb } from "./client";
import { runMigrations } from "./migrate";
import { appSettings } from "./schema";

const tmpDirs: string[] = [];
function tmpDbFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tutor-db-"));
  tmpDirs.push(dir);
  return path.join(dir, "nested", "tutor.sqlite");
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("migrations", () => {
  it("creates the database file and schema", () => {
    const file = tmpDbFile();
    const db = openDb(file);
    runMigrations(db);

    expect(fs.existsSync(file)).toBe(true);
    db.insert(appSettings).values({ key: "k", value: "v" }).run();
    expect(db.select().from(appSettings).all()).toHaveLength(1);
    db.$client.close();
  });

  it("is safe to run on every start and keeps existing data", () => {
    const file = tmpDbFile();
    const first = openDb(file);
    runMigrations(first);
    first.insert(appSettings).values({ key: "pass_mark", value: "70" }).run();
    first.$client.close();

    const second = openDb(file);
    runMigrations(second);
    expect(second.select().from(appSettings).all()).toEqual([
      expect.objectContaining({ key: "pass_mark", value: "70" }),
    ]);
    second.$client.close();
  });
});
