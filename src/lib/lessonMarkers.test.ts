import { describe, expect, it } from "vitest";
import { hasQuizReady, QUIZ_READY_MARKER, stripMarkers } from "./lessonMarkers";

describe("quiz-ready marker", () => {
  it("is detected anywhere in a reply", () => {
    expect(hasQuizReady(`Well done!\n\n${QUIZ_READY_MARKER}`)).toBe(true);
    expect(hasQuizReady("Not yet, let's keep going.")).toBe(false);
  });

  it("is removed for display", () => {
    expect(stripMarkers(`You're ready for the quiz.\n\n${QUIZ_READY_MARKER}`)).toBe("You're ready for the quiz.");
  });

  it("hides a marker that is still arriving while streaming, but not ordinary brackets", () => {
    expect(stripMarkers("You're ready.\n\n[[QUI", true)).toBe("You're ready.");
    expect(stripMarkers("You're ready.\n\n[", true)).toBe("You're ready.");
    expect(stripMarkers("See [1] for details", true)).toBe("See [1] for details");
    expect(stripMarkers("Array a[[i]]", false)).toBe("Array a[[i]]");
  });
});
