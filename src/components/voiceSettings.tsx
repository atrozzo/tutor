"use client";

import { createContext, useCallback, useContext, useState, useSyncExternalStore, type ReactNode } from "react";
import { saveVoiceSettingsAction } from "@/app/actions/voice";
import { SPEECH_RATES } from "@/db/enums";
import type { VoiceSettings } from "@/lib/voiceSettings";
import { speakMessage, stopSpeaking, useCanSpeak } from "./readAloud";

/** The signed-in student's voice settings (S22), shared by the chat and the quiz on a page. */
const Ctx = createContext<{
  settings: VoiceSettings;
  update: (change: Partial<VoiceSettings>) => void;
  error: string | null;
} | null>(null);

export function VoiceSettingsProvider({ initial, children }: { initial: VoiceSettings; children: ReactNode }) {
  const [settings, setSettings] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const update = useCallback((change: Partial<VoiceSettings>) => {
    setError(null);
    let previous: VoiceSettings | null = null;
    setSettings((current) => {
      previous = current;
      return { ...current, ...change };
    });
    if (change.mode === "text") stopSpeaking();
    // A failed save puts back only what this change touched, and only if nothing newer changed it since.
    const revert = () =>
      setSettings((current) => {
        if (!previous) return current;
        const back = { ...current };
        for (const key of Object.keys(change) as (keyof VoiceSettings)[]) {
          if (current[key] === change[key]) (back as Record<string, unknown>)[key] = previous[key];
        }
        return back;
      });
    saveVoiceSettingsAction(change)
      .then((res) => {
        if (!res.ok) {
          revert();
          setError(res.error);
        }
      })
      .catch(() => {
        revert();
        setError("Your settings couldn't be saved. Check the connection and try again.");
      });
  }, []);
  return <Ctx.Provider value={{ settings, update, error }}>{children}</Ctx.Provider>;
}

export function useVoiceSettings() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useVoiceSettings needs a VoiceSettingsProvider");
  return ctx;
}

type VoiceOption = { voiceURI: string; name: string; lang: string };
let cachedKey = "";
let cachedVoices: VoiceOption[] = [];
const NO_VOICES: VoiceOption[] = [];

/**
 * The device's own (on-device) English voices, Irish and British first. Online
 * voices aren't offered: they would send the tutor's words to another company.
 */
function deviceVoices(): VoiceOption[] {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return NO_VOICES;
  const all = window.speechSynthesis
    .getVoices()
    .filter((v) => v.lang.toLowerCase().startsWith("en") && v.localService !== false);
  const key = all.map((v) => v.voiceURI).join("|");
  if (key !== cachedKey) {
    const rank = (lang: string) => (/en[-_]ie/i.test(lang) ? 0 : /en[-_]gb/i.test(lang) ? 1 : 2);
    cachedKey = key;
    cachedVoices = all
      .map((v) => ({ voiceURI: v.voiceURI, name: v.name, lang: v.lang }))
      .sort((a, b) => rank(a.lang) - rank(b.lang) || a.name.localeCompare(b.name));
  }
  return cachedVoices;
}

function useDeviceVoices(): VoiceOption[] {
  return useSyncExternalStore(
    (cb) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) return () => {};
      window.speechSynthesis.addEventListener?.("voiceschanged", cb);
      const timer = setTimeout(cb, 300); // some browsers fill the list without the event
      return () => {
        window.speechSynthesis.removeEventListener?.("voiceschanged", cb);
        clearTimeout(timer);
      };
    },
    deviceVoices,
    () => NO_VOICES,
  );
}

const SAMPLE = "Hi! This is how I'll sound when I read my replies to you.";

/**
 * Voice / Text-only switch, and the voice, speed and auto-send settings (S22).
 * Remembered for the student on every device.
 */
export function VoiceSettingsPanel({ micAvailable }: { micAvailable: boolean }) {
  const { settings, update, error } = useVoiceSettings();
  const canSpeak = useCanSpeak();
  const voices = useDeviceVoices();
  const voice = settings.mode === "voice";

  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <div role="radiogroup" aria-label="How you talk to the tutor" className="inline-flex overflow-hidden rounded-full border border-black/20 dark:border-white/25">
          {(["voice", "text"] as const).map((mode) => (
            <label
              key={mode}
              className={`cursor-pointer px-3 py-1.5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-blue-500 ${
                settings.mode === mode ? "bg-blue-600 text-white" : "hover:bg-black/5 dark:hover:bg-white/10"
              }`}
            >
              <input
                type="radio"
                name="voice-mode"
                value={mode}
                checked={settings.mode === mode}
                onChange={() => update({ mode })}
                className="sr-only"
              />
              {mode === "voice" ? "🔊 Voice" : "⌨️ Text only"}
            </label>
          ))}
        </div>
        {voice && (canSpeak || micAvailable) && (
          <details className="group">
            <summary className="cursor-pointer select-none underline-offset-2 hover:underline">Voice settings</summary>
            <div className="mt-2 space-y-3 rounded-xl border border-black/15 dark:border-white/20 px-3 py-3">
              {canSpeak && (
                <>
                  <label className="block space-y-1">
                    <span className="font-medium">Voice</span>
                    <select
                      value={settings.voiceURI ?? ""}
                      onChange={(e) => update({ voiceURI: e.target.value || null })}
                      className="block w-full rounded-md border border-black/20 dark:border-white/25 bg-transparent px-2 py-1.5"
                    >
                      <option value="">Automatic (Irish English if this device has it)</option>
                      {settings.voiceURI && !voices.some((v) => v.voiceURI === settings.voiceURI) && (
                        <option value={settings.voiceURI}>Chosen on another device (automatic here)</option>
                      )}
                      {voices.map((v) => (
                        <option key={v.voiceURI} value={v.voiceURI}>
                          {v.name} ({v.lang})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span className="font-medium">Speed</span>
                    <select
                      value={settings.rate}
                      onChange={(e) => update({ rate: Number(e.target.value) })}
                      className="block w-full rounded-md border border-black/20 dark:border-white/25 bg-transparent px-2 py-1.5"
                    >
                      {SPEECH_RATES.map((r) => (
                        <option key={r} value={r}>
                          {r === 1 ? "Normal (1x)" : `${r}x`}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    onClick={() => speakMessage(-1, SAMPLE, { voiceURI: settings.voiceURI, rate: settings.rate })}
                    className="rounded-full border px-3 py-1"
                  >
                    ▶ Test the voice
                  </button>
                </>
              )}
              {micAvailable && (
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={settings.autoSend} onChange={(e) => update({ autoSend: e.target.checked })} />
                  Send when I stop speaking
                </label>
              )}
            </div>
          </details>
        )}
      </div>
      {error && (
        <p role="alert" className="text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
