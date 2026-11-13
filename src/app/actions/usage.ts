"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { MAX_CAP, MIN_CAP, setMonthlyCap } from "@/lib/ai/budget";
import { providerConfigured, setProvider } from "@/lib/ai/chatAi";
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

export type ProviderState = { error?: string; ok?: boolean };

/** The parent chooses which AI runs the tutor chat, the on-topic check and session notes (ADR-10). */
export async function setProviderAction(_prev: ProviderState, form: FormData): Promise<ProviderState> {
  await requireUser("parent");
  const parsed = z.enum(["anthropic", "openai"]).safeParse(form.get("provider"));
  if (!parsed.success) return { error: "Choose Claude or ChatGPT." };
  if (!providerConfigured(parsed.data)) {
    return { error: `Add ${parsed.data === "openai" ? "OPENAI_API_KEY" : "ANTHROPIC_API_KEY"} to the .env file and restart the app first.` };
  }
  setProvider(db(), parsed.data);
  refresh();
  return { ok: true };
}
