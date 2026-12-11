import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { getCorridor } from "../geo/seed-corridor";
import { rankSafeHavens } from "../geo/havens";
import { cachedOsmHavens, mergeHavens } from "../geo/osm-havens";
import { getStore, type CadPacket, type DispatchReceipt, type EscalationSnapshot, type HavenSnapshot } from "../geo/store";
import type { CorridorId } from "../geo/types";
import { cachedSystem, extractText, getAnthropic, readCacheUsage } from "./client";
import { ESCALATION_ADDENDUM } from "./prompts";
import { AssessHavensInput, CadPacketInput, ComposeDispatchInput, TelemetryAlertInput } from "./schemas";

export interface EscalationRequest {
  token: string;
  corridorId: CorridorId;
  lat: number;
  lng: number;
  accuracyM: number;
  batteryPct: number | null;
  signal: string | null;
  covertDuress: boolean;
  reason: string;
  guardianNumbers: string[];
  trackUrl: string;
}

const MSG91_NOTE = "India production SMS failover is MSG91. This receipt is not a police dispatch.";

function situationText(request: EscalationRequest): string {
  const quiet = request.covertDuress ? "Quiet duress signal" : "Safety escalation";
  return `${quiet} on ${getCorridor(request.corridorId).label}. Reason: ${request.reason}. Last fix ${request.lat.toFixed(5)}, ${request.lng.toFixed(5)} (±${Math.round(request.accuracyM)} m).`;
}

export function assessNearestSafeHavens(input: { lat: number; lng: number; corridorId: CorridorId }): HavenSnapshot[] {
  const corridor = getCorridor(input.corridorId);
  const havens = mergeHavens(cachedOsmHavens(input.corridorId), corridor.havens);
  return rankSafeHavens({ lat: input.lat, lng: input.lng }, havens, 3).map((haven) => ({
    id: haven.id,
    name: haven.name,
    kind: haven.kind,
    distanceM: Math.round(haven.distanceM),
    bearingDeg: Math.round(haven.bearingDeg),
    compass: haven.compass,
    open24x7: haven.open24x7,
    note: haven.note,
    position: haven.position,
  }));
}

function normalizeE164(value: string): string | null {
  const trimmed = value.trim().replace(/[^\d+]/g, "");
  if (!trimmed) return null;
  return trimmed.startsWith("+") ? trimmed : `+${trimmed}`;
}

async function postTwilio(to: string, from: string, body: string): Promise<{ id: string; status: string } | null> {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  if (!sid || !token || !from) return null;
  const auth = Buffer.from(`${sid}:${token}`).toString("base64");
  const form = new URLSearchParams({ To: to, From: from, Body: body });
  const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: "POST",
    headers: { authorization: `Basic ${auth}`, "content-type": "application/x-www-form-urlencoded" },
    body: form,
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`Twilio HTTP ${response.status}`);
  const payload = (await response.json()) as { sid?: string; status?: string };
  return { id: payload.sid ?? "twilio", status: payload.status ?? "queued" };
}

export async function composeGuardianDispatch(input: {
  situation: string;
  trackUrl: string;
  covertDuress: boolean;
  guardianNumbers: string[];
}): Promise<DispatchReceipt[]> {
  const numbers = input.guardianNumbers.map(normalizeE164).filter((value): value is string => Boolean(value));
  const body = input.covertDuress
    ? `Sayaa quiet check-in. ${input.situation} Revocable live link: ${input.trackUrl}`
    : `Sayaa safety alert. ${input.situation} Revocable live link: ${input.trackUrl} Sayaa does not call 112 for you.`;
  if (numbers.length === 0) {
    return [
      {
        channel: "sms",
        mode: "mock",
        to: "none",
        status: "skipped",
        id: `mock_${Date.now()}`,
        note: `No guardian numbers on file. ${MSG91_NOTE}`,
      },
    ];
  }

  const receipts: DispatchReceipt[] = [];
  const smsFrom = process.env.TWILIO_FROM_NUMBER ?? "";
  const waFrom = process.env.TWILIO_WHATSAPP_FROM ?? "";
  for (const to of numbers) {
    receipts.push(await oneChannel("sms", to, smsFrom, body));
    receipts.push(await oneChannel("whatsapp", `whatsapp:${to.replace(/^whatsapp:/, "")}`, waFrom.startsWith("whatsapp:") ? waFrom : waFrom ? `whatsapp:${waFrom}` : "", body));
  }
  return receipts;
}

