import Anthropic from "@anthropic-ai/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorLog } from "@/db/schema";
import { testDb } from "@/test/db";
import { BudgetExceededError } from "./ai/budget";
import { describeError, errorCountSince, errorsInLastDay, log, recentErrors, redact, reportError, requestIdFrom } from "./log";

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.LOG_LEVEL;
});

function capture() {
  const out: string[] = [];
  vi.spyOn(process.stdout, "write").mockImplementation((s) => (out.push(String(s)), true));
  vi.spyOn(process.stderr, "write").mockImplementation((s) => (out.push(String(s)), true));
  return out;
}

describe("JSON logs (S34)", () => {
  it("write one JSON object per line with time, level, message and request id", () => {
    const out = capture();
    log("info", "storage ready", { requestId: "req-1", files: 3 });
    const line = JSON.parse(out[0]);
    expect(line).toMatchObject({ level: "info", msg: "storage ready", requestId: "req-1", files: 3 });
    expect(Date.parse(line.time)).not.toBeNaN();
    expect(out[0].endsWith("\n")).toBe(true);
  });

  it("never include message content", () => {
    expect(redact({ content: "I feel sad", text: "x", prompt: "p", answer: "a", note: "n", studentId: 2, requestId: "r" })).toEqual({
      content: "[redacted]",
      text: "[redacted]",
      prompt: "[redacted]",
      answer: "[redacted]",
      note: "[redacted]",
      studentId: 2,
      requestId: "r",
    });
  });

  it("respect LOG_LEVEL", () => {
    process.env.LOG_LEVEL = "warn";
    const out = capture();
    log("info", "quiet");
    log("warn", "loud");
    expect(out.map((l) => JSON.parse(l).msg)).toEqual(["loud"]);
  });
});

describe("error reports", () => {
  it("record the kind of error, a short message and the HTTP status, not the request", () => {
    const err = new Anthropic.InternalServerError(500, { type: "error" }, "Mock server error", new Headers());
    expect(describeError(err)).toMatchObject({ status: 500 });
    expect(describeError(new Error("x".repeat(1000))).message).toHaveLength(300);
    expect(describeError("plain")).toEqual({ name: "Error", message: "plain", status: null });
  });

  it("are logged as JSON and kept for the parent's page, newest first", () => {
    const db = testDb();
    const out = capture();
    reportError(db, "chat.tutor", new Error("Upstream down"), { requestId: "abc", studentId: 2 });
    reportError(db, "chat.guard", new BudgetExceededError(), { level: "warn" });
    const line = JSON.parse(out[0]);
    expect(line).toMatchObject({ level: "error", msg: "chat.tutor failed", requestId: "abc", studentId: 2, error: "Error", errorMessage: "Upstream down" });
    expect(recentErrors(db).map((e) => [e.source, e.level, e.name])).toEqual([
      ["chat.guard", "warn", "BudgetExceededError"],
      ["chat.tutor", "error", "Error"],
    ]);
    expect(recentErrors(db)[1]).toMatchObject({ requestId: "abc", studentId: 2, message: "Upstream down" });
    expect(errorsInLastDay(db)).toBe(2);
    expect(errorCountSince(db, new Date(Date.now() + 60_000))).toBe(0);
  });

  it("keep only the newest 1000", () => {
    const db = testDb();
    capture();
    db.insert(errorLog)
      .values(Array.from({ length: 1005 }, (_, i) => ({ createdAt: new Date(), level: "warn" as const, source: "t", name: "E", message: `m${i}` })))
      .run();
    reportError(db, "t", new Error("newest"));
    const all = db.select().from(errorLog).all();
    expect(all).toHaveLength(1000);
    expect(recentErrors(db, 1)[0].message).toBe("newest");
  });

  it("drop text that errors quote back (model replies, JSON excerpts)", () => {
    const parse = new Anthropic.AnthropicError('Failed to parse structured output: SyntaxError: Unexpected token \'I\', "I feel sad" is not valid JSON');
    expect(describeError(parse).message).toBe("Failed to parse structured output (details not recorded)");
    let syntax: unknown;
    try {
      JSON.parse("my secret answer");
    } catch (err) {
      syntax = err;
    }
    expect(describeError(syntax).message).not.toContain("secret");
  });

  it("treat the monthly AI cap as a warning wherever it is hit", () => {
    const db = testDb();
    capture();
    reportError(db, "quiz.generate", new BudgetExceededError());
    expect(recentErrors(db)[0].level).toBe("warn");
  });

  it("keep a caller's request id only if it looks like one", () => {
    expect(requestIdFrom("abc-123")).toBe("abc-123");
    expect(requestIdFrom("x".repeat(500))).toMatch(/^[0-9a-f-]{36}$/);
    expect(requestIdFrom('a"b c')).toMatch(/^[0-9a-f-]{36}$/);
    expect(requestIdFrom(null)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("never throw, even if recording fails", () => {
    const db = testDb();
    capture();
    db.$client.close();
    expect(() => reportError(db, "x", new Error("boom"))).not.toThrow();
    expect(() => reportError(null, "x", new Error("boom"))).not.toThrow();
  });
});
