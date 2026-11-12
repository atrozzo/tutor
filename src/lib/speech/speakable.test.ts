import { describe, expect, it } from "vitest";
import { MOCK_TUTOR_REPLY } from "../../../e2e/mock-anthropic.mjs";
import { latexToSpeech, sentences, toSpeakable } from "./speakable";

describe("maths in words", () => {
  it.each([
    ["x^2 + 3 = 7", "x squared plus 3 equals 7"],
    ["a^2 + b^2 = c^2", "a squared plus b squared equals c squared"],
    ["x^3", "x cubed"],
    ["2^{10}", "2 to the power of 10"],
    ["E_k = \\frac{1}{2}mv^2", "E k equals a half m v squared"],
    ["\\frac{a+b}{c}", "a plus b over c"],
    ["\\sqrt{16} = 4", "the square root of 16 equals 4"],
    ["\\sqrt[3]{27}", "the cube root of 27"],
    ["x - 3 = 4", "x minus 3 equals 4"],
    ["-5", "minus 5"],
    ["3 \\times 4 \\div 2", "3 times 4 divided by 2"],
    ["x \\leq 5", "x is less than or equal to 5"],
    ["x \\neq 0", "x is not equal to 0"],
    ["90^\\circ", "90 degrees"],
    ["50\\%", "50 percent"],
    ["2\\pi r", "2 pi r"],
    ["\\sin \\theta", "sin theta"],
    ["x_1 + x_2", "x 1 plus x 2"],
    ["\\text{speed} = \\frac{\\text{distance}}{\\text{time}}", "speed equals distance over time"],
    ["\\left( x + 1 \\right)^2", "x plus 1 squared"],
    ["1,000", "1000"],
    ["\\sqrt[x", "the square root of x"],
  ])("%s → %s", (tex, spoken) => {
    expect(latexToSpeech(tex)).toBe(spoken);
  });
});

describe("Markdown to speech", () => {
  it("reads formulas in words and never reads Markdown symbols", () => {
    const text = toSpeakable(
      "## Key idea\n\nA **right-angled** triangle: $a^2 + b^2 = c^2$.\n\n$$\nx = \\frac{1}{2}\n$$\n\n- *first* point\n- second point\n\n1. Step one\n2. Step two\n\n> Remember this\n\n---\n\nSee [the notes](https://example.com).",
    );
    expect(text).toBe(
      "Key idea. A right-angled triangle: a squared plus b squared equals c squared. x equals a half. first point. second point. 1. Step one. 2. Step two. Remember this. See the notes.",
    );
    expect(text).not.toMatch(/[*#$|\\_`>]/);
  });

  it("reads a table row by row", () => {
    expect(toSpeakable("| Term | Meaning |\n|---|---|\n| Erosion | Wearing away of land |\n| Deposition | Dropping of material |")).toBe(
      "Term: Erosion, Meaning: Wearing away of land. Term: Deposition, Meaning: Dropping of material.",
    );
  });

  it("drops the quiz marker and handles a whole tutor reply", () => {
    expect(toSpeakable("Ready for the quiz!\n\n[[QUIZ_READY]]")).toBe("Ready for the quiz!");
    const reply = toSpeakable(MOCK_TUTOR_REPLY("What is erosion?"));
    expect(reply).toContain("Here is a key idea, with a table:");
    expect(reply).toContain("Term: Erosion, Meaning: Wearing away of land.");
    expect(reply).toContain("a squared plus b squared equals c squared");
    expect(reply).toContain("E k equals a half m v squared");
    expect(reply).not.toMatch(/[*#$|\\]/);
  });

  it("keeps plain text and percentages natural", () => {
    expect(toSpeakable("About 70% of the Earth is water & ice.")).toBe("About 70 percent of the Earth is water and ice.");
  });
});

describe("sentences", () => {
  it("splits into short utterances", () => {
    expect(sentences("One. Two! Three? Four")).toEqual(["One.", "Two!", "Three?", "Four"]);
    const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ") + ".";
    expect(sentences(long, 100).every((s) => s.length <= 100)).toBe(true);
    expect(sentences(long, 100).join(" ")).toBe(long);
  });
});
