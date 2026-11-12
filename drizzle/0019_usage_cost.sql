ALTER TABLE `ai_usage` ADD `cost_eur` real DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Cost of calls logged before S27, from the default prices (USD per million tokens) at 0.92 EUR/USD.
UPDATE `ai_usage` SET `cost_eur` = 0.92 * (
  CASE
    WHEN `model` LIKE 'claude-haiku-5-5%' THEN (`input_tokens` * 0.1 + `output_tokens` * 0.5 + `cache_read_tokens` * 0.01 + `cache_write_tokens` * 0.125)
    WHEN `model` LIKE 'claude-sonnet-5-5%' THEN (`input_tokens` * 2 + `output_tokens` * 10 + `cache_read_tokens` * 0.1 + `cache_write_tokens` * 2.5)
    ELSE (`input_tokens` * 4 + `output_tokens` * 20 + `cache_read_tokens` * 0.2 + `cache_write_tokens` * 5)
  END
) / 1000000.0;
