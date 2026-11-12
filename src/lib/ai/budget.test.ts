import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { openDb } from "@/db/client";
import { runMigrations } from "@/db/migrate";
import { aiUsage } from "@/db/schema";
import { testDb } from "@/test/db";
import { createInitialAccounts } from "../auth/accounts";
import { assertBudget, BudgetExceededError, budgetStatus, monthBreakdown, monthlyCap, monthSpend, monthStart, setMonthlyCap } from "./budget";
import { describeAiError } from "./client";
import { costEur, DEFAULT_PRICES, priceFor, priceTable } from "./pricing";
import { logUsage } from "./usage";

describe("prices", () => {
  it("cost each kind of token, in euro", () => {
    // Sonnet 5.5: 1M input ($2) + 100k output ($1) + 1M cache read ($0.10) + 100k cache write ($0.25) = $3.35.
    const usage = { input_tokens: 1_000_000, output_tokens: 100_000, cache_read_input_tokens: 1_000_000, cache_creation_input_tokens: 100_000 };
    expect(costEur("claude-sonnet-5-5", usage, 1)).toBeCloseTo(3.35, 6);
    expect(costEur("claude-sonnet-5-5", usage, 0.92)).toBeCloseTo(3.082, 6);
    expect(costEur("claude-haiku-5-5", { input_tokens: 1_000_000, output_tokens: 1_000_000 }, 1)).toBeCloseTo(0.6, 6);
  });

  it("match dated model ids, and cost unknown models at the highest price", () => {
    expect(priceFor("claude-sonnet-5-5-20261001")).toEqual(DEFAULT_PRICES["claude-sonnet-5-5"]);
    expect(priceFor("claude-something-new")).toEqual(DEFAULT_PRICES["claude-opus-5-5"]);
  });

  it("can be overridden with MODEL_PRICES_JSON; bad JSON keeps the defaults", () => {
    const custom = priceTable('{"claude-haiku-5-5":{"input":1,"output":2,"cacheRead":0.1,"cacheWrite":1.25}}');
    expect(custom["claude-haiku-5-5"].input).toBe(1);
    expect(custom["claude-sonnet-5-5"]).toEqual(DEFAULT_PRICES["claude-sonnet-5-5"]);
    expect(priceTable("{oops")).toEqual(DEFAULT_PRICES);
    // An entry with missing or bad prices would cost calls as NaN: it is ignored.
    const partial = priceTable('{"claude-haiku-5-5":{"input":1},"claude-opus-5-5":{"input":-1,"output":2,"cacheRead":0,"cacheWrite":1},"x":1}');
    expect(partial).toEqual(DEFAULT_PRICES);
    expect(priceTable("[1,2]")).toEqual(DEFAULT_PRICES);
  });
});

describe("months (Irish time)", () => {
  it("start at local midnight on the 1st, in winter and summer", () => {
    expect(monthStart(new Date("2026-11-12T10:00:00Z")).toISOString()).toBe("2026-11-01T00:00:00.000Z"); // GMT
    expect(monthStart(new Date("2026-07-15T10:00:00Z")).toISOString()).toBe("2026-06-30T23:00:00.000Z"); // IST
    // 23:30 UTC on 31 July is already 1 August in Ireland.
    expect(monthStart(new Date("2026-07-31T23:30:00Z")).toISOString()).toBe("2026-07-31T23:00:00.000Z");
  });
});

async function setup() {
  const db = testDb();
  const [, luca, sofia] = await createInitialAccounts(db, {
    parent: { displayName: "Angelo", password: "parent-pass-1", confirmPassword: "parent-pass-1" },
    students: [
      { displayName: "Luca", schoolYear: "3rd Year", secretKind: "pin", secret: "1234" },
      { displayName: "Sofia", schoolYear: "5th Year", secretKind: "pin", secret: "5678" },
    ],
  });
  const spend = (eur: number, opts: { studentId?: number; feature?: string; at?: Date } = {}) =>
    db
      .insert(aiUsage)
      .values({ feature: opts.feature ?? "tutor", model: "claude-sonnet-5-5", inputTokens: 0, outputTokens: 0, costEur: eur, studentId: opts.studentId, createdAt: opts.at ?? new Date() })
      .run();
  return { db, luca, sofia, spend };
}

