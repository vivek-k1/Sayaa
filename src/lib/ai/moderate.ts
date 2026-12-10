import { parseStructured } from "./client";
import { MODERATION_ADDENDUM } from "./prompts";
import { ReportModerationSchema, type ReportModeration } from "./schemas";

export interface ModerationResult extends ReportModeration {
  mode: "claude" | "local-fallback";
  model: string;
  cacheReadInputTokens: number;
  inputTokens: number;
}

const PHONE = /(?:\+?\d[\d\s().-]{8,}\d)/g;
const EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PLATE = /\b[A-Z]{2}\s?\d{1,2}\s?[A-Z]{1,3}\s?\d{3,4}\b/gi;
const NAMED = /\b(?:my name is|i am|this is)\s+[A-Z][a-z]+\b/gi;

export function stripPii(text: string): string {
  return text
    .replace(EMAIL, "[redacted-email]")
    .replace(PHONE, "[redacted-phone]")
    .replace(PLATE, "[redacted-plate]")
    .replace(NAMED, (match) => match.replace(/\s+[A-Z][a-z]+$/, " [redacted-name]"));
}

function classifyLocal(text: string): Pick<ReportModeration, "dimension" | "decayClass" | "polarity"> {
  const lower = text.toLowerCase();
  if (/(safe|busy|open|staff|lights? on|pharmacy|reassur)/.test(lower)) {
    return { dimension: "crowd", decayClass: "positive_checkin", polarity: 1 };
  }
  if (/(light|lamp|dark|unlit)/.test(lower)) {
    return { dimension: "lighting", decayClass: "infrastructure", polarity: -1 };
  }
  if (/(path|footpath|sidewalk|walkpath)/.test(lower)) {
    return { dimension: "walkpath", decayClass: "infrastructure", polarity: -1 };
  }
  if (/(metro|bus|auto stand)/.test(lower)) {
    return { dimension: "publicTransport", decayClass: "infrastructure", polarity: -1 };
  }
  return { dimension: "feeling", decayClass: "transient_threat", polarity: -1 };
}

export function moderateLocally(text: string): ModerationResult {
  const cleaned = text.replace(/\s+/g, " ").trim();
  const spam = cleaned.length < 4 || /(https?:\/\/|buy now|crypto|viagra|whatsapp group)/i.test(cleaned);
  const classified = classifyLocal(cleaned);
  return {
    accepted: !spam,
    rejectionReason: spam ? "Report looks empty or like unsolicited promotion." : null,
    redactedText: stripPii(cleaned),
    ...classified,
    mode: "local-fallback",
    model: "deterministic",
    cacheReadInputTokens: 0,
    inputTokens: 0,
  };
}

export async function moderateReport(text: string): Promise<ModerationResult> {
  const fallback = moderateLocally(text);
  if (!process.env.ANTHROPIC_API_KEY?.trim()) return fallback;
  try {
    const parsed = await parseStructured({
      model: "claude-haiku-5-5",
      schema: ReportModerationSchema,
      addendum: MODERATION_ADDENDUM,
      user: JSON.stringify({ text }),
      effort: "low",
      thinking: "adaptive",
    });
    if (!parsed.parsed) return fallback;
    const polarity = parsed.parsed.polarity < 0 ? -1 : 1;
    return {
      ...parsed.parsed,
      polarity,
      redactedText: stripPii(parsed.parsed.redactedText),
      mode: "claude",
      model: "claude-haiku-5-5",
      cacheReadInputTokens: parsed.usage.cacheReadInputTokens,
      inputTokens: parsed.usage.inputTokens,
    };
  } catch {
    return fallback;
  }
}
