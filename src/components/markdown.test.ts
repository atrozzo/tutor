import { describe, expect, it } from "vitest";
import { normaliseDisplayMath } from "./Markdown";

describe("normaliseDisplayMath", () => {
  it("turns a whole-line $$...$$ into the block form", () => {
    expect(normaliseDisplayMath("Formula:\n\n$$E_k = \\frac{1}{2}mv^2$$\n\nDone")).toBe(
      "Formula:\n\n$$\nE_k = \\frac{1}{2}mv^2\n$$\n\nDone",
    );
  });

  it("leaves block maths, inline maths and money amounts alone", () => {
    const block = "$$\nx = 1\n$$";
    expect(normaliseDisplayMath(block)).toBe(block);
    expect(normaliseDisplayMath("Use $a^2$ and $$b$$ inside a sentence.")).toBe("Use $a^2$ and $$b$$ inside a sentence.");
    expect(normaliseDisplayMath("It costs $5 and $10.")).toBe("It costs $5 and $10.");
  });
});