describe("usage log", () => {
  it("every call records model, tokens, cost, student and feature", async () => {
    const { db, luca } = await setup();
    logUsage(db, { feature: "guard", model: "claude-haiku-5-5", usage: { input_tokens: 2000, output_tokens: 100 }, studentId: luca.id });
    const [row] = db.select().from(aiUsage).all();
    expect(row).toMatchObject({ feature: "guard", model: "claude-haiku-5-5", inputTokens: 2000, outputTokens: 100, studentId: luca.id });
    expect(row.costEur).toBeCloseTo(((2000 * 0.1 + 100 * 0.5) / 1e6) * 0.92, 12);
  });
});

describe("the monthly cap", () => {
  it("defaults to MONTHLY_COST_CAP_EUR and can be changed within limits", async () => {
    const { db } = await setup();
    expect(monthlyCap(db)).toBe(40);
    setMonthlyCap(db, 25.5);
    expect(monthlyCap(db)).toBe(25.5);
    expect(() => setMonthlyCap(db, 0)).toThrow(RangeError);
    expect(() => setMonthlyCap(db, 5000)).toThrow(RangeError);
  });

  it("warns at 80% and stops at 100%, counting only this month", async () => {
    const { db, spend } = await setup();
    setMonthlyCap(db, 10);
    spend(100, { at: new Date("2020-01-15T12:00:00Z") }); // long ago: doesn't count
    spend(7.9);
    expect(budgetStatus(db)).toMatchObject({ level: "ok", cap: 10 });
    expect(monthSpend(db)).toBeCloseTo(7.9);
    spend(0.2);
    expect(budgetStatus(db).level).toBe("warning");
    expect(() => assertBudget(db)).not.toThrow();
    spend(1.9);
    expect(budgetStatus(db).level).toBe("stopped");
    expect(() => assertBudget(db)).toThrow(BudgetExceededError);
    expect(describeAiError(new BudgetExceededError())).toContain("used this month's AI allowance");
    // Raising the cap lets the AI work again.
    setMonthlyCap(db, 20);
    expect(budgetStatus(db).level).toBe("ok");
  });

  it("breaks this month's spend down per child and per feature", async () => {
    const { db, luca, sofia, spend } = await setup();
    spend(3, { studentId: luca.id, feature: "tutor" });
    spend(1, { studentId: luca.id, feature: "guard" });
    spend(2, { studentId: sofia.id, feature: "tutor" });
    spend(0.5, { feature: "topics" });
    spend(9, { studentId: luca.id, at: new Date("2020-01-15T12:00:00Z") });
    const { byChild, byFeature } = monthBreakdown(db);
    expect(byChild).toEqual([
      { label: "Luca", eur: 4, calls: 2 },
      { label: "Sofia", eur: 2, calls: 1 },
      { label: "Parent tasks", eur: 0.5, calls: 1 },
    ]);
    expect(byFeature).toEqual([
      { label: "tutor", eur: 5, calls: 2 },
      { label: "guard", eur: 1, calls: 1 },
      { label: "topics", eur: 0.5, calls: 1 },
    ]);
  });
});

describe("migration 0019", () => {
  it("works out the cost of calls logged before costs were stored", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tutor-mig-"));
    try {
      const partial = path.join(dir, "drizzle");
      fs.cpSync(path.resolve("drizzle"), partial, { recursive: true });
      const journalFile = path.join(partial, "meta", "_journal.json");
      const journal = JSON.parse(fs.readFileSync(journalFile, "utf8"));
      const full = structuredClone(journal);
      journal.entries = journal.entries.filter((e: { idx: number }) => e.idx < 19);
      fs.writeFileSync(journalFile, JSON.stringify(journal));

      const db = openDb(path.join(dir, "old.sqlite"));
      runMigrations(db, partial);
      const sql = db.$client;
      const ins = sql.prepare(
        "insert into ai_usage (feature, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens) values ('tutor', ?, ?, ?, ?, ?)",
      );
      ins.run("claude-sonnet-5-5", 1_000_000, 100_000, 1_000_000, 100_000);
      ins.run("claude-haiku-5-5-20261001", 1_000_000, 1_000_000, 0, 0);

      fs.writeFileSync(journalFile, JSON.stringify(full));
      runMigrations(db, partial);
      const costs = (sql.prepare("select cost_eur from ai_usage order by id").all() as { cost_eur: number }[]).map((r) => r.cost_eur);
      expect(costs[0]).toBeCloseTo(3.35 * 0.92, 6);
      expect(costs[1]).toBeCloseTo(0.6 * 0.92, 6);
      sql.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
