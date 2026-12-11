import { runWalkAide, type AideMoment, type AideRouteFacts } from "@/lib/ai/aide-agent";
import { isCorridorId } from "@/lib/geo/seed-corridor";
import { getStore } from "@/lib/geo/store";
import { readJson } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function asRoute(value: unknown): AideRouteFacts | null {
  if (!value || typeof value !== "object") return null;
  const route = value as Record<string, unknown>;
  if (typeof route.durationSec !== "number" || typeof route.cvar15 !== "number") return null;
  return {
    label: typeof route.label === "string" ? route.label : "Route",
    durationSec: route.durationSec,
    distanceM: typeof route.distanceM === "number" ? route.distanceM : 0,
    darkStretchM: typeof route.darkStretchM === "number" ? route.darkStretchM : 0,
    confidence: typeof route.confidence === "string" ? route.confidence : "Limited OSM Data",
    mean: typeof route.mean === "number" ? route.mean : 0,
    cvar15: route.cvar15,
    source: typeof route.source === "string" ? route.source : "offline-corridor",
  };
}

function asMoment(value: unknown): AideMoment {
  if (value === "walking" || value === "check_in" || value === "guardian" || value === "depart") return value;
  return "depart";
}

export async function POST(request: Request): Promise<Response> {
  const body = await readJson(request);
  const moment = asMoment(body.moment);
  const token = typeof body.token === "string" ? body.token : "";
  const trip = token ? getStore().getTrip(token) : null;
  if (moment === "guardian" && token && !trip) {
    return Response.json({ ok: false, error: "This link is not active." }, { status: 404 });
  }

  const corridorId = trip?.corridorId ?? (typeof body.corridorId === "string" && isCorridorId(body.corridorId) ? body.corridorId : "south-delhi");
  const lat = trip?.position?.lat ?? (typeof body.lat === "number" ? body.lat : null);
  const lng = trip?.position?.lng ?? (typeof body.lng === "number" ? body.lng : null);
  if (lat == null || lng == null) {
    return Response.json({ ok: false, error: "A map location is required." }, { status: 400 });
  }

  const aide = await runWalkAide({
    moment,
    locale: body.locale === "hi" ? "hi" : "en",
    corridorId,
    lat,
    lng,
    deviationM: trip?.deviationM ?? (typeof body.deviationM === "number" ? body.deviationM : null),
    guardianCount: trip ? trip.guardianContacts.length : typeof body.guardianCount === "number" ? body.guardianCount : 0,
    hasCallback: trip ? Boolean(trip.callbackNumber) : body.hasCallback === true,
    covert: trip ? Boolean(trip.covertDuress && !trip.clearedAlert) : false,
    reason: typeof body.reason === "string" ? body.reason.slice(0, 180) : "",
    route: asRoute(body.route),
  });
  return Response.json(aide);
}
