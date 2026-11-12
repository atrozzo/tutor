import type { Page } from "@playwright/test";

/**
 * Replaces the browser's speech recognition with a scripted one: after start(),
 * it "hears" the phrases one after another (interim results, then the last one
 * final), and ends when stop() is called. Error "not-allowed" can be scripted too.
 *
 * Hands-free (S31) listens one utterance at a time (continuous = false): each such
 * start() takes the next of `turns` (phrases, then it ends by itself, as when the
 * speaker pauses), or reports "no-speech" when there are none left.
 */
export async function fakeSpeech(page: Page, script: { phrases?: string[]; error?: string; turns?: string[][] } | "unsupported") {
  await page.addInitScript((s) => {
    const w = window as unknown as Record<string, unknown>;
    if (s === "unsupported") {
      delete w.SpeechRecognition;
      delete w.webkitSpeechRecognition;
      return;
    }
    const cfg: { phrases?: string[]; error?: string; turns?: string[][] } = s;
    w.__turn = 0;
    w.__recognitionStarts = 0;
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
        w.__recognitionStarts = (w.__recognitionStarts as number) + 1;
        if (!this.continuous && cfg.turns) {
          const turn = cfg.turns[w.__turn as number];
          w.__turn = (w.__turn as number) + 1;
          if (!turn) {
            this.timers.push(window.setTimeout(() => (this.onerror?.({ error: "no-speech" }), this.end()), 300));
            return;
          }
          turn.forEach((text, i, all) => {
            this.timers.push(
              window.setTimeout(() => {
                const result = Object.assign([{ transcript: text }], { isFinal: i === all.length - 1 });
                this.onresult?.({ results: [result] });
                if (i === all.length - 1) this.timers.push(window.setTimeout(() => this.end(), 50));
              }, 150 * (i + 1)),
            );
          });
          return;
        }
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

/**
 * Replaces text-to-speech with a recorder: every utterance's text is kept in
 * window.__spoken, each "plays" for 250 ms, and cancel() is counted in
 * window.__cancels. "unsupported" removes speech synthesis entirely; "online-only"
 * offers only a network voice, which the app must never use.
 */
export async function fakeSynthesis(page: Page, mode: "supported" | "unsupported" | "online-only" = "supported") {
  await page.addInitScript((m) => {
    const w = window as unknown as Record<string, unknown>;
    if (m === "unsupported") {
      delete w.speechSynthesis;
      delete w.SpeechSynthesisUtterance;
      return;
    }
    type Utt = { text: string; lang: string; rate: number; voice: unknown; onend: (() => void) | null; onerror: (() => void) | null };
    const spoken: { text: string; lang: string; rate: number; voice: string | null }[] = [];
    const queue: Utt[] = [];
    let timer = 0;
    let current: Utt | null = null;
    w.__spoken = spoken;
    w.__cancels = 0;
    const next = () => {
      current = queue.shift() ?? null;
      synth.speaking = !!current;
      if (!current) return;
      spoken.push({ text: current.text, lang: current.lang, rate: current.rate, voice: (current.voice as { voiceURI?: string } | null)?.voiceURI ?? null });
      const u = current;
      timer = window.setTimeout(() => {
        u.onend?.();
        next();
      }, 250);
    };
    const synth = {
      speaking: false,
      getVoices: () =>
        m === "online-only"
          ? [{ voiceURI: "fake-online", name: "Online voice", lang: "en-US", localService: false }]
          : [
              { voiceURI: "fake-ie", name: "Irish voice", lang: "en-IE", localService: true },
              { voiceURI: "fake-gb", name: "British voice", lang: "en-GB", localService: true },
              { voiceURI: "fake-online", name: "Online voice", lang: "en-US", localService: false },
            ],
      speak(u: Utt) {
        queue.push(u);
        if (!current) next();
      },
      cancel() {
        w.__cancels = (w.__cancels as number) + 1;
        clearTimeout(timer);
        const dropped = [current, ...queue.splice(0)].filter(Boolean) as Utt[];
        current = null;
        synth.speaking = false;
        dropped.forEach((u) => u.onerror?.());
      },
      addEventListener() {},
      removeEventListener() {},
    };
    class FakeUtterance {
      lang = "";
      rate = 1;
      voice: unknown = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(public text: string) {}
    }
    Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
    w.SpeechSynthesisUtterance = FakeUtterance;
  }, mode);
}
