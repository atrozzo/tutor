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
  it("never uses a network voice, even if chosen or the only one", () => {
    const gb = [
      { voiceURI: "google-gb", lang: "en-GB", localService: false },
      { voiceURI: "local-gb", lang: "en-GB", localService: true },
    ];
    expect(pickVoice(gb)?.voiceURI).toBe("local-gb");
    expect(pickVoice(gb, "google-gb")?.voiceURI).toBe("local-gb");
    // Only network English voices: nothing is read aloud.
    expect(pickVoice([gb[0]])).toBeUndefined();
    expect(pickVoice([gb[0], { voiceURI: "fr", lang: "fr-FR", localService: true }])).toBeUndefined();
    // A non-English chosen voice isn't used either.
    expect(pickVoice([...gb, { voiceURI: "fr", lang: "fr-FR" }], "fr")?.voiceURI).toBe("local-gb");
  });
});
