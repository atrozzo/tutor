import path from "node:path";
import { z } from "zod";

/**
 * Server-side configuration, read from environment variables.
 * Every value has a safe default so the app starts without a .env file;
 * ANTHROPIC_API_KEY (or OPENAI_API_KEY) is only required once AI features are used.
 */
const EnvSchema = z.object({
  DATA_DIR: z.string().default("./data"),
  ANTHROPIC_API_KEY: z.string().optional(),
  TUTOR_MODEL: z.string().default("claude-sonnet-5-5"),
  GUARD_MODEL: z.string().default("claude-haiku-5-5"),
  /**
   * Which AI runs the tutor chat, the on-topic check and session notes: Claude
   * (anthropic) or OpenAI. The parent can switch it in the app (AI usage page);
   * quizzes, marking, topic planning and OCR use Claude either way for now.
   */
  AI_PROVIDER: z.enum(["anthropic", "openai"]).default("anthropic"),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_TUTOR_MODEL: z.string().default("gpt-6.1-sol"),
  OPENAI_GUARD_MODEL: z.string().default("gpt-6-luna"),
  MONTHLY_COST_CAP_EUR: z.coerce.number().positive().default(40),
  /** Dollars to euro for AI costs (prices are in USD). */
  USD_EUR_RATE: z.coerce.number().positive().default(0.92),
  PASS_MARK: z.coerce.number().int().min(1).max(100).default(70),
  /** Nightly backups (S28): where they go (default DATA_DIR/backups), how many to keep, the hour (Irish time). */
  BACKUP_DIR: z.string().optional(),
  BACKUP_KEEP: z.coerce.number().int().min(1).max(365).default(14),
  BACKUP_HOUR: z.coerce.number().int().min(0).max(23).default(3),
  BACKUP_ENABLED: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  return EnvSchema.parse(source);
}

/** Absolute paths for persistent data, derived from DATA_DIR. */
export function dataPaths(env: Pick<Env, "DATA_DIR" | "BACKUP_DIR"> = loadEnv()) {
  const root = path.resolve(env.DATA_DIR);
  return {
    root,
    dbDir: path.join(root, "db"),
    dbFile: path.join(root, "db", "tutor.sqlite"),
    uploadsDir: path.join(root, "uploads"),
    backupDir: env.BACKUP_DIR ? path.resolve(env.BACKUP_DIR) : path.join(root, "backups"),
  };
}
