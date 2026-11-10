"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/db";
import { HOME_FOR_ROLE } from "@/lib/auth/access";
import { authenticate, createInitialAccounts, hasAccounts, SetupAlreadyDoneError } from "@/lib/auth/accounts";
import { clearSessionCookie, readSessionToken, setSessionCookie } from "@/lib/auth/dal";
import { createSession, deleteSession, purgeExpiredSessions } from "@/lib/auth/sessions";
import { fieldErrors, SetupSchema, setupInputFromForm } from "@/lib/auth/validation";

export type SetupState = { errors?: Record<string, string>; message?: string };
export type LoginState = { error?: string };

/** First-run wizard: create the parent and both students, then sign the parent in. */
export async function setupAction(_prev: SetupState, form: FormData): Promise<SetupState> {
  if (hasAccounts(db())) redirect("/login");

  const parsed = SetupSchema.safeParse(setupInputFromForm(form));
  if (!parsed.success) {
    return { errors: fieldErrors(parsed.error), message: "Please fix the highlighted fields." };
  }

  let parentId: number;
  try {
    const created = await createInitialAccounts(db(), parsed.data);
    parentId = created[0].id;
  } catch (err) {
    if (err instanceof SetupAlreadyDoneError) redirect("/login");
    throw err;
  }

  const session = createSession(db(), parentId);
  await setSessionCookie(session.token, session.expiresAt);
  redirect("/admin");
}

const LoginSchema = z.object({
  userId: z.coerce.number().int().positive(),
  secret: z.string().min(1).max(200),
});

export async function loginAction(_prev: LoginState, form: FormData): Promise<LoginState> {
  const parsed = LoginSchema.safeParse({ userId: form.get("userId"), secret: form.get("secret") });
  if (!parsed.success) return { error: "Choose your name and enter your PIN or password." };

  const result = await authenticate(db(), parsed.data.userId, parsed.data.secret);
  if (!result.ok) {
    if (result.reason === "locked") {
      const mins = Math.max(1, Math.ceil((result.retryAt.getTime() - Date.now()) / 60000));
      return { error: `Too many wrong tries. Try again in ${mins} minute${mins === 1 ? "" : "s"}.` };
    }
    return { error: "That's not right. Try again." };
  }

  purgeExpiredSessions(db());
  const session = createSession(db(), result.user.id);
  await setSessionCookie(session.token, session.expiresAt);
  redirect(HOME_FOR_ROLE[result.user.role]);
}

export async function logoutAction(): Promise<void> {
  deleteSession(db(), await readSessionToken());
  await clearSessionCookie();
  redirect("/login");
}
