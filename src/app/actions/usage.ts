"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { MAX_CAP, MIN_CAP, setMonthlyCap } from "@/lib/ai/budget";
import { requireUser } from "@/lib/auth/dal";

export type CapState = { error?: string; ok?: boolean };

/** The parent changes the monthly AI spend cap (S27). */
export async function setCapAction(_prev: CapState, form: FormData): Promise<CapState> {
  await requireUser("parent");
  const parsed = z.coerce
    .number({ message: "Enter an amount in euro." })
    .min(MIN_CAP, `The cap must be at least €${MIN_CAP}.`)
    .max(MAX_CAP, `The cap can be at most €${MAX_CAP}.`)
    .safeParse(String(form.get("cap") ?? "").trim() || "x");
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Enter an amount in euro." };
  setMonthlyCap(db(), parsed.data);
  refresh();
  return { ok: true };
}
