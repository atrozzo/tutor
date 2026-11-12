import type { Page } from "@playwright/test";

/**
 * Replaces the browser's speech recognition with a scripted one: after start(),
 * it "hears" the phrases one after another (interim results, then the last one
 * final), and ends when stop() is called. Error "not-allowed" can be scripted too.
 */
export async function fakeSpeech(page: Page, script: { phrases?: string[]; error?: string } | "unsupported") {
  await page.addInitScript((s) => {
    const w = window as unknown as Record<string, unknown>;
    if (s === "unsupported") {
      delete w.SpeechRecognition;
      delete w.webkitSpeechRecognition;
      return;
    }
    const cfg: { phrases?: string[]; error?: string } = s;
    class FakeRecognition {
      lang = "";
      continuous = false;
      interimResults = false;
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: { error: string }) => void) | null = null;
      onend: (() => void) | null = null;
      private timers: number[] = [];
      private ended = false;
      start() {
        w.__speechLang = this.lang;
        if (cfg.error) {
          this.timers.push(window.setTimeout(() => (this.onerror?.({ error: cfg.error! }), this.end()), 50));
          return;
        }
        (cfg.phrases ?? []).forEach((text, i, all) => {
          this.timers.push(
            window.setTimeout(() => {
              const result = Object.assign([{ transcript: text }], { isFinal: i === all.length - 1 });
              this.onresult?.({ results: [result] });
            }, 150 * (i + 1)),
          );
        });
      }
      stop() {
        window.setTimeout(() => this.end(), 30);
      }
      abort() {
        this.timers.forEach(clearTimeout);
        this.end();
      }
      private end() {
        if (this.ended) return;
        this.ended = true;
        this.onend?.();
      }
    }
    w.SpeechRecognition = FakeRecognition;
    w.webkitSpeechRecognition = FakeRecognition;
  }, script);
}
