import { formatMinutes, formatScore100 } from "../format";
import type { CorridorPreset, ScoredRoute } from "../geo/types";
import { lightingCrowdWeight } from "../geo/safety-engine";
import type { Locale } from "../i18n";
import { parseStructured } from "./client";
import { ROUTE_BRIEF_ADDENDUM } from "./prompts";
import { RouteBriefSchema, type RouteBrief } from "./schemas";

export interface RouteBriefing extends RouteBrief {
  mode: "claude" | "local-fallback";
  model: string;
  cacheReadInputTokens: number;
  inputTokens: number;
}

function localBrief(
  corridor: CorridorPreset,
  safest: ScoredRoute,
  fastest: ScoredRoute,
  riskPreference: number,
  locale: Locale,
): RouteBrief {
  const same = safest === fastest;
  const weighted = lightingCrowdWeight(riskPreference) !== 1 && safest.source !== "offline-corridor";
  const safestTail = formatScore100(safest.score.cvar15);
  const safestMean = formatScore100(safest.score.lengthWeightedMean);
  const cue = safest.cues[0] ?? "Lit arterial";
  if (locale === "hi") {
    const preference = weighted ? " इस अंक में रोशनी और भीड़ का वजन ज्यादा है." : "";
    const tradeoff = same
      ? `एक सड़क रास्ता, ${formatMinutes(safest.durationSec)}. सुरक्षा अंक औसत ${safestMean}, सबसे कमजोर 15% ${safestTail}. ज्यादा अंक ज्यादा सुरक्षित है.${preference}`
      : `सबसे सुरक्षित रास्ता ${(Math.abs(safest.durationSec - fastest.durationSec) / 60).toFixed(1).replace(/\.0$/, "")} मिनट जोड़ता है (${formatMinutes(safest.durationSec)} बनाम ${formatMinutes(fastest.durationSec)}). सुरक्षा अंक औसत ${safestMean}, सबसे कमजोर 15% ${safestTail}. ज्यादा अंक ज्यादा सुरक्षित है.${preference}`;
    return {
      safestRationale: `${corridor.originName} से ${cue}. सबसे कमजोर 15% का सुरक्षा अंक ${safestTail} है. ज्यादा अंक ज्यादा सुरक्षित है.`,
      fastestRationale: fastest.darkStretchM > 0 ? `लगभग ${fastest.darkStretchM} मीटर बिना रोशनी.` : (fastest.cues[0] ?? "छोटी चाल."),
      tradeoff,
      factorHighlights: [
        { factor: "रोशनी", note: safest.cues.find((item) => /light/i.test(item)) ?? "अंधेरे के बाद रोशन सड़क रखें." },
        { factor: "सबसे कमजोर 15%", note: `तेज़ रास्ते का सबसे कमजोर 15% ${formatScore100(fastest.score.cvar15)} है, औसत ${formatScore100(fastest.score.lengthWeightedMean)} है.` },
        { factor: "खुली जगहें", note: "खुली दुकानों और मेट्रो गेट के पास रहें." },
      ],
    };
  }
  const extraMinutes = (safest.durationSec - fastest.durationSec) / 60;
  const extraLabel = Number.isInteger(extraMinutes) ? String(extraMinutes) : extraMinutes.toFixed(1);
  const preference = weighted ? " Lighting and crowd were weighted higher in this score." : "";
  const tradeoff = same
    ? `One street route, ${formatMinutes(safest.durationSec)}. Safety index mean ${safestMean}, worst 15% ${safestTail}. Higher is safer.${preference}`
    : `Safest adds ${extraLabel} min (${formatMinutes(safest.durationSec)} versus ${formatMinutes(fastest.durationSec)}). Safety index mean ${safestMean}, worst 15% ${safestTail}. Higher is safer.${preference}`;
  return {
    safestRationale: `${cue} from ${corridor.originName}. The worst 15% of this route scores ${safestTail} on the safety index, where higher is safer.`,
    fastestRationale: fastest.darkStretchM > 0 ? `About ${fastest.darkStretchM} m unlit.` : (fastest.cues[0] ?? "Shorter walk."),
    tradeoff,
    factorHighlights: [
      { factor: "Lighting", note: safest.cues.find((item) => /light/i.test(item)) ?? "Prefer the lit arterial after dark." },
      { factor: "Worst 15% tail", note: `Safety index on the fast line: worst 15% ${formatScore100(fastest.score.cvar15)}, mean ${formatScore100(fastest.score.lengthWeightedMean)}. Higher is safer.` },
      { factor: "Open venues", note: safest.cues.find((item) => /venue|metro|footfall/i.test(item)) ?? "Stay near open shutters and the metro gate." },
    ],
  };
}

export async function briefRoutes(
  corridor: CorridorPreset,
  routes: ScoredRoute[],
  riskPreference: number,
  locale: Locale = "en",
): Promise<RouteBriefing> {
  const safest = routes.find((route) => route.id === "safest") ?? routes[0];
  const fastest = routes.find((route) => route.id === "fastest") ?? routes[1] ?? routes[0];
  if (!safest || !fastest) {
    throw new Error("Two routes are required for a briefing");
  }
  const fallback = localBrief(corridor, safest, fastest, riskPreference, locale);
  const base = {
    ...fallback,
    mode: "local-fallback" as const,
    model: "deterministic",
    cacheReadInputTokens: 0,
    inputTokens: 0,
  };
  if (!process.env.ANTHROPIC_API_KEY?.trim()) return base;

  const payload = JSON.stringify({
    corridor: corridor.label,
    hour24: corridor.hour24,
    riskPreference,
    locale,
    sameRoute: safest === fastest || Math.abs(safest.durationSec - fastest.durationSec) < 30,
    safest: {
      durationMin: Math.round(safest.durationSec / 60),
      distanceM: Math.round(safest.distanceM),
      confidence: safest.score.confidenceTier,
      mean100: Math.round(safest.score.lengthWeightedMean * 100),
      cvar100: Math.round(safest.score.cvar15 * 100),
      cues: safest.cues,
      source: safest.source,
      darkStretchM: safest.darkStretchM,
    },
    fastest: {
      durationMin: Math.round(fastest.durationSec / 60),
      distanceM: Math.round(fastest.distanceM),
      confidence: fastest.score.confidenceTier,
      mean100: Math.round(fastest.score.lengthWeightedMean * 100),
      cvar100: Math.round(fastest.score.cvar15 * 100),
      darkStretchM: fastest.darkStretchM,
      cues: fastest.cues,
      source: fastest.source,
    },
  });

  try {
    const parsed = await parseStructured({
      model: "claude-sonnet-5-5",
      schema: RouteBriefSchema,
      addendum: ROUTE_BRIEF_ADDENDUM,
      user: payload,
      effort: "medium",
      thinking: "between_tools",
    });
    if (!parsed.parsed) return base;
    return {
      ...parsed.parsed,
      mode: "claude",
      model: "claude-sonnet-5-5",
      cacheReadInputTokens: parsed.usage.cacheReadInputTokens,
      inputTokens: parsed.usage.inputTokens,
    };
  } catch {
    return base;
  }
}
