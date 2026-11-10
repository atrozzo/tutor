import type { Db } from "@/db/client";
import { aiUsage } from "@/db/schema";

/** The token counts every Messages API response carries. */
export type UsageLike = {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
};

/** Record the tokens one Claude call used (cost tracking and the monthly cap build on this). */
export function logUsage(
  db: Db,
  entry: { feature: string; model: string; usage: UsageLike; subjectId?: number; studentId?: number },
): void {
  db.insert(aiUsage)
    .values({
      feature: entry.feature,
      model: entry.model,
      inputTokens: entry.usage.input_tokens,
      outputTokens: entry.usage.output_tokens,
      cacheReadTokens: entry.usage.cache_read_input_tokens ?? 0,
      cacheWriteTokens: entry.usage.cache_creation_input_tokens ?? 0,
      subjectId: entry.subjectId,
      studentId: entry.studentId,
    })
    .run();
}
