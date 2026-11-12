"use server";

import { refresh, revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/dal";
import { fieldErrors } from "@/lib/auth/validation";
import {
  createSubject,
  setSubjectArchived,
  SubjectError,
  SubjectInputSchema,
  subjectInputFromForm,
  updateSubject,
} from "@/lib/subjects";

export type SubjectFormState = { errors?: Record<string, string>; message?: string; ok?: boolean };

const Id = z.coerce.number().int().positive();

function toState(err: unknown): SubjectFormState {
  if (err instanceof SubjectError) {
    return err.field ? { errors: { [err.field]: err.message } } : { message: err.message };
  }
  throw err;
}

/** Parent adds a subject for one student. */
export async function createSubjectAction(_prev: SubjectFormState, form: FormData): Promise<SubjectFormState> {
  await requireUser("parent");
  const studentId = Id.safeParse(form.get("studentId"));
  if (!studentId.success) return { message: "Unknown student" };

  const parsed = SubjectInputSchema.safeParse(subjectInputFromForm(form));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    createSubject(db(), studentId.data, parsed.data);
  } catch (err) {
    return toState(err);
  }
  refresh();
  return { ok: true };
}

/** Parent renames a subject or changes its level/notes. */
export async function updateSubjectAction(_prev: SubjectFormState, form: FormData): Promise<SubjectFormState> {
  await requireUser("parent");
  const id = Id.safeParse(form.get("id"));
  if (!id.success) return { message: "Subject not found" };

  const parsed = SubjectInputSchema.safeParse(subjectInputFromForm(form));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    updateSubject(db(), id.data, parsed.data);
  } catch (err) {
    return toState(err);
  }
  // A redirect alone can show the parent area this tab already has cached, with the old name.
  revalidatePath("/admin");
  redirect("/admin");
}

/** Archive hides a subject from the student; restore brings it back. */
export async function setArchivedAction(form: FormData): Promise<void> {
  await requireUser("parent");
  const id = Id.parse(form.get("id"));
  const archived = form.get("archived") === "true";
  try {
    setSubjectArchived(db(), id, archived);
  } catch (err) {
    // Restoring can clash with an active subject of the same name; leave it archived.
    if (!(err instanceof SubjectError)) throw err;
  }
  refresh();
}
