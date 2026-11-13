import type Anthropic from "@anthropic-ai/sdk";
import type OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appSettings, type ChatMessage } from "@/db/schema";
import { loadEnv, type Env } from "@/lib/env";
import { historyToMessages, REFUSAL_REPLY, ChatError, streamTutorReply, systemBlocks, type TutorContext, type TutorReply } from "@/lib/chat";
import { classifyMessage, GUARD_SYSTEM, GuardResultSchema, GuardUnavailableError, guardUserContent, type GuardResult } from "@/lib/guard";
import { getAnthropic, getOpenAI, type AiProvider } from "./client";
import type { UsageLike } from "./usage";

/**
 * The AI behind the tutor chat, the on-topic check and session notes: Claude or
 * OpenAI (ADR-10). Prompts, framing and safety handling are shared; only the API
 * calls differ. The rest of the app (quizzes, marking, topic planning, OCR) uses
 * Claude either way for now.
 */

export const PROVIDER_SETTING = "ai_provider";
export const PROVIDER_LABEL: Record<AiProvider, string> = { anthropic: "Claude (Anthropic)", openai: "ChatGPT (OpenAI)" };

/** The provider the parent chose in the app, else AI_PROVIDER. */
export function activeProvider(db: Db, env: Pick<Env, "AI_PROVIDER"> = loadEnv()): AiProvider {
  const value = db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, PROVIDER_SETTING)).get()?.value;
  return value === "anthropic" || value === "openai" ? value : env.AI_PROVIDER;
}

export function setProvider(db: Db, provider: AiProvider, now: Date = new Date()): void {
  db.insert(appSettings)
    .values({ key: PROVIDER_SETTING, value: provider, updatedAt: now })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: provider, updatedAt: now } })
    .run();
}

/** Whether a provider's API key is set (the switch only offers configured providers). */
export function providerConfigured(provider: AiProvider, env: Record<string, string | undefined> = process.env): boolean {
  return provider === "openai" ? !!env.OPENAI_API_KEY : !!(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN);
}

export type Completion = { text: string; usage: UsageLike; model: string; refused: boolean };
export type CompleteFn = (req: { system: string; user: string; maxTokens: number }) => Promise<Completion>;

export type StreamReplyOpts = {
  context: TutorContext;
  history: ChatMessage[];
  summaries?: { endedAt: Date; summary: string }[];
  onText: (delta: string) => void;
  signal?: AbortSignal;
};

export interface ChatAi {
  provider: AiProvider;
  /** On-topic check (S12); throws GuardUnavailableError on any failure (fail closed). */
  classify(input: { context: TutorContext; recent: string; message: string }): Promise<GuardResult>;
  /** The tutor's streamed reply (S08). */
  streamReply(opts: StreamReplyOpts): Promise<TutorReply>;
  /** A short plain-text completion with the fast model (session notes, S11). */
  complete: CompleteFn;
}

/** The chat AI for the provider in use now. Clients are taken per call, so the monthly cap is checked each time. */
export function chatAi(db: Db, env: Env = loadEnv()): ChatAi {
  return activeProvider(db, env) === "openai"
    ? openAiChat(getOpenAI, { tutor: env.OPENAI_TUTOR_MODEL, guard: env.OPENAI_GUARD_MODEL })
    : anthropicChat(getAnthropic, { tutor: env.TUTOR_MODEL, guard: env.GUARD_MODEL });
}

// ---------------------------------------------------------------- Claude

export function anthropicChat(client: () => Anthropic, models: { tutor: string; guard: string }): ChatAi {
  return {
    provider: "anthropic",
    classify: async (input) => {
      let c: Anthropic;
      try {
        c = client();
      } catch (err) {
        throw new GuardUnavailableError(err);
      }
      return classifyMessage(c, { model: models.guard, ...input });
    },
    streamReply: (opts) => streamTutorReply(client(), { model: models.tutor, ...opts }),
    complete: async ({ system, user, maxTokens }) => {
      const response = await client().messages.create({
        model: models.guard,
        max_tokens: maxTokens,
        output_config: { effort: "low" },
        system,
        messages: [{ role: "user", content: user }],
      });
      const text = response.content
        .filter((b): b is Anthropic.TextBlock => b.type === "text")
        .map((b) => b.text)
        .join("")
        .trim();
      return { text, usage: response.usage, model: response.model, refused: response.stop_reason === "refusal" };
    },
  };
}

