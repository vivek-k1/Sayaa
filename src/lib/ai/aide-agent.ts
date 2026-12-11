import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { formatMinutes, formatScore100 } from "../format";
import { rankSafeHavens } from "../geo/havens";
import { cachedOsmHavens, mergeHavens } from "../geo/osm-havens";
import { getCorridor } from "../geo/seed-corridor";
import type { CorridorId } from "../geo/types";
import { cachedSystem, extractText, getAnthropic, parseStructured, readCacheUsage } from "./client";
import { AIDE_ADDENDUM, AIDE_NARRATE_ADDENDUM } from "./prompts";
import { WalkAideSchema, type WalkAideCopy } from "./schemas";

export type AideMoment = "depart" | "walking" | "check_in" | "guardian";

export interface AideRouteFacts {
  label: string;
  durationSec: number;
  distanceM: number;
  darkStretchM: number;
  confidence: string;
  mean: number;
  cvar15: number;
  source: string;
}

export interface AideRequest {
  moment: AideMoment;
  locale: "en" | "hi";
  corridorId: CorridorId;
  lat: number;
  lng: number;
  deviationM: number | null;
  guardianCount: number;
  hasCallback: boolean;
  covert: boolean;
  reason: string;
  route: AideRouteFacts | null;
}

export interface AideHaven {
  name: string;
  kind: string;
  distanceM: number;
  compass: string;
}

export interface AideFacts {
  moment: AideMoment;
  locale: "en" | "hi";
  route: AideRouteFacts | null;
  deviationM: number | null;
  guardianCount: number;
  hasCallback: boolean;
  covert: boolean;
  reason: string;
  havens: AideHaven[];
}

export interface WalkAide extends WalkAideCopy {
  mode: "claude" | "local-fallback";
  model: string;
  cacheReadInputTokens: number;
  inputTokens: number;
}

const EmptyInput = z.object({});

export function havensFor(request: AideRequest): AideHaven[] {
  const corridor = getCorridor(request.corridorId);
  const merged = mergeHavens(cachedOsmHavens(request.corridorId), corridor.havens);
  return rankSafeHavens({ lat: request.lat, lng: request.lng }, merged, 3).map((haven) => ({
    name: haven.name,
    kind: haven.kind,
    distanceM: Math.round(haven.distanceM),
    compass: haven.compass,
  }));
}

export function composeLocalAide(facts: AideFacts): WalkAideCopy {
  const haven = facts.havens[0] ?? null;
  const havenName = haven?.name ?? null;
  const hi = facts.locale === "hi";
  const havenSentence = haven
    ? hi
      ? `${haven.name} ${haven.distanceM} मीटर ${haven.compass} दिशा में है.`
      : `${haven.name} is ${haven.distanceM} m ${haven.compass}.`
    : hi
      ? "खोज के अंदर कोई खुली जगह नहीं मिली."
      : "No open place is inside the search radius.";
  const route = facts.route;
  const minutes = route ? formatMinutes(route.durationSec) : hi ? "अज्ञात समय" : "an unknown time";
  const tail = route ? formatScore100(route.cvar15) : "—";

  if (facts.moment === "guardian") {
    return {
      headline: facts.covert
        ? hi
          ? "यह शांत चेक-इन है. यात्री की स्क्रीन शांत रहती है."
          : "This is a quiet check-in. The traveler's screen stays calm."
        : hi
          ? "यात्री ने मदद माँगी है."
          : "The traveler asked for help.",
      detail: hi
        ? `112 की कॉल आपको खुद लगानी है. ${havenSentence}`
        : `You place the 112 call yourself. ${havenSentence}`,
      action: "none",
      havenName,
    };
  }

  if (facts.moment === "check_in") {
    return {
      headline: facts.reason || (hi ? "अभी चेक-इन करें." : "Check in now."),
      detail: havenSentence,
      action: "check_in",
      havenName,
    };
  }

  if (facts.moment === "walking") {
    const off = (facts.deviationM ?? 0) > 40;
    return {
      headline: off
        ? hi
          ? `आप तय रेखा से ${Math.round(facts.deviationM ?? 0)} मीटर दूर हैं.`
          : `You are ${Math.round(facts.deviationM ?? 0)} m off the planned line.`
        : hi
          ? "आप तय रेखा पर हैं."
          : "You are on the planned line.",
      detail: havenSentence,
      action: off && haven ? "open_haven" : "none",
      havenName,
    };
  }

  if (facts.guardianCount === 0) {
    return {
      headline: hi ? "शुरू करने से पहले एक अभिभावक जोड़ें." : "Add a guardian before you start.",
      detail: hi ? `यह रास्ता ${minutes} का है. ${havenSentence}` : `This route is ${minutes}. ${havenSentence}`,
      action: "add_guardian",
      havenName,
    };
  }
  if (route && route.darkStretchM > 0) {
    return {
      headline: hi
        ? `इस रेखा में लगभग ${route.darkStretchM} मीटर बिना रोशनी है.`
        : `About ${route.darkStretchM} m of this line is unlit.`,
      detail: hi
        ? `सबसे कमजोर 15% का सुरक्षा अंक ${tail} है. ज्यादा अंक ज्यादा सुरक्षित है. ${havenSentence}`
        : `The worst 15% scores ${tail} on the safety index, where higher is safer. ${havenSentence}`,
      action: "stay_on_route",
      havenName,
    };
  }
  return {
    headline: hi
      ? `${route?.label ?? "यह रास्ता"} ${minutes} का है. सबसे कमजोर 15% का अंक ${tail} है.`
      : `${route?.label ?? "This route"} is ${minutes}. The worst 15% scores ${tail}. Higher is safer.`,
    detail: havenSentence,
    action: "none",
    havenName,
  };
}

