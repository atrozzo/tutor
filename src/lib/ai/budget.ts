import { and, eq, gte, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { aiUsage, appSettings, users } from "@/db/schema";
import { loadEnv } from "@/lib/env";

/**
 * The monthly AI spend cap (S27). Every Claude call checks it first: at 100% of
 * the cap AI calls stop with a friendly message until next month (or until the
 * parent raises the cap); from 80% the parent sees a warning.
 */

export const CAP_SETTING = "monthly_cost_cap_eur";
export const WARN_AT = 0.8;
export const MIN_CAP = 1;
export const MAX_CAP = 1000;

export class BudgetExceededError extends Error {
  override name = "BudgetExceededError";
  constructor() {
    super("The tutor has used this month's AI allowance, so it's resting until next month. Ask your parent if you need it sooner.");
  }
}

/** The cap in euro: the parent's setting, else MONTHLY_COST_CAP_EUR. */
export function monthlyCap(db: Db): number {
  const row = db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, CAP_SETTING)).get();
  const set = row ? Number(row.value) : NaN;
  return Number.isFinite(set) && set > 0 ? set : loadEnv().MONTHLY_COST_CAP_EUR;
}

export function setMonthlyCap(db: Db, eur: number, now: Date = new Date()): void {
  if (!Number.isFinite(eur) || eur < MIN_CAP || eur > MAX_CAP) throw new RangeError(`The cap must be between €${MIN_CAP} and €${MAX_CAP}.`);
  const value = String(Math.round(eur * 100) / 100);
  db.insert(appSettings)
    .values({ key: CAP_SETTING, value, updatedAt: now })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: now } })
    .run();
}

const dublin = new Intl.DateTimeFormat("en-IE", { timeZone: "Europe/Dublin", year: "numeric", month: "2-digit" });

/** The first moment of the calendar month (Irish time) that `now` falls in. */
export function monthStart(now: Date): Date {
  const parts = Object.fromEntries(dublin.formatToParts(now).map((p) => [p.type, p.value]));
  const y = Number(parts.year);
  const m = Number(parts.month);
  // Midnight in Dublin: try both offsets (GMT/IST) and keep the one that is the 1st locally.
  for (const offsetHours of [0, 1]) {
    const candidate = new Date(Date.UTC(y, m - 1, 1, 0 - offsetHours));
    const local = Object.fromEntries(
      new Intl.DateTimeFormat("en-IE", { timeZone: "Europe/Dublin", day: "2-digit", hour: "2-digit", hour12: false })
        .formatToParts(candidate)
        .map((p) => [p.type, p.value]),
    );
    if (local.day === "01" && Number(local.hour) % 24 === 0) return candidate;
  }
  return new Date(Date.UTC(y, m - 1, 1));
}

export function monthSpend(db: Db, now: Date = new Date()): number {
  const row = db
    .select({ total: sql<number>`coalesce(sum(${aiUsage.costEur}), 0)` })
    .from(aiUsage)
    .where(gte(aiUsage.createdAt, monthStart(now)))
    .get();
  return Number(row?.total ?? 0);
}

export type BudgetStatus = { spent: number; cap: number; fraction: number; level: "ok" | "warning" | "stopped" };

export function budgetStatus(db: Db, now: Date = new Date()): BudgetStatus {
  const spent = monthSpend(db, now);
  const cap = monthlyCap(db);
  const fraction = spent / cap;
  return { spent, cap, fraction, level: fraction >= 1 ? "stopped" : fraction >= WARN_AT ? "warning" : "ok" };
}

/** Throws BudgetExceededError when this month's spend has reached the cap. Called before every Claude call. */
export function assertBudget(db: Db, now: Date = new Date()): void {
  if (budgetStatus(db, now).level === "stopped") throw new BudgetExceededError();
}

export type SpendRow = { label: string; eur: number; calls: number };

/** This month's spend per child (topic planning and other parent tasks have no child), per feature and per model. */
export function monthBreakdown(db: Db, now: Date = new Date()): { byChild: SpendRow[]; byFeature: SpendRow[]; byModel: SpendRow[] } {
  const since = monthStart(now);
  const byChild = db
    .select({ label: sql<string>`coalesce(${users.displayName}, 'Parent tasks')`, eur: sql<number>`sum(${aiUsage.costEur})`, calls: sql<number>`count(*)` })
    .from(aiUsage)
    .leftJoin(users, eq(users.id, aiUsage.studentId))
    .where(gte(aiUsage.createdAt, since))
    .groupBy(aiUsage.studentId)
    .all();
  const byFeature = db
    .select({ label: aiUsage.feature, eur: sql<number>`sum(${aiUsage.costEur})`, calls: sql<number>`count(*)` })
    .from(aiUsage)
    .where(and(gte(aiUsage.createdAt, since)))
    .groupBy(aiUsage.feature)
    .all();
  // Per model: compare Claude and OpenAI (ADR-10).
  const byModel = db
    .select({ label: aiUsage.model, eur: sql<number>`sum(${aiUsage.costEur})`, calls: sql<number>`count(*)` })
    .from(aiUsage)
    .where(gte(aiUsage.createdAt, since))
    .groupBy(aiUsage.model)
    .all();
  const tidy = (rows: SpendRow[]) => rows.map((r) => ({ ...r, eur: Number(r.eur), calls: Number(r.calls) })).sort((a, b) => b.eur - a.eur);
  return { byChild: tidy(byChild), byFeature: tidy(byFeature), byModel: tidy(byModel) };
}
