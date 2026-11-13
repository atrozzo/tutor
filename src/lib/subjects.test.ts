import fs from "node:fs";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { subjects, users } from "@/db/schema";
import { describe, expect, it } from "vitest";
import { testDb } from "@/test/db";
import { createInitialAccounts } from "./auth/accounts";
import {
  createSubject,
  listActiveSubjectsForStudent,
  listSubjectsForParent,
  setSubjectArchived,
  SubjectError,
  SubjectInputSchema,
  updateSubject,
  type SubjectInput,
} from "./subjects";

async function family() {
  const db = testDb();
  const [parent, luca, sofia] = await createInitialAccounts(db, {
    parent: { displayName: "Angelo", password: "parent-pass-1", confirmPassword: "parent-pass-1" },
    students: [
      { displayName: "Luca", schoolYear: "Year 9", secretKind: "pin", secret: "1234" },
      { displayName: "Sofia", schoolYear: "Year 10", secretKind: "pin", secret: "5678" },
    ],
  });
  return { db, parent, luca, sofia };
}

const MATHS: SubjectInput = { name: "Maths", cycle: "Key Stage 3", level: "Higher", notes: null };
const IRISH: SubjectInput = { name: "Irish", cycle: "GCSE", level: "Foundation", notes: "Oral exam in April" };

describe("subject validation", () => {
  it("accepts a valid subject and turns empty notes into null", () => {
    const r = SubjectInputSchema.parse({ name: " Maths ", cycle: "GCSE", level: "Higher", notes: "  " });
    expect(r).toEqual({ name: "Maths", cycle: "GCSE", level: "Higher", notes: null });
  });

  it("requires a name, a known cycle and a known level", () => {
    const r = SubjectInputSchema.safeParse({ name: "", cycle: "Primary", level: "Expert", notes: "" });
    expect(r.success).toBe(false);
    expect(r.error!.issues.map((i) => i.path[0])).toEqual(["name", "cycle", "level"]);
  });
});

describe("parent subject management", () => {
  it("creates subjects for a specific student", async () => {
    const { db, luca, sofia } = await family();
    createSubject(db, luca.id, MATHS);
    createSubject(db, sofia.id, IRISH);

    expect(listSubjectsForParent(db, luca.id).map((s) => s.name)).toEqual(["Maths"]);
    expect(listSubjectsForParent(db, sofia.id)[0]).toMatchObject({ ...IRISH, studentId: sofia.id });
  });

  it("only attaches subjects to student accounts", async () => {
    const { db, parent } = await family();
    expect(() => createSubject(db, parent.id, MATHS)).toThrow(SubjectError);
    expect(() => createSubject(db, 999, MATHS)).toThrow(SubjectError);
  });

  it("rejects a duplicate active name for the same student (any case), but allows it for the other", async () => {
    const { db, luca, sofia } = await family();
    createSubject(db, luca.id, MATHS);
    expect(() => createSubject(db, luca.id, { ...MATHS, name: "maths" })).toThrow(/already has/);
    expect(() => createSubject(db, sofia.id, MATHS)).not.toThrow();
  });

  it("renames and updates level and notes", async () => {
    const { db, luca } = await family();
    const s = createSubject(db, luca.id, MATHS);
    const updated = updateSubject(db, s.id, { name: "Mathematics", cycle: "GCSE", level: "Foundation", notes: "Paper 2 focus" });
    expect(updated).toMatchObject({ name: "Mathematics", cycle: "GCSE", level: "Foundation", notes: "Paper 2 focus" });
  });

  it("won't rename onto another active subject's name", async () => {
    const { db, luca } = await family();
    createSubject(db, luca.id, MATHS);
    const irish = createSubject(db, luca.id, IRISH);
    expect(() => updateSubject(db, irish.id, { ...IRISH, name: "MATHS" })).toThrow(/already has/);
  });

  it("archives and restores, listing active subjects first for the parent", async () => {
    const { db, luca } = await family();
    const maths = createSubject(db, luca.id, MATHS);
    createSubject(db, luca.id, IRISH);

    setSubjectArchived(db, maths.id, true);
    const list = listSubjectsForParent(db, luca.id);
    expect(list.map((s) => [s.name, !!s.archivedAt])).toEqual([
      ["Irish", false],
      ["Maths", true],
    ]);

    setSubjectArchived(db, maths.id, false);
    expect(listSubjectsForParent(db, luca.id).every((s) => !s.archivedAt)).toBe(true);
  });

  it("an archived name can be reused, and then the old one can't be restored over it", async () => {
    const { db, luca } = await family();
    const old = createSubject(db, luca.id, MATHS);
    setSubjectArchived(db, old.id, true);
    createSubject(db, luca.id, MATHS);
    expect(() => setSubjectArchived(db, old.id, false)).toThrow(/already has/);
  });
});

describe("what a student sees", () => {
  it("only their own active subjects, without archive or notes fields", async () => {
    const { db, luca, sofia } = await family();
    createSubject(db, luca.id, MATHS);
    const lucaIrish = createSubject(db, luca.id, IRISH);
    createSubject(db, sofia.id, { ...MATHS, name: "Biology" });
    setSubjectArchived(db, lucaIrish.id, true);

    const lucas = listActiveSubjectsForStudent(db, luca.id);
    expect(lucas).toEqual([{ id: expect.any(Number), name: "Maths", cycle: "Key Stage 3", level: "Higher" }]);

    const sofias = listActiveSubjectsForStudent(db, sofia.id);
    expect(sofias.map((s) => s.name)).toEqual(["Biology"]);
  });
});

describe("UK curriculum migration (0023)", () => {
  it("turns Irish cycles, levels and school years into Key Stage 3 / GCSE, tiers and Year 7–11", async () => {
    const db = testDb();
    const [, luca] = await createInitialAccounts(db, {
      parent: { displayName: "Angelo", password: "parent-pass-1", confirmPassword: "parent-pass-1" },
      students: [{ displayName: "Luca", schoolYear: "Year 9", secretKind: "pin", secret: "1234" }],
    });
    const maths = createSubject(db, luca.id, { name: "Maths", cycle: "GCSE", level: "Higher", notes: null });
    const irish = createSubject(db, luca.id, { name: "History", cycle: "GCSE", level: "Higher", notes: null });
    // Data written before the switch (SQLite doesn't enforce the enum).
    db.run(sql`update subjects set cycle = 'Junior Cycle', level = 'Ordinary' where id = ${maths.id}`);
    db.run(sql`update subjects set cycle = 'Leaving Cert', level = 'Higher' where id = ${irish.id}`);
    db.run(sql`update users set school_year = '6th Year' where id = ${luca.id}`);

    const migration = fs.readFileSync(path.resolve("drizzle/0023_uk_curriculum.sql"), "utf8");
    for (const statement of migration.split("--> statement-breakpoint")) db.run(sql.raw(statement));

    const rows = db.select({ id: subjects.id, cycle: subjects.cycle, level: subjects.level }).from(subjects).all();
    expect(rows.find((r) => r.id === maths.id)).toMatchObject({ cycle: "Key Stage 3", level: "Not tiered" });
    expect(rows.find((r) => r.id === irish.id)).toMatchObject({ cycle: "GCSE", level: "Higher" });
    expect(db.select({ year: users.schoolYear }).from(users).where(eq(users.id, luca.id)).get()?.year).toBe("Year 11");
  });
});
