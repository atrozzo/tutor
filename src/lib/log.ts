import { desc, gte, lt, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { errorLog, type ErrorLogEntry } from "@/db/schema";

/**
 * Structured logging (S34): one JSON object per line on stdout/stderr, which
 * Docker collects (and rotates, see docker-compose.yml). Every line can carry a
 * request id. Message content never goes into logs: callers pass ids and
 * outcomes, and fields that look like content are redacted.
 */

type Level = "debug" | "info" | "warn" | "error";
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const REDACT = new Set(["content", "text", "prompt", "answer", "message_content", "messages", "system", "transcript", "note", "password", "secret", "token"]);

export type LogFields = Record<string, unknown> & { requestId?: string | null };

function threshold(): number {
  const l = (process.env.LOG_LEVEL ?? "info") as Level;
  return ORDER[l] ?? ORDER.info;
}

/** Keep log fields to ids, counts and outcomes: drop anything that could be message text. */
export function redact(fields: LogFields): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined) continue;
    out[k] = REDACT.has(k) ? "[redacted]" : v;
  }
  return out;
}

export function log(level: Level, msg: string, fields: LogFields = {}): void {
  if (ORDER[level] < threshold()) return;
  let line: string;
  try {
    line = JSON.stringify({ time: new Date().toISOString(), level, msg, ...redact(fields) });
  } catch {
    // A field that can't be serialised (a cycle, a BigInt): keep the line without the fields.
    line = JSON.stringify({ time: new Date().toISOString(), level, msg, requestId: fields.requestId ?? undefined });
  }
  if (level === "error" || level === "warn") process.stderr.write(line + "\n");
  else process.stdout.write(line + "\n");
}

export const logger = {
  debug: (msg: string, f?: LogFields) => log("debug", msg, f),
  info: (msg: string, f?: LogFields) => log("info", msg, f),
  warn: (msg: string, f?: LogFields) => log("warn", msg, f),
  error: (msg: string, f?: LogFields) => log("error", msg, f),
};

const MAX_MESSAGE = 300;
const KEEP = 1000;

/**
 * The kind of error, a short message and an HTTP status: never the request's
 * content. The app's error classes set `name` explicitly, because bundlers may
 * rename classes in production.
 */
export function describeError(err: unknown): { name: string; message: string; status: number | null } {
  try {
    if (err instanceof Error) {
      const raw = (err as unknown as { status?: unknown }).status;
      const status = typeof raw === "number" ? raw : null;
      const name = String(err.name || err.constructor?.name || "Error");
      const message = withoutEchoedText(name, String(err.message ?? ""));
      return { name, message: message.replace(/\s+/g, " ").slice(0, MAX_MESSAGE), status };
    }
    return { name: "Error", message: String(err).slice(0, MAX_MESSAGE), status: null };
  } catch {
    return { name: "Error", message: "(unreadable error)", status: null };
  }
}

/**
 * Some errors quote the text they failed on: the SDK's "Failed to parse structured
 * output" (the model's reply, which can repeat a child's message or answer) and JSON
 * SyntaxErrors (an excerpt of the input). Keep the kind of failure, never the text.
 */
function withoutEchoedText(name: string, message: string): string {
  if (message.includes("Failed to parse structured output")) return "Failed to parse structured output (details not recorded)";
  if (name === "SyntaxError") return message.replace(/"(?:[^"\\]|\\.)*"?(?:\.\.\.)?/g, '"…"');
  return message;
}

/** The monthly AI cap is expected, not an app fault: always a warning wherever it's hit. */
const EXPECTED = new Set(["BudgetExceededError"]);

/**
 * Log an error (or warning) and keep it for the parent's error page. Never throws:
 * a failure to record must not hide the original problem.
 */
export function reportError(
  db: Db | null,
  source: string,
  err: unknown,
  ctx: { requestId?: string | null; studentId?: number | null; level?: "warn" | "error" } = {},
): void {
  const e = describeError(err);
  const level = EXPECTED.has(e.name) ? "warn" : (ctx.level ?? "error");
  try {
    log(level, `${source} failed`, { source, requestId: ctx.requestId, studentId: ctx.studentId, error: e.name, errorMessage: e.message, status: e.status });
  } catch {
    // stdout gone: still try to keep it for the parent's page.
  }
  if (!db) return;
  try {
    db.insert(errorLog)
      .values({ createdAt: new Date(), level, source, requestId: ctx.requestId ?? null, name: e.name, message: e.message, status: e.status, studentId: ctx.studentId ?? null })
      .run();
    // Keep the table small: drop all but the newest KEEP rows.
    db.delete(errorLog)
      .where(lt(errorLog.id, sql`(select coalesce(min(id), 0) from (select id from ${errorLog} order by id desc limit ${KEEP}))`))
      .run();
  } catch (recordErr) {
    try {
      log("warn", "could not record an error", { source, error: describeError(recordErr).name });
    } catch {
      // Nothing more to do: never throw from here.
    }
  }
}

export function recentErrors(db: Db, limit = 100): ErrorLogEntry[] {
  return db.select().from(errorLog).orderBy(desc(errorLog.id)).limit(limit).all();
}

export function errorCountSince(db: Db, since: Date): number {
  const row = db.select({ n: sql<number>`count(*)` }).from(errorLog).where(gte(errorLog.createdAt, since)).get();
  return Number(row?.n ?? 0);
}

/** Errors and warnings recorded in the last 24 hours. */
export function errorsInLastDay(db: Db, now: Date = new Date()): number {
  return errorCountSince(db, new Date(now.getTime() - 24 * 60 * 60 * 1000));
}

/** A request id: the one the proxy set (x-request-id), or a new one. */
export function newRequestId(): string {
  return crypto.randomUUID();
}

/** Same rule as src/proxy.ts: a caller's id is kept only if it is short and plain. */
const REQUEST_ID = /^[\w.:-]{1,100}$/;

/** The caller's x-request-id if it looks like an id, else a new one. */
export function requestIdFrom(header: string | null | undefined): string {
  return header && REQUEST_ID.test(header) ? header : newRequestId();
}
