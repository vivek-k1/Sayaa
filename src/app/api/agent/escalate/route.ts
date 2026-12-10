import { runEscalation } from "@/lib/ai/escalate-agent";
import { isCorridorId } from "@/lib/geo/seed-corridor";
import { getStore } from "@/lib/geo/store";
import { readJson, requestOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const body = await readJson(request);
  const token = typeof body.token === "string" ? body.token : "";
  const trip = token ? getStore().getTrip(token) : null;
  if (!trip || trip.revoked || !trip.position) {
    return Response.json({ ok: false, error: "Live trip required before escalation." }, { status: 409 });
  }
  const corridorId = typeof body.corridorId === "string" && isCorridorId(body.corridorId) ? body.corridorId : trip.corridorId;
  const covertDuress = body.covertDuress === true;
  const lat = typeof body.lat === "number" ? body.lat : trip.position.lat;
  const lng = typeof body.lng === "number" ? body.lng : trip.position.lng;
  const guardians = Array.isArray(body.guardianNumbers)
    ? body.guardianNumbers.filter((item): item is string => typeof item === "string")
    : trip.guardianNumbers;
  const reason = typeof body.reason === "string" && body.reason.trim() ? body.reason.trim() : "Traveler requested help.";

  const escalation = await runEscalation({
    token,
    corridorId,
    lat,
    lng,
    accuracyM: typeof body.accuracyM === "number" ? body.accuracyM : trip.accuracyM ?? 20,
    batteryPct: typeof body.batteryPct === "number" ? body.batteryPct : trip.batteryPct,
    signal: trip.signal,
    covertDuress,
    reason,
    guardianNumbers: guardians,
    trackUrl: `${requestOrigin(request)}/track/${token}`,
  });
  getStore().setEscalation(token, escalation, covertDuress);

  if (covertDuress) {
    return Response.json({
      ok: true,
      covertDuress: true,
      publicAlarm: false,
      travelerMessage: "Journey Paused — You're Safe",
      mode: escalation.mode,
    });
  }

  return Response.json({
    ok: true,
    covertDuress: false,
    publicAlarm: true,
    mode: escalation.mode,
    model: escalation.model,
    latencyMs: escalation.latencyMs,
    cacheReadInputTokens: escalation.cacheReadInputTokens,
    inputTokens: escalation.inputTokens,
    situationBrief: escalation.situationBrief,
    havens: escalation.havens,
    dispatches: escalation.dispatches,
    cad: escalation.cad,
    toolLog: escalation.toolLog,
    trackUrl: escalation.trackUrl,
  });
}
