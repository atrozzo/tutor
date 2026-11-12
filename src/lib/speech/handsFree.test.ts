import { describe, expect, it } from "vitest";
import { HandsFree, isEcho, MAX_SILENCES, type HandsFreeState } from "./handsFree";

function setup() {
  const calls: string[] = [];
  const states: [HandsFreeState, string | undefined][] = [];
  const hf = new HandsFree({
    listen: () => calls.push("listen"),
    stopListening: () => calls.push("stopListening"),
    stopSpeaking: () => calls.push("stopSpeaking"),
    send: (t) => calls.push(`send:${t}`),
    onState: (s, n) => states.push([s, n]),
  });
  return { hf, calls, states };
}

describe("echo check", () => {
  it("treats words mostly from what the tutor is saying as its own voice", () => {
    const spoken = "Here is a key idea, with a table: the Greek myths explain the world.";
    expect(isEcho("here is a key idea", spoken)).toBe(true);
    expect(isEcho("the greek myths explain", spoken)).toBe(true);
    expect(isEcho("wait I don't understand", spoken)).toBe(false);
    expect(isEcho("what is a myth", spoken)).toBe(false); // 2 of 4 words
    expect(isEcho("", spoken)).toBe(true);
    expect(isEcho("hello", "")).toBe(false);
  });
});

describe("hands-free conversation (S31)", () => {
  it("listens, sends when the student stops, then speaks and listens again after the tutor", () => {
    const { hf, calls } = setup();
    hf.start();
    expect(hf.state).toBe("listening");
    hf.heard("what is a");
    hf.utteranceEnded("What is a myth");
    expect(hf.state).toBe("thinking");
    expect(calls).toEqual(["listen", "send:What is a myth"]);
    hf.replied("A myth is a traditional story.", true);
    expect(hf.state).toBe("speaking");
    expect(calls.at(-1)).toBe("listen"); // the mic stays open while the tutor speaks
    hf.doneSpeaking();
    expect(hf.state).toBe("listening");
  });

  it("without a voice to read the reply, listens straight away", () => {
    const { hf, calls } = setup();
    hf.start();
    hf.utteranceEnded("hello");
    hf.replied("Hi!", false);
    expect(hf.state).toBe("listening");
    expect(calls.at(-1)).toBe("listen");
  });

  it("speaking over the tutor interrupts it (barge-in), and the words are sent", () => {
    const { hf, calls } = setup();
    hf.start();
    hf.utteranceEnded("question");
    hf.replied("Here is a key idea, with a table.", true);
    hf.heard("wait stop");
    expect(calls).toContain("stopSpeaking");
    expect(hf.state).toBe("listening");
    hf.utteranceEnded("wait stop, I have a question");
    expect(calls.at(-1)).toBe("send:wait stop, I have a question");
  });

  it("ignores the tutor's own voice coming back through the mic", () => {
    const { hf, calls } = setup();
    hf.start();
    hf.utteranceEnded("question");
    hf.replied("Here is a key idea, with a table.", true);
    hf.heard("here is a key idea");
    expect(calls).not.toContain("stopSpeaking");
    expect(hf.state).toBe("speaking");
    hf.utteranceEnded("here is a key idea");
    expect(calls.filter((c) => c.startsWith("send:"))).toEqual(["send:question"]);
    expect(calls.at(-1)).toBe("listen"); // keeps listening
  });

  it("one tap pauses everything; another carries on", () => {
    const { hf, calls } = setup();
    hf.start();
    hf.togglePause();
    expect(hf.state).toBe("paused");
    expect(calls.slice(-2)).toEqual(["stopListening", "stopSpeaking"]);
    hf.utteranceEnded("late words"); // a stale mic result after pausing is ignored
    expect(calls.some((c) => c.startsWith("send:"))).toBe(false);
    hf.togglePause();
    expect(hf.state).toBe("listening");
    expect(calls.at(-1)).toBe("listen");
  });

  it(`pauses itself after ${MAX_SILENCES} silences in a row, with a note`, () => {
    const { hf, states } = setup();
    hf.start();
    for (let i = 0; i < MAX_SILENCES; i++) hf.utteranceEnded("");
    expect(hf.state).toBe("paused");
    expect(states.at(-1)?.[1]).toMatch(/didn't hear anything/);
  });

  it("pauses with the reason when the mic or the reply fails; typing works alongside", () => {
    const { hf, states, calls } = setup();
    hf.start();
    hf.failed("The microphone is blocked.");
    expect(states.at(-1)).toEqual(["paused", "The microphone is blocked."]);
    hf.togglePause();
    hf.sentManually();
    expect(hf.state).toBe("thinking");
    expect(calls).toContain("stopListening");
    hf.replyFailed("The tutor isn't available.");
    expect(states.at(-1)).toEqual(["paused", "The tutor isn't available."]);
    hf.stop();
    expect(hf.state).toBe("off");
  });

  it("started while the tutor is replying, waits for the reply", () => {
    const { hf, calls } = setup();
    hf.start(true);
    expect(hf.state).toBe("thinking");
    expect(calls).toEqual([]);
    hf.replied("Hello", true);
    expect(hf.state).toBe("speaking");
  });
});
