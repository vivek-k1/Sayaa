import { matchTranscript } from "../voice/match";
import { parseStructured } from "./client";
import { VOICE_ADDENDUM } from "./prompts";
import { VoiceIntentSchema, type VoiceIntent } from "./schemas";

export interface VoiceClassification extends VoiceIntent {
  mode: "claude" | "local-fallback";
  model: string;
  cacheReadInputTokens: number;
  inputTokens: number;
}

export function classifyLocally(transcript: string, covertPhrase: string): VoiceClassification {
  const match = matchTranscript(transcript, covertPhrase);
  return {
    intent: match.intent,
    confidence: match.confidence,
    matchedCue: match.matchedCue,
    recommendedAction: match.recommendedAction,
    mode: "local-fallback",
    model: "deterministic",
    cacheReadInputTokens: 0,
    inputTokens: 0,
  };
}

export async function classifyTranscript(transcript: string, covertPhrase: string): Promise<VoiceClassification> {
  const fallback = classifyLocally(transcript, covertPhrase);
  if (!process.env.ANTHROPIC_API_KEY?.trim()) return fallback;
  try {
    const parsed = await parseStructured({
      model: "claude-haiku-5-5",
      schema: VoiceIntentSchema,
      addendum: VOICE_ADDENDUM,
      user: JSON.stringify({ transcript, covertPhrase }),
      effort: "low",
      thinking: "adaptive",
    });
    if (!parsed.parsed) return fallback;
    return {
      ...parsed.parsed,
      mode: "claude",
      model: "claude-haiku-5-5",
      cacheReadInputTokens: parsed.usage.cacheReadInputTokens,
      inputTokens: parsed.usage.inputTokens,
    };
  } catch {
    return fallback;
  }
}
