import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db/client";
import { SUBJECT_CYCLES, SUBJECT_LEVELS, subjects, users, type Subject } from "@/db/schema";

export const SubjectInputSchema = z.object({
  name: z.string().trim().min(1, "Enter a subject name").max(60, "Use 60 characters or fewer"),
  cycle: z.enum(SUBJECT_CYCLES, { message: "Choose Junior Cycle or Leaving Cert" }),
  level: z.enum(SUBJECT_LEVELS, { message: "Choose a level" }),
  notes: z
    .string()
    .trim()
    .max(1000, "Keep notes under 1000 characters")
    .transform((v) => (v === "" ? null : v)),
});
export type SubjectInput = z.infer<typeof SubjectInputSchema>;

export function subjectInputFromForm(form: FormData) {
  const get = (k: string) => String(form.get(k) ?? "");
  return { name: get("name"), cycle: get("cycle"), level: get("level"), notes: get("notes") };
}

export class SubjectError extends Error {
  override name = "SubjectError";
  constructor(
    message: string,
    readonly field?: keyof SubjectInput,
  ) {
    super(message);
  }
}

/** Throws unless `studentId` is a student account. */
function assertStudent(db: Db, studentId: number): void {
  const user = db.select({ role: users.role }).from(users).where(eq(users.id, studentId)).get();
  if (user?.role !== "student") throw new SubjectError("Unknown student");
}

/** Active subject names must be unique per student (case-insensitive). */
function assertUniqueName(db: Db, studentId: number, name: string, exceptId?: number): void {
  const clash = db
    .select({ id: subjects.id })
    .from(subjects)
    .where(
      and(
        eq(subjects.studentId, studentId),
        isNull(subjects.archivedAt),
        sql`lower(${subjects.name}) = lower(${name})`,
        exceptId ? ne(subjects.id, exceptId) : undefined,
      ),
    )
    .get();
  if (clash) throw new SubjectError("This student already has a subject with that name", "name");
}

// ---------- parent-side operations (callers must already be the parent) ----------

export function createSubject(db: Db, studentId: number, input: SubjectInput): Subject {
  assertStudent(db, studentId);
  assertUniqueName(db, studentId, input.name);
  return db.insert(subjects).values({ studentId, ...input }).returning().get();
}

export function getSubject(db: Db, id: number): Subject | undefined {
  return db.select().from(subjects).where(eq(subjects.id, id)).get();
}

export function updateSubject(db: Db, id: number, input: SubjectInput): Subject {
  const existing = getSubject(db, id);
  if (!existing) throw new SubjectError("Subject not found");
  if (!existing.archivedAt) assertUniqueName(db, existing.studentId, input.name, id);
  return db.update(subjects).set(input).where(eq(subjects.id, id)).returning().get();
}

export function setSubjectArchived(db: Db, id: number, archived: boolean, now: Date = new Date()): Subject {
  const existing = getSubject(db, id);
  if (!existing) throw new SubjectError("Subject not found");
  if (!archived) assertUniqueName(db, existing.studentId, existing.name, id);
  return db
    .update(subjects)
    .set({ archivedAt: archived ? now : null })
    .where(eq(subjects.id, id))
    .returning()
    .get();
}

/** All subjects of one student for the parent view, active first. */
export function listSubjectsForParent(db: Db, studentId: number): Subject[] {
  return db
    .select()
    .from(subjects)
    .where(eq(subjects.studentId, studentId))
    .orderBy(sql`${subjects.archivedAt} is not null`, asc(subjects.name))
    .all();
}

// ---------- student-side reads (always scoped to the signed-in student) ----------

/** What a student may see of their subjects: active ones only, no archive data. */
export type StudentSubject = Pick<Subject, "id" | "name" | "cycle" | "level">;

export function listActiveSubjectsForStudent(db: Db, studentId: number): StudentSubject[] {
  return db
    .select({ id: subjects.id, name: subjects.name, cycle: subjects.cycle, level: subjects.level })
    .from(subjects)
    .where(and(eq(subjects.studentId, studentId), isNull(subjects.archivedAt)))
    .orderBy(asc(subjects.name))
    .all();
}
