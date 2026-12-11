import { cachedOsmHavens, mergeHavens } from "@/lib/geo/osm-havens";
import { getCorridor } from "@/lib/geo/seed-corridor";
import { getStore, type TripSession } from "@/lib/geo/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function endedPayload(trip: TripSession) {
  return {
    status: "ended" as const,
    message: "Trip Ended Safely — Live Location Revoked",
    endedAt: trip.endedAt,
  };
}

export async function GET(_request: Request, context: { params: Promise<{ token: string }> }): Promise<Response> {
  const { token } = await context.params;
  const trip = getStore().getTrip(token);
  if (!trip) return Response.json({ status: "missing", message: "This link is not active." }, { status: 404 });
  if (trip.revoked) return Response.json(endedPayload(trip));
  const fresh = trip;
  const corridor = getCorridor(fresh.corridorId);
  return Response.json({
    status: "live",
    token: fresh.token,
    corridorId: fresh.corridorId,
    corridorLabel: corridor.label,
    routeId: fresh.routeId,
    geometry: fresh.geometry,
    position: fresh.position,
    trail: fresh.trail,
    batteryPct: fresh.batteryPct,
    signal: fresh.signal,
    accuracyM: fresh.accuracyM,
    deviationM: fresh.deviationM,
    phase: fresh.phase,
    covertDuress: fresh.covertDuress,
    clearedAlert: fresh.clearedAlert,
    guardianContacts: fresh.guardianContacts,
    deadMan: fresh.deadMan,
    callbackNumber: fresh.callbackNumber,
    startedAt: fresh.startedAt,
    liveAlert: fresh.liveAlert,
    escalation: fresh.escalation,
    havens: mergeHavens(cachedOsmHavens(fresh.corridorId), corridor.havens),
  });
}
