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
      { displayName: "Luca", schoolYear: "3rd Year", secretKind: "pin", secret: "1234" },
      { displayName: "Sofia", schoolYear: "5th Year", secretKind: "pin", secret: "5678" },
    ],
  });
  return { db, parent, luca, sofia };
}

const MATHS: SubjectInput = { name: "Maths", cycle: "Junior Cycle", level: "Higher", notes: null };
const IRISH: SubjectInput = { name: "Irish", cycle: "Leaving Cert", level: "Ordinary", notes: "Oral exam in April" };

describe("subject validation", () => {
  it("accepts a valid subject and turns empty notes into null", () => {
    const r = SubjectInputSchema.parse({ name: " Maths ", cycle: "Leaving Cert", level: "Higher", notes: "  " });
    expect(r).toEqual({ name: "Maths", cycle: "Leaving Cert", level: "Higher", notes: null });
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
    const updated = updateSubject(db, s.id, { name: "Mathematics", cycle: "Leaving Cert", level: "Ordinary", notes: "Paper 2 focus" });
    expect(updated).toMatchObject({ name: "Mathematics", cycle: "Leaving Cert", level: "Ordinary", notes: "Paper 2 focus" });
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
    expect(lucas).toEqual([{ id: expect.any(Number), name: "Maths", cycle: "Junior Cycle", level: "Higher" }]);

    const sofias = listActiveSubjectsForStudent(db, sofia.id);
    expect(sofias.map((s) => s.name)).toEqual(["Biology"]);
  });
});
