export type VoiceIntentName = "benign" | "possible_unease" | "explicit_sos" | "covert_duress";
export type VoiceAction = "none" | "offer_check_in" | "overt_escalate" | "covert_escalate";

export interface LocalVoiceMatch {
  intent: VoiceIntentName;
  confidence: number;
  matchedCue: string | null;
  recommendedAction: VoiceAction;
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

/** On-device phrase and distress match. The rolling transcript does not need to leave the phone. */
export function matchTranscript(transcript: string, covertPhrase: string): LocalVoiceMatch {
  const text = normalize(transcript);
  const phrase = normalize(covertPhrase);
  const raw = transcript.toLowerCase();

  if (phrase && text.includes(phrase)) {
    return { intent: "covert_duress", confidence: 0.93, matchedCue: covertPhrase, recommendedAction: "covert_escalate" };
  }
  if (
    /\b(help me|save me|call the police|i am being followed|i'm being followed|sos)\b/.test(text) ||
    /(मदद|बचाओ|पुलिस)/.test(raw)
  ) {
    return { intent: "explicit_sos", confidence: 0.9, matchedCue: "explicit help", recommendedAction: "overt_escalate" };
  }
  if (/\b(scared|uncomfortable|someone behind|please hurry|not safe)\b/.test(text) || /(डर लग रहा|अकेली)/.test(raw)) {
    return { intent: "possible_unease", confidence: 0.74, matchedCue: "unease", recommendedAction: "offer_check_in" };
  }
  return { intent: "benign", confidence: 0.62, matchedCue: null, recommendedAction: "none" };
}