async function oneChannel(
  channel: "sms" | "whatsapp",
  to: string,
  from: string,
  body: string,
): Promise<DispatchReceipt> {
  const note = channel === "whatsapp" ? `WhatsApp address prefix applied. ${MSG91_NOTE}` : MSG91_NOTE;
  if (!process.env.TWILIO_ACCOUNT_SID || !process.env.TWILIO_AUTH_TOKEN || !from) {
    return {
      channel,
      mode: "mock",
      to,
      status: "queued",
      id: `mock_${channel}_${Math.random().toString(36).slice(2, 10)}`,
      note,
    };
  }
  try {
    const sent = await postTwilio(to, from, body);
    if (!sent) {
      return { channel, mode: "mock", to, status: "queued", id: `mock_${channel}`, note };
    }
    return { channel, mode: "twilio", to, status: sent.status, id: sent.id, note };
  } catch (error) {
    return {
      channel,
      mode: "mock",
      to,
      status: "failed",
      id: `mock_${channel}_err`,
      note: `${note} Carrier error: ${error instanceof Error ? error.message : "unknown"}.`,
    };
  }
}

export function publishLiveTelemetryAlert(input: {
  token: string;
  reason: string;
  covertDuress: boolean;
  lat: number;
  lng: number;
  batteryPct: number | null;
}): { published: true; token: string } {
  getStore().pushLiveAlert(input.token, input.reason, input.covertDuress);
  return { published: true, token: input.token };
}

export function generateErssPacket(input: {
  lat: number;
  lng: number;
  accuracyM: number;
  corridorLabel: string;
  situation: string;
  batteryPct: number | null;
  covertDuress: boolean;
  havens: HavenSnapshot[];
}): { packet: CadPacket; script: string } {
  const packet: CadPacket = {
    standard: "ERSS-2.0",
    packetType: "CAD_INCIDENT",
    transport: "PSAP_PUSH_API",
    disclaimer:
      "Readout packet for a human Dial 112 call. Sayaa does not submit this packet to a police CAD and does not dispatch officers.",
    incident: {
      type: "DISTRESS_WALK",
      priority: "HIGH",
      source: "CITIZEN_APP_SAYAA",
      createdAt: new Date().toISOString(),
      covertDuress: input.covertDuress,
    },
    location: {
      lat: input.lat,
      lng: input.lng,
      accuracyM: input.accuracyM,
      corridor: input.corridorLabel,
    },
    narrative: input.situation,
    nearestHavens: input.havens.slice(0, 3).map((haven) => ({
      name: haven.name,
      kind: haven.kind,
      distanceM: haven.distanceM,
      compass: haven.compass,
    })),
  };
  const havenLine = input.havens[0]
    ? `Nearest open place: ${input.havens[0].name}, ${input.havens[0].distanceM} m ${input.havens[0].compass}.`
    : "No 24×7 haven was inside 600 m.";
  const battery = input.batteryPct == null ? "Battery unknown." : `Phone battery ${Math.round(input.batteryPct)}%.`;
  const script = [
    "Dial 112 and say: I need help for a person on a night walk.",
    `Location ${input.lat.toFixed(5)}, ${input.lng.toFixed(5)}, accuracy about ${Math.round(input.accuracyM)} meters.`,
    input.corridorLabel + ".",
    input.situation,
    havenLine,
    battery,
    input.covertDuress ? "The traveler's phone is showing a calm paused screen on purpose." : "The traveler can see that help was requested.",
    "This app has not dispatched a unit.",
  ].join(" ");
  return { packet, script };
}

interface ToolRun {
  name: string;
  ok: boolean;
  latencyMs: number;
  detail: string;
}

async function timed(name: string, run: () => Promise<string>): Promise<ToolRun> {
  const started = Date.now();
  try {
    const detail = await run();
    return { name, ok: true, latencyMs: Date.now() - started, detail };
  } catch (error) {
    return {
      name,
      ok: false,
      latencyMs: Date.now() - started,
      detail: error instanceof Error ? error.message : "tool failed",
    };
  }
}

interface CollectedTools {
  havens: HavenSnapshot[] | null;
  dispatches: DispatchReceipt[] | null;
  cad: { packet: CadPacket; script: string } | null;
  telemetry: boolean;
}