function trustedCopy(parsed: WalkAideCopy, facts: AideFacts): WalkAideCopy {
  const known = new Set(facts.havens.map((haven) => haven.name));
  const havenName = parsed.havenName && known.has(parsed.havenName) ? parsed.havenName : facts.havens[0]?.name ?? null;
  let action = parsed.action;
  if (action === "add_guardian" && (facts.guardianCount > 0 || facts.moment !== "depart")) action = "none";
  if (action === "open_haven" && !havenName) action = "none";
  if (action === "check_in" && facts.moment !== "check_in") action = "none";
  return {
    headline: parsed.headline.slice(0, 280),
    detail: parsed.detail.slice(0, 280),
    action,
    havenName,
  };
}

interface WiredTool {
  name: string;
  description?: string;
  input_schema: Record<string, unknown>;
  strict: true;
  run: (args: Record<string, unknown>) => Promise<string> | string;
  parse: (content: unknown) => Record<string, unknown>;
}

function wireTool(tool: unknown): WiredTool {
  const source = tool as Omit<WiredTool, "strict">;
  return { ...source, strict: true };
}

function buildTools(request: AideRequest, facts: AideFacts): WiredTool[] {
  const routeTool = betaZodTool({
    name: "read_route_facts",
    description: "Read the already scored route. No arguments. Do not invent scores.",
    inputSchema: EmptyInput,
    run: () => JSON.stringify({ route: request.route, moment: request.moment, reason: request.reason }),
  });
  const havenTool = betaZodTool({
    name: "list_nearest_havens",
    description: "List up to three open places already ranked by distance. No arguments.",
    inputSchema: EmptyInput,
    run: () => {
      facts.havens = havensFor(request);
      return JSON.stringify({ havens: facts.havens });
    },
  });
  const setupTool = betaZodTool({
    name: "read_setup",
    description: "Read guardian count, callback, deviation, and locale. No arguments.",
    inputSchema: EmptyInput,
    run: () =>
      JSON.stringify({
        guardianCount: request.guardianCount,
        hasCallback: request.hasCallback,
        deviationM: request.deviationM,
        locale: request.locale,
        covert: request.covert,
      }),
  });
  return [routeTool, havenTool, setupTool].map(wireTool);
}

async function narrate(facts: AideFacts): Promise<WalkAide> {
  const fallbackCopy = composeLocalAide(facts);
  const fallback: WalkAide = {
    ...fallbackCopy,
    mode: "local-fallback",
    model: "deterministic",
    cacheReadInputTokens: 0,
    inputTokens: 0,
  };
  if (!getAnthropic()) return fallback;
  try {
    const parsed = await parseStructured({
      model: "claude-sonnet-5-5",
      schema: WalkAideSchema,
      addendum: AIDE_NARRATE_ADDENDUM,
      user: JSON.stringify(facts),
      effort: "medium",
      thinking: "between_tools",
    });
    if (!parsed.parsed) return { ...fallback, cacheReadInputTokens: parsed.usage.cacheReadInputTokens, inputTokens: parsed.usage.inputTokens };
    return {
      ...trustedCopy(parsed.parsed, facts),
      mode: "claude",
      model: "claude-sonnet-5-5",
      cacheReadInputTokens: parsed.usage.cacheReadInputTokens,
      inputTokens: parsed.usage.inputTokens,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "aide failed";
    if (!message.includes("sk-ant")) console.error("aide narrate", message.slice(0, 240));
    return fallback;
  }
}

export async function runWalkAide(request: AideRequest): Promise<WalkAide> {
  const facts: AideFacts = {
    moment: request.moment,
    locale: request.locale,
    route: request.route,
    deviationM: request.deviationM,
    guardianCount: request.guardianCount,
    hasCallback: request.hasCallback,
    covert: request.covert,
    reason: request.reason,
    havens: [],
  };
  const client = getAnthropic();
  if (!client) {
    facts.havens = havensFor(request);
    return narrate(facts);
  }

  const tools = buildTools(request, facts);
  const started = Date.now();
  let cacheReadInputTokens = 0;
  let inputTokens = 0;
  try {
    const runner = client.beta.messages.toolRunner({
      model: "claude-sonnet-5-5",
      max_tokens: 2048,
      system: cachedSystem(AIDE_ADDENDUM),
      tools,
      max_iterations: 4,
      messages: [{ role: "user", content: JSON.stringify({ moment: request.moment, locale: request.locale, instruction: "Call all three tools once." }) }],
      output_config: { effort: "medium" },
    } as unknown as Parameters<typeof client.beta.messages.toolRunner>[0]);
    const finalMessage = await runner.runUntilDone();
    const usage = readCacheUsage(finalMessage.usage);
    cacheReadInputTokens += usage.cacheReadInputTokens;
    inputTokens += usage.inputTokens;
    extractText(finalMessage.content);
  } catch (error) {
    const message = error instanceof Error ? error.message : "aide tools failed";
    if (!message.includes("sk-ant")) console.error("aide tools", message.slice(0, 240), `${Date.now() - started}ms`);
  }

  if (facts.havens.length === 0) facts.havens = havensFor(request);
  const aide = await narrate(facts);
  return {
    ...aide,
    cacheReadInputTokens: aide.cacheReadInputTokens + cacheReadInputTokens,
    inputTokens: aide.inputTokens + inputTokens,
  };
}
