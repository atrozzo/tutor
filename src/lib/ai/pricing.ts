import { z } from "zod";
import type { UsageLike } from "./usage";

/**
 * Model prices (S27), in US dollars per million tokens, from Anthropic's and
 * OpenAI's price lists (Nov 2026). Cache writes are 1.25x input (5-minute cache). Override with
 * MODEL_PRICES_JSON, e.g. {"claude-sonnet-5-5":{"input":2,"output":10,"cacheRead":0.1,"cacheWrite":2.5}}.
 */
export type ModelPrice = { input: number; output: number; cacheRead: number; cacheWrite: number };

export const DEFAULT_PRICES: Record<string, ModelPrice> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  // Prompts up to 100K tokens (the guard and summaries stay far below that).
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  // OpenAI's price list (Nov 2026), prompts up to 272K tokens. OpenAI doesn't list a cache-write
  // surcharge, so cache writes are costed as ordinary input.
  "gpt-6-astra": { input: 10, output: 50, cacheRead: 1, cacheWrite: 10 },
  "gpt-6.1-sol": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2 },
  "gpt-6.1-terra": { input: 1, output: 5, cacheRead: 0.05, cacheWrite: 1 },
  "gpt-6-luna": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.1 },
};

/** Unknown models are costed at the most expensive known price, so the cap errs on the safe side. */
function mostExpensive(prices: Record<string, ModelPrice>): ModelPrice {
  return Object.values(prices).reduce((a, b) => (b.output > a.output ? b : a));
}

const Price = z.number().finite().nonnegative();
const PriceEntry = z.object({ input: Price, output: Price, cacheRead: Price, cacheWrite: Price });

/** The default prices with MODEL_PRICES_JSON on top; entries that aren't four valid prices are ignored. */
export function priceTable(json: string | undefined = process.env.MODEL_PRICES_JSON): Record<string, ModelPrice> {
  if (!json) return DEFAULT_PRICES;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return DEFAULT_PRICES;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return DEFAULT_PRICES;
  const overrides: Record<string, ModelPrice> = {};
  for (const [model, entry] of Object.entries(parsed)) {
    const price = PriceEntry.safeParse(entry);
    if (price.success) overrides[model] = price.data;
  }
  return { ...DEFAULT_PRICES, ...overrides };
}

/** The price for a model id; dated ids ("claude-sonnet-5-5-20261001") match their base id. */
export function priceFor(model: string, prices: Record<string, ModelPrice> = priceTable()): ModelPrice {
  const id = Object.keys(prices)
    .sort((a, b) => b.length - a.length)
    .find((key) => model === key || model.startsWith(`${key}-`));
  return id ? prices[id] : mostExpensive(prices);
}

/** Cost of one call in euro. */
export function costEur(model: string, usage: UsageLike, usdToEur: number, prices?: Record<string, ModelPrice>): number {
  const p = priceFor(model, prices);
  const usd =
    (usage.input_tokens * p.input +
      usage.output_tokens * p.output +
      (usage.cache_read_input_tokens ?? 0) * p.cacheRead +
      (usage.cache_creation_input_tokens ?? 0) * p.cacheWrite) /
    1_000_000;
  return usd * usdToEur;
}
