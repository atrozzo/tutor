/**
 * Hands-free conversation (S31): a small state machine, kept free of the browser
 * so it can be unit-tested. The page wires its effects to the mic, the tutor's
 * voice and the chat.
 *
 *   listening ──(student stops talking)──▶ thinking ──(reply)──▶ speaking ──(done)──▶ listening
 *       ▲                                                          │
 *       └────────────(student talks over the tutor: barge-in)──────┘
 *
 * While the tutor speaks the mic stays on; what it hears interrupts the tutor
 * unless it's just the tutor's own voice coming back (echo).
 */

export type HandsFreeState = "off" | "listening" | "thinking" | "speaking" | "paused";

export type HandsFreeEffects = {
  /** Open the mic for one utterance. */
  listen: () => void;
  /** Close the mic (and drop what it was hearing). */
  stopListening: () => void;
  /** Stop the tutor's voice. */
  stopSpeaking: () => void;
  /** Send what the student said. */
  send: (text: string) => void;
  /** Tell the page the state changed. */
  onState: (state: HandsFreeState, note?: string) => void;
};

/** After this many silences in a row, hands-free pauses itself (saves battery, avoids talking to an empty room). */
export const MAX_SILENCES = 3;

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .split(/\s+/)
    .filter(Boolean);

/**
 * Whether heard words are just the tutor's own voice picked up by the mic: most
 * of them (60% or more) appear in what the tutor is saying.
 */
export function isEcho(heard: string, spoken: string): boolean {
  const h = words(heard);
  if (h.length === 0) return true;
  const s = new Set(words(spoken));
  if (s.size === 0) return false;
  return h.filter((w) => s.has(w)).length / h.length >= 0.6;
}

export class HandsFree {
  state: HandsFreeState = "off";
  private silences = 0;
  private spokenText = "";
  private bargedIn = false;

  constructor(private fx: HandsFreeEffects) {}

  private set(state: HandsFreeState, note?: string) {
    this.state = state;
    this.fx.onState(state, note);
  }

  /** Turn hands-free on: start listening (or wait if the tutor is mid-reply). */
  start(tutorBusy = false) {
    this.silences = 0;
    if (tutorBusy) return this.set("thinking");
    this.set("listening");
    this.fx.listen();
  }

  stop() {
    this.fx.stopListening();
    this.fx.stopSpeaking();
    this.set("off");
  }

  /** One tap pauses everything; another resumes listening. */
  togglePause() {
    if (this.state === "paused") return this.start();
    if (this.state === "off") return;
    this.fx.stopListening();
    this.fx.stopSpeaking();
    this.set("paused");
  }

  /** Words heard so far in the current utterance. */
  heard(text: string) {
    if (this.state === "speaking" && !this.bargedIn && !isEcho(text, this.spokenText)) {
      // Barge-in: the student is talking over the tutor.
      this.bargedIn = true;
      this.fx.stopSpeaking();
      this.set("listening");
    }
  }

  /** The utterance ended (the student paused). */
  utteranceEnded(text: string) {
    if (this.state === "off" || this.state === "paused" || this.state === "thinking") return;
    const said = text.trim();
    const echo = this.state === "speaking" && !this.bargedIn && isEcho(said, this.spokenText);
    if (!said || echo) {
      // Nothing (or only the tutor's own voice): keep listening, unless it's been quiet for a while.
      if (this.state === "listening" && !said && ++this.silences >= MAX_SILENCES) {
        return this.set("paused", "Paused: I didn't hear anything. Tap to carry on.");
      }
      this.fx.listen();
      return;
    }
    this.silences = 0;
    this.bargedIn = false;
    this.set("thinking");
    this.fx.send(said);
  }

  /** The student typed and sent a message themselves: wait for the reply like any other. */
  sentManually() {
    if (this.state === "off" || this.state === "paused") return;
    this.fx.stopListening();
    this.fx.stopSpeaking();
    this.bargedIn = false;
    this.set("thinking");
  }

  /** The mic stopped with an error (other than silence): pause with the reason. */
  failed(reason: string) {
    if (this.state === "off") return;
    this.fx.stopSpeaking();
    this.set("paused", reason);
  }

  /** The tutor's reply arrived. If it will be read aloud, listen while it speaks (for barge-in); otherwise listen now. */
  replied(text: string, willSpeak: boolean) {
    if (this.state !== "thinking") return;
    this.bargedIn = false;
    if (willSpeak) {
      this.spokenText = text;
      this.set("speaking");
    } else {
      this.set("listening");
    }
    this.fx.listen();
  }

  /** The tutor's reply couldn't be got (an error): pause so the student sees it. */
  replyFailed(reason: string) {
    if (this.state === "thinking") this.set("paused", reason);
  }

  /** The tutor finished speaking (or was stopped). */
  doneSpeaking() {
    if (this.state === "speaking") this.set("listening");
  }
}