function buildTools(request: EscalationRequest, collected: CollectedTools, toolLog: ToolRun[]) {
  const havensTool = betaZodTool({
    name: "assess_nearest_safe_havens",
    description: "Return up to three open 24×7 Safe Havens within 600 meters, with walking distance and compass bearing. Do not invent places.",
    inputSchema: AssessHavensInput,
    run: async (input) => {
      const started = Date.now();
      collected.havens = assessNearestSafeHavens(input);
      toolLog.push({ name: "assess_nearest_safe_havens", ok: true, latencyMs: Date.now() - started, detail: "claude-tool" });
      return JSON.stringify(collected.havens);
    },
  });
  const dispatchTool = betaZodTool({
    name: "compose_guardian_dispatch",
    description:
      "Send the situation and revocable track link by Twilio SMS and WhatsApp (whatsapp: prefix). Note MSG91 as the India production SMS failover. Return mock receipts when Twilio env vars are unset.",
    inputSchema: ComposeDispatchInput,
    run: async (input) => {
      const started = Date.now();
      collected.dispatches = await composeGuardianDispatch(input);
      toolLog.push({ name: "compose_guardian_dispatch", ok: true, latencyMs: Date.now() - started, detail: "claude-tool" });
      return JSON.stringify(collected.dispatches);
    },
  });
  const telemetryTool = betaZodTool({
    name: "publish_live_telemetry_alert",
    description: "Push a high-priority escalation marker onto the ephemeral trip channel for the guardian view.",
    inputSchema: TelemetryAlertInput,
    run: async (input) => {
      const started = Date.now();
      collected.telemetry = true;
      const published = publishLiveTelemetryAlert(input);
      toolLog.push({ name: "publish_live_telemetry_alert", ok: true, latencyMs: Date.now() - started, detail: "claude-tool" });
      return JSON.stringify(published);
    },
  });
  const cadTool = betaZodTool({
    name: "generate_erss_112_cad_packet",
    description:
      "Format a Push-API-shaped ERSS 2.0 CAD readout plus a plain-text Dial 112 script. This does not submit the packet or call 112.",
    inputSchema: CadPacketInput,
    run: async (input) => {
      const havens =
        collected.havens ??
        assessNearestSafeHavens({ lat: input.lat, lng: input.lng, corridorId: request.corridorId });
      const started = Date.now();
      collected.cad = generateErssPacket({ ...input, havens });
      toolLog.push({ name: "generate_erss_112_cad_packet", ok: true, latencyMs: Date.now() - started, detail: "claude-tool" });
      return JSON.stringify(collected.cad);
    },
  });
  return [havensTool, dispatchTool, telemetryTool, cadTool].map(wireTool);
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

async function runWithClaude(
  request: EscalationRequest,
  situation: string,
  tools: WiredTool[],
  toolLog: ToolRun[],
  collected: CollectedTools,
): Promise<{
  cacheReadInputTokens: number;
  inputTokens: number;
  note: string;
}> {
  const client = getAnthropic();
  if (!client) throw new Error("missing key");
  const maxTurns = 4;
  const started = Date.now();
  const params = {
    model: "claude-sonnet-5-5" as const,
    max_tokens: 4096,
    system: cachedSystem(ESCALATION_ADDENDUM),
    tools,
    max_iterations: maxTurns,
    messages: [
      {
        role: "user" as const,
        content: JSON.stringify({
          ...request,
          situation,
          instruction: "Call each of the four tools once. Use the supplied coordinates.",
        }),
      },
    ],
    output_config: { effort: "medium" as const },
  };

  try {
    const runner = client.beta.messages.toolRunner({ ...params, maxTurns } as unknown as Parameters<
      typeof client.beta.messages.toolRunner
    >[0]);
    const finalMessage = await runner.runUntilDone();
    toolLog.push({
      name: "toolRunner",
      ok: true,
      latencyMs: Date.now() - started,
      detail: extractText(finalMessage.content).slice(0, 500),
    });
    const usage = readCacheUsage(finalMessage.usage);
    return { ...usage, note: extractText(finalMessage.content).slice(0, 500) };
  } catch {
    if (collected.havens || collected.dispatches || collected.cad || collected.telemetry) {
      toolLog.push({ name: "toolRunner", ok: false, latencyMs: Date.now() - started, detail: "runner failed after tools" });
      return { cacheReadInputTokens: 0, inputTokens: 0, note: "" };
    }
    return manualLoop(request, situation, tools, toolLog);
  }
}

async function manualLoop(
  request: EscalationRequest,
  situation: string,
  tools: WiredTool[],
  toolLog: ToolRun[],
): Promise<{ cacheReadInputTokens: number; inputTokens: number; note: string }> {
  const client = getAnthropic();
  if (!client) throw new Error("missing key");
  const maxTurns = 4;
  let cacheReadInputTokens = 0;
  let inputTokens = 0;
  let note = "";
  const messages: Array<{ role: "user" | "assistant"; content: unknown }> = [
    {
      role: "user",
      content: JSON.stringify({ ...request, situation, instruction: "Call the four tools. Do not claim a 112 dispatch." }),
    },
  ];
  const definitions = tools.map((tool) => ({
    name: tool.name,
    description: tool.description ?? "",
    input_schema: tool.input_schema,
    strict: true,
  }));

  for (let turn = 0; turn < maxTurns; turn += 1) {
    const message = await client.beta.messages.create({
      model: "claude-sonnet-5-5",
      max_tokens: 4096,
      system: cachedSystem(ESCALATION_ADDENDUM),
      tools: definitions as unknown as Parameters<typeof client.beta.messages.create>[0]["tools"],
      messages: messages as unknown as Parameters<typeof client.beta.messages.create>[0]["messages"],
      output_config: { effort: "medium" },
    });
    const usage = readCacheUsage(message.usage);
    cacheReadInputTokens += usage.cacheReadInputTokens;
    inputTokens += usage.inputTokens;
    note = extractText(message.content);
    messages.push({ role: "assistant", content: message.content });
    const uses = message.content.filter((block) => block.type === "tool_use");
    if (uses.length === 0) break;
    const results = [];
    for (const use of uses) {
      const tool = tools.find((item) => item.name === use.name);
      const started = Date.now();
      try {
        const output = tool ? await tool.run(tool.parse(use.input)) : "unknown tool";
        toolLog.push({ name: use.name, ok: true, latencyMs: Date.now() - started, detail: "manual-loop" });
        results.push({ type: "tool_result" as const, tool_use_id: use.id, content: typeof output === "string" ? output : JSON.stringify(output) });
      } catch (error) {
        toolLog.push({
          name: use.name,
          ok: false,
          latencyMs: Date.now() - started,
          detail: error instanceof Error ? error.message : "failed",
        });
        results.push({
          type: "tool_result" as const,
          tool_use_id: use.id,
          content: "tool failed",
          is_error: true,
        });
      }
    }
    messages.push({ role: "user", content: results });
  }
  return { cacheReadInputTokens, inputTokens, note };
}

async function fillMissing(request: EscalationRequest, situation: string, collected: CollectedTools, toolLog: ToolRun[]) {
  if (!collected.havens) {
    const entry = await timed("assess_nearest_safe_havens", async () => {
      collected.havens = assessNearestSafeHavens(request);
      return "ok";
    });
    toolLog.push(entry);
  }
  if (!collected.dispatches) {
    const entry = await timed("compose_guardian_dispatch", async () => {
      collected.dispatches = await composeGuardianDispatch({
        situation,
        trackUrl: request.trackUrl,
        covertDuress: request.covertDuress,
        guardianNumbers: request.guardianNumbers,
      });
      return "ok";
    });
    toolLog.push(entry);
  }
  if (!collected.telemetry) {
    const entry = await timed("publish_live_telemetry_alert", async () => {
      publishLiveTelemetryAlert({
        token: request.token,
        reason: request.reason,
        covertDuress: request.covertDuress,
        lat: request.lat,
        lng: request.lng,
        batteryPct: request.batteryPct,
      });
      collected.telemetry = true;
      return "ok";
    });
    toolLog.push(entry);
  }
  if (!collected.cad) {
    collected.cad = generateErssPacket({
      ...request,
      situation,
      corridorLabel: getCorridor(request.corridorId).label,
      havens: collected.havens ?? [],
    });
    toolLog.push({ name: "generate_erss_112_cad_packet", ok: true, latencyMs: 0, detail: "packet-ready" });
  }
}

export async function runEscalation(request: EscalationRequest): Promise<EscalationSnapshot> {
  const started = Date.now();
  const situation = situationText(request);
  const collected: CollectedTools = { havens: null, dispatches: null, cad: null, telemetry: false };
  const toolLog: ToolRun[] = [];
  let mode: EscalationSnapshot["mode"] = "local-fallback";
  let model = "deterministic";
  let cacheReadInputTokens = 0;
  let inputTokens = 0;

  if (getAnthropic()) {
    try {
      const tools = buildTools(request, collected, toolLog);
      const claude = await runWithClaude(request, situation, tools, toolLog, collected);
      mode = "claude";
      model = "claude-sonnet-5-5";
      cacheReadInputTokens = claude.cacheReadInputTokens;
      inputTokens = claude.inputTokens;
    } catch {
      mode = "local-fallback";
      model = "deterministic";
    }
  }

  await fillMissing(request, situation, collected, toolLog);
  const havens = collected.havens ?? [];
  const dispatches = collected.dispatches ?? [];
  const cad = collected.cad ?? generateErssPacket({
    ...request,
    situation,
    corridorLabel: getCorridor(request.corridorId).label,
    havens,
  });
  const havenName = havens[0] ? `${havens[0].name}, ${havens[0].distanceM} m ${havens[0].compass}.` : "No open haven inside 600 m.";
  return {
    at: Date.now(),
    covertDuress: request.covertDuress,
    mode,
    model,
    latencyMs: Date.now() - started,
    cacheReadInputTokens,
    inputTokens,
    reason: request.reason,
    situationBrief: `${situation} ${havenName}`,
    havens,
    dispatches,
    cad,
    toolLog,
    trackUrl: request.trackUrl,
  };
}
