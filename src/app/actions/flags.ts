"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/dal";
import { acknowledgeFlag } from "@/lib/flags";

/** The parent marks a flagged message as seen (S25). */
export async function acknowledgeFlagAction(form: FormData): Promise<void> {
  await requireUser("parent");
  const id = z.coerce.number().int().positive().safeParse(form.get("messageId"));
  if (id.success) acknowledgeFlag(db(), id.data);
  refresh();
}
