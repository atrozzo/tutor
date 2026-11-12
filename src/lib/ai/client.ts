import Anthropic from "@anthropic-ai/sdk";
import { db } from "@/db";
import { assertBudget, BudgetExceededError } from "./budget";

/** Raised when an AI feature is used before an API key is configured. */
export class AiNotConfiguredError extends Error {
  override name = "AiNotConfiguredError";
  constructor() {
    super("AI isn't set up yet: add ANTHROPIC_API_KEY to the .env file and restart the app.");
  }
}

let client: Anthropic | null = null;

/**
 * The one Claude API client for the app (server-side only), taken just before
 * each call. Credentials come from ANTHROPIC_API_KEY; ANTHROPIC_BASE_URL is
 * honoured too (tests point it at a local stand-in for the API).
 * Throws BudgetExceededError once this month's spend has reached the cap (S27).
 */
export function getAnthropic(): Anthropic {
  if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) throw new AiNotConfiguredError();
  assertBudget(db());
  client ??= new Anthropic({ maxRetries: 2, timeout: 10 * 60 * 1000 });
  return client;
}

/** Friendly message for errors from a Claude call. */
export function describeAiError(err: unknown): string {
  if (err instanceof AiNotConfiguredError || err instanceof BudgetExceededError) return err.message;
  if (err instanceof Anthropic.AuthenticationError) return "The Anthropic API key was rejected. Check ANTHROPIC_API_KEY.";
  if (err instanceof Anthropic.RateLimitError) return "The AI service is busy right now. Try again in a minute.";
  if (err instanceof Anthropic.APIConnectionError) return "Couldn't reach the AI service. Check the internet connection.";
  if (err instanceof Anthropic.APIError && (err.status ?? 0) >= 500) return "The AI service had a problem. Try again shortly.";
  if (err instanceof Anthropic.APIError) return "The AI request was rejected. Please report this problem.";
  if (err instanceof Error && err.message) return err.message;
  return "Something went wrong with the AI request.";
}
