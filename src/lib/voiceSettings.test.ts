import { describe, expect, it } from "vitest";
import { testDb } from "@/test/db";
import { createInitialAccounts } from "./auth/accounts";
import { DEFAULT_VOICE_SETTINGS, getVoiceSettings, updateVoiceSettings, VoiceSettingsUpdate } from "./voiceSettings";

async function setup() {
  const db = testDb();
  const [, luca, sofia] = await createInitialAccounts(db, {
    parent: { displayName: "Angelo", password: "parent-pass-1", confirmPassword: "parent-pass-1" },
    students: [
      { displayName: "Luca", schoolYear: "3rd Year", secretKind: "pin", secret: "1234" },
      { displayName: "Sofia", schoolYear: "5th Year", secretKind: "pin", secret: "5678" },
    ],
  });
  return { db, luca, sofia };
}

describe("voice settings (S22)", () => {
  it("start as voice mode, automatic voice, normal speed, no auto-send", async () => {
    const { db, luca } = await setup();
    expect(getVoiceSettings(db, luca.id)).toEqual(DEFAULT_VOICE_SETTINGS);
    expect(DEFAULT_VOICE_SETTINGS).toEqual({ mode: "voice", voiceURI: null, rate: 1, autoSend: false });
  });

  it("are remembered per student; a change keeps the other settings", async () => {
    const { db, luca, sofia } = await setup();
    updateVoiceSettings(db, luca.id, { mode: "text" });
    updateVoiceSettings(db, luca.id, { voiceURI: "Moira", rate: 1.25 });
    expect(getVoiceSettings(db, luca.id)).toEqual({ mode: "text", voiceURI: "Moira", rate: 1.25, autoSend: false });
    updateVoiceSettings(db, luca.id, { voiceURI: null, autoSend: true });
    expect(getVoiceSettings(db, luca.id)).toEqual({ mode: "text", voiceURI: null, rate: 1.25, autoSend: true });
    expect(getVoiceSettings(db, sofia.id)).toEqual(DEFAULT_VOICE_SETTINGS);
  });

  it("only accept the offered speeds and modes", async () => {
    expect(VoiceSettingsUpdate.safeParse({ rate: 0.75 }).success).toBe(true);
    expect(VoiceSettingsUpdate.safeParse({ rate: 1.5 }).success).toBe(true);
    expect(VoiceSettingsUpdate.safeParse({ rate: 2 }).success).toBe(false);
    expect(VoiceSettingsUpdate.safeParse({ rate: 0.5 }).success).toBe(false);
    expect(VoiceSettingsUpdate.safeParse({ mode: "shout" }).success).toBe(false);
    expect(VoiceSettingsUpdate.safeParse({ voiceURI: "x".repeat(301) }).success).toBe(false);
    const { db, luca } = await setup();
    expect(() => updateVoiceSettings(db, luca.id, { rate: 3 })).toThrow();
  });
});