// ---------------------------------------------------------------- OpenAI

/**
 * OpenAI reports cached input inside input_tokens; split it out so it's costed
 * at the cached price, like Claude's separate counts.
 */
export function openAiUsage(usage: OpenAI.Responses.ResponseUsage | null | undefined): UsageLike {
  const cached = usage?.input_tokens_details?.cached_tokens ?? 0;
  const written = usage?.input_tokens_details?.cache_write_tokens ?? 0;
  return {
    input_tokens: Math.max(0, (usage?.input_tokens ?? 0) - cached - written),
    output_tokens: usage?.output_tokens ?? 0,
    cache_read_input_tokens: cached,
    cache_creation_input_tokens: written,
  };
}

/**
 * Whether the model declined: a refusal part instead of text, or output cut off by
 * OpenAI's content filter (treated like Claude's "refusal" stop reason, so the
 * partial text is never kept).
 */
function refusedOf(response: OpenAI.Responses.Response): boolean {
  if (response.status === "incomplete" && response.incomplete_details?.reason === "content_filter") return true;
  return response.output.some((item) => item.type === "message" && item.content.some((part) => part.type === "refusal"));
}

/** The Claude-style system blocks as one instructions string (OpenAI caches the shared prefix automatically). */
function instructionsOf(blocks: { text: string }[]): string {
  return blocks.map((b) => b.text).join("\n\n");
}

export function openAiChat(client: () => OpenAI, models: { tutor: string; guard: string }): ChatAi {
  return {
    provider: "openai",
    classify: async (input) => {
      const started = performance.now();
      try {
        const response = await client().responses.parse({
          model: models.guard,
          // Reasoning tokens count towards OpenAI's limit, so allow more than Claude's 400;
          // a cut-off verdict fails closed anyway.
          max_output_tokens: 1000,
          reasoning: { effort: "low" },
          store: false,
          instructions: GUARD_SYSTEM,
          input: guardUserContent(input.context, input.recent, input.message),
          text: { format: zodTextFormat(GuardResultSchema, "guard_verdict") },
        });
        const ms = Math.round(performance.now() - started);
        const usage = openAiUsage(response.usage);
        if (refusedOf(response)) {
          return { verdict: "unsafe", reason: "The checker declined to process this message.", ms, usage, model: response.model };
        }
        const parsed = response.output_parsed;
        if (!parsed) throw new Error("Unusable checker output");
        return { ...parsed, reason: parsed.reason.slice(0, 300), ms, usage, model: response.model };
      } catch (err) {
        throw new GuardUnavailableError(err);
      }
    },
    streamReply: async (opts) => {
      const stream = client().responses.stream(
        {
          model: models.tutor,
          max_output_tokens: 8000,
          reasoning: { effort: "low" },
          store: false,
          instructions: instructionsOf(systemBlocks(opts.context, opts.summaries ?? [])),
          input: historyToMessages(opts.history).map((m) => ({ role: m.role, content: m.content as string })),
        },
        { signal: opts.signal },
      );
      stream.on("response.output_text.delta", (event) => opts.onText(event.delta));
      // Resolves for failed and incomplete responses too; an error event or abort rejects.
      const final = await stream.finalResponse();
      const usage = openAiUsage(final.usage);
      if (final.status === "failed") throw new ChatError("The tutor couldn't finish the reply. Please try again.");
      if (refusedOf(final)) return { text: REFUSAL_REPLY, usage, model: final.model, truncated: false, refused: true };
      const text = final.output_text.trim();
      if (!text) throw new ChatError("The tutor didn't reply. Please try again.");
      const truncated = final.status === "incomplete" && final.incomplete_details?.reason === "max_output_tokens";
      return { text, usage, model: final.model, truncated, refused: false };
    },
    complete: async ({ system, user, maxTokens }) => {
      const response = await client().responses.create({
        model: models.guard,
        max_output_tokens: maxTokens,
        reasoning: { effort: "low" },
        store: false,
        instructions: system,
        input: user,
      });
      const refused = refusedOf(response);
      return { text: refused ? "" : response.output_text.trim(), usage: openAiUsage(response.usage), model: response.model, refused };
    },
  };
}
