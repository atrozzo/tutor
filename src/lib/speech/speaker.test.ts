import { describe, expect, it } from "vitest";
import { pickVoice } from "./speaker";

describe("choosing a voice", () => {
  const voices = [
    { voiceURI: "us", lang: "en-US" },
    { voiceURI: "gb", lang: "en-GB" },
    { voiceURI: "ie", lang: "en_IE" },
    { voiceURI: "fr", lang: "fr-FR" },
  ];
  it("prefers the chosen voice, then Irish, British, any English", () => {
    expect(pickVoice(voices, "us")?.voiceURI).toBe("us");
    expect(pickVoice(voices)?.voiceURI).toBe("ie");
    expect(pickVoice(voices.filter((v) => v.voiceURI !== "ie"))?.voiceURI).toBe("gb");
    expect(pickVoice([voices[0], voices[3]])?.voiceURI).toBe("us");
    expect(pickVoice([voices[3]])).toBeUndefined();
    expect(pickVoice(voices, "missing")?.voiceURI).toBe("ie");
  });
});
