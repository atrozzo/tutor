import { describe, expect, it } from "vitest";
import { errorKind, speechErrorMessage, splitResults, withSpoken } from "./transcript";

describe("dictation transcript", () => {
  it("splits final and interim results", () => {
    expect(
      splitResults([
        { transcript: "what is ", isFinal: true },
        { transcript: " a dovetail", isFinal: true },
        { transcript: "joint", isFinal: false },
      ]),
    ).toEqual({ final: "what is a dovetail", interim: "joint" });
    expect(splitResults([])).toEqual({ final: "", interim: "" });
  });

  it("puts spoken words after what was typed, capitalising a new sentence", () => {
    expect(withSpoken("", "what is a joint")).toBe("What is a joint");
    expect(withSpoken("I think", "it is glue")).toBe("I think it is glue");
    expect(withSpoken("I think ", "it is glue")).toBe("I think it is glue");
    expect(withSpoken("That's wrong.", "why is it")).toBe("That's wrong. Why is it");
    expect(withSpoken("Typed", "")).toBe("Typed");
    expect(withSpoken("Typed", "   ")).toBe("Typed");
  });

  it("explains errors in plain words", () => {
    expect(errorKind("not-allowed")).toBe("not-allowed");
    expect(errorKind("service-not-allowed")).toBe("not-allowed");
    expect(errorKind("no-speech")).toBe("no-speech");
    expect(errorKind("bad-grammar")).toBe("other");
    expect(speechErrorMessage("not-allowed")).toContain("microphone is blocked");
    expect(speechErrorMessage("no-speech")).toContain("didn't hear anything");
  });
});
