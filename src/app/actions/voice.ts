"use server";

import { db } from "@/db";
import { requireUser } from "@/lib/auth/dal";
import { updateVoiceSettings, VoiceSettingsUpdate, type VoiceSettings } from "@/lib/voiceSettings";

/** Save the signed-in student's voice settings (S22). */
export async function saveVoiceSettingsAction(update: unknown): Promise<{ ok: true; settings: VoiceSettings } | { ok: false; error: string }> {
  const user = await requireUser("student");
  const parsed = VoiceSettingsUpdate.safeParse(update);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Those settings aren't valid." };
  return { ok: true, settings: updateVoiceSettings(db(), user.id, parsed.data) };
}
