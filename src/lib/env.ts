import path from "node:path";
import { z } from "zod";

/**
 * Server-side configuration, read from environment variables.
 * Every value has a safe default so the app starts without a .env file;
 * ANTHROPIC_API_KEY is only required once AI features are used.
 */
const EnvSchema = z.object({
  DATA_DIR: z.string().default("./data"),
  ANTHROPIC_API_KEY: z.string().optional(),
  TUTOR_MODEL: z.string().default("claude-sonnet-5-5"),
  GUARD_MODEL: z.string().default("claude-haiku-5-5"),
  MONTHLY_COST_CAP_EUR: z.coerce.number().positive().default(40),
  /** Dollars to euro for AI costs (prices are in USD). */
  USD_EUR_RATE: z.coerce.number().positive().default(0.92),
  PASS_MARK: z.coerce.number().int().min(1).max(100).default(70),
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  return EnvSchema.parse(source);
}

/** Absolute paths for persistent data, derived from DATA_DIR. */
export function dataPaths(env: Pick<Env, "DATA_DIR"> = loadEnv()) {
  const root = path.resolve(env.DATA_DIR);
  return {
    root,
    dbDir: path.join(root, "db"),
    dbFile: path.join(root, "db", "tutor.sqlite"),
    uploadsDir: path.join(root, "uploads"),
  };
}
