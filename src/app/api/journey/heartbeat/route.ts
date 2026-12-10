import { runEscalation } from "@/lib/ai/escalate-agent";
import { getStore } from "@/lib/geo/store";
import { readJson, requestOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const body = await readJson(request);
  const token = typeof body.token === "string" ? body.token : "";
  const lat = typeof body.lat === "number" ? body.lat : null;
  const lng = typeof body.lng === "number" ? body.lng : null;
  if (!token || lat == null || lng == null) {
    return Response.json({ ok: false, error: "Token and position are required." }, { status: 400 });
  }
  const result = getStore().heartbeat({
    token,
    lat,
    lng,
    accuracyM: typeof body.accuracyM === "number" ? body.accuracyM : 20,
    batteryPct: typeof body.batteryPct === "number" ? body.batteryPct : null,
    signal: typeof body.signal === "string" ? body.signal : null,
    deviationM: typeof body.deviationM === "number" ? body.deviationM : null,
    phase: body.phase === "CHECK_IN" || body.phase === "MONITORING" || body.phase === "ESCALATED" || body.phase === "COVERT_ESCALATED" ? body.phase : undefined,
  });
  if (!result.ok || !result.trip) return Response.json({ ok: false, error: "Trip is not live." }, { status: 404 });

  if (result.shouldEscalate && result.reason && !result.trip.escalation) {
    const escalation = await runEscalation({
      token,
      corridorId: result.trip.corridorId,
      lat,
      lng,
      accuracyM: result.trip.accuracyM ?? 20,
      batteryPct: result.trip.batteryPct,
      signal: result.trip.signal,
      covertDuress: false,
      reason: result.reason === "battery" ? "Phone battery dropped below 10%." : "No heartbeat for 90 seconds.",
      guardianNumbers: result.trip.guardianNumbers,
      trackUrl: `${requestOrigin(request)}/track/${token}`,
    });
    getStore().setEscalation(token, escalation, false);
    return Response.json({
      ok: true,
      deadMan: true,
      escalated: true,
      reason: result.reason,
      publicAlarm: true,
      escalation: {
        mode: escalation.mode,
        model: escalation.model,
        latencyMs: escalation.latencyMs,
        cacheReadInputTokens: escalation.cacheReadInputTokens,
        inputTokens: escalation.inputTokens,
        havens: escalation.havens,
        dispatches: escalation.dispatches,
        situationBrief: escalation.situationBrief,
        cad: escalation.cad,
      },
    });
  }

  return Response.json({ ok: true, deadMan: Boolean(result.trip.deadMan), escalated: Boolean(result.trip.escalation) });
}
