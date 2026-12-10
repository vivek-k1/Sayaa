import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { ZodType } from "zod";
import { CACHED_SAFETY_PREAMBLE } from "./prompts";

let singleton: Anthropic | null = null;

export function anthropicConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}

export function getAnthropic(): Anthropic | null {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) return null;
  if (!singleton) singleton = new Anthropic({ apiKey });
  return singleton;
}

export interface CacheUsage {
  cacheReadInputTokens: number;
  inputTokens: number;
}

export function readCacheUsage(usage?: {
  cache_read_input_tokens?: number | null;
  input_tokens?: number | null;
} | null): CacheUsage {
  return {
    cacheReadInputTokens: usage?.cache_read_input_tokens ?? 0,
    inputTokens: usage?.input_tokens ?? 0,
  };
}

type TextCarrier = { type: string; text?: string };

/** Adaptive thinking prepends non-text blocks. Never read content[0]. */
export function extractText(content: TextCarrier[] | undefined): string {
  const block = content?.find((item) => item.type === "text");
  return typeof block?.text === "string" ? block.text : "";
}

export function cachedSystem(addendum: string) {
  return [
    { type: "text" as const, text: CACHED_SAFETY_PREAMBLE, cache_control: { type: "ephemeral" as const } },
    { type: "text" as const, text: addendum },
  ];
}

export interface ParsedClaude<T> {
  parsed: T | null;
  stopReason: string | null;
  text: string;
  usage: CacheUsage;
  model: string;
}

interface GaMessage {
  stop_reason?: string | null;
  parsed_output?: unknown;
  content?: TextCarrier[];
  usage?: { cache_read_input_tokens?: number | null; input_tokens?: number | null };
}

/**
 * Prefer GA client.messages.parse with output_config.format when that method exists.
 * The installed SDK exposes structured output on beta.messages.parse via betaZodOutputFormat.
 * Sonnet briefings ask for between-tool thinking; if the live API rejects that field we retry
 * without it and never send thinking disabled.
 */
export async function parseStructured<T>(options: {
  model: "claude-haiku-5-5" | "claude-sonnet-5-5";
  schema: ZodType<T>;
  addendum: string;
  user: string;
  effort: "low" | "medium";
  thinking: "between_tools" | "adaptive";
}): Promise<ParsedClaude<T>> {
  const client = getAnthropic();
  if (!client) throw new Error("ANTHROPIC_API_KEY is not set");

  const format = betaZodOutputFormat(options.schema);
  const system = cachedSystem(options.addendum);
  const gaBody: Record<string, unknown> = {
    model: options.model,
    max_tokens: 2048,
    system,
    messages: [{ role: "user", content: options.user }],
    output_config: {
      effort: options.effort,
      format,
    },
  };
  if (options.thinking === "between_tools") gaBody.thinking = { type: "between_tools" };

  const messagesApi = client.messages as unknown as {
    parse?: (body: Record<string, unknown>) => Promise<GaMessage>;
  };
  if (typeof messagesApi.parse === "function") {
    try {
      const response = await messagesApi.parse(gaBody);
      return normalize(response, options.schema, options.model);
    } catch {
      /* Installed servers may not have the GA parse route yet. */
    }
  }

  const betaBody: Record<string, unknown> = {
    model: options.model,
    max_tokens: 2048,
    system,
    messages: [{ role: "user", content: options.user }],
    output_config: { effort: options.effort },
    output_format: format,
  };
  if (options.thinking === "between_tools") betaBody.thinking = { type: "between_tools" };

  try {
    const response = await client.beta.messages.parse(betaBody as unknown as Parameters<Anthropic["beta"]["messages"]["parse"]>[0]);
    return normalize(response, options.schema, options.model);
  } catch (error) {
    if (options.thinking !== "between_tools") throw error;
    delete betaBody.thinking;
    const response = await client.beta.messages.parse(betaBody as unknown as Parameters<Anthropic["beta"]["messages"]["parse"]>[0]);
    return normalize(response, options.schema, options.model);
  }
}

function normalize<T>(response: GaMessage, schema: ZodType<T>, model: string): ParsedClaude<T> {
  const text = extractText(response.content);
  const stopReason = response.stop_reason ?? null;
  if (stopReason === "refusal" || stopReason === "max_tokens" || response.parsed_output == null) {
    return { parsed: null, stopReason, text, usage: readCacheUsage(response.usage), model };
  }
  const checked = schema.safeParse(response.parsed_output);
  return {
    parsed: checked.success ? checked.data : null,
    stopReason,
    text,
    usage: readCacheUsage(response.usage),
    model,
  };
}
