import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db/client";
import { SPEECH_RATES, studentSettings, VOICE_MODES, type VoiceMode } from "@/db/schema";

/** A student's voice settings (S22), as the pages use them. */
export type VoiceSettings = { mode: VoiceMode; voiceURI: string | null; rate: number; autoSend: boolean };

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = { mode: "voice", voiceURI: null, rate: 1, autoSend: false };

export const VoiceSettingsUpdate = z
  .object({
    mode: z.enum(VOICE_MODES),
    voiceURI: z.string().trim().min(1).max(300).nullable(),
    rate: z
      .number()
      .refine((r) => (SPEECH_RATES as readonly number[]).includes(r), "Choose a speed between 0.75x and 1.5x."),
    autoSend: z.boolean(),
  })
  .partial();

export function getVoiceSettings(db: Db, studentId: number): VoiceSettings {
  const row = db.select().from(studentSettings).where(eq(studentSettings.studentId, studentId)).get();
  if (!row) return DEFAULT_VOICE_SETTINGS;
  return { mode: row.voiceMode, voiceURI: row.voiceURI, rate: row.rate, autoSend: row.autoSend };
}

/** Change some settings; the rest are kept. Returns the settings now stored. */
export function updateVoiceSettings(
  db: Db,
  studentId: number,
  update: z.infer<typeof VoiceSettingsUpdate>,
  now: Date = new Date(),
): VoiceSettings {
  const next = { ...getVoiceSettings(db, studentId), ...VoiceSettingsUpdate.parse(update) };
  const values = { voiceMode: next.mode, voiceURI: next.voiceURI, rate: next.rate, autoSend: next.autoSend, updatedAt: now };
  db.insert(studentSettings)
    .values({ studentId, ...values })
    .onConflictDoUpdate({ target: studentSettings.studentId, set: values })
    .run();
  return next;
}
