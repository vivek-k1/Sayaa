import { sanitizeContacts } from "@/lib/guardians";
import { isCorridorId } from "@/lib/geo/seed-corridor";
import { getStore } from "@/lib/geo/store";
import type { LngLat } from "@/lib/geo/types";
import { readJson } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function asLine(value: unknown): LngLat[] {
  if (!Array.isArray(value)) return [];
  const line: LngLat[] = [];
  for (const pair of value) {
    if (Array.isArray(pair) && pair.length >= 2 && typeof pair[0] === "number" && typeof pair[1] === "number") {
      line.push([pair[0], pair[1]]);
    }
  }
  return line;
}

export async function POST(request: Request): Promise<Response> {
  const body = await readJson(request);
  const corridorId = typeof body.corridorId === "string" && isCorridorId(body.corridorId) ? body.corridorId : null;
  const routeId = body.routeId === "fastest" ? "fastest" : body.routeId === "safest" ? "safest" : null;
  const geometry = asLine(body.geometry);
  if (!corridorId || !routeId || geometry.length < 2) {
    return Response.json({ ok: false, error: "A corridor and a two-point route are required." }, { status: 400 });
  }
  const start = geometry[0];
  if (!start) return Response.json({ ok: false, error: "Missing origin." }, { status: 400 });
  const rawContacts = Array.isArray(body.guardianContacts)
    ? body.guardianContacts
    : Array.isArray(body.guardianNumbers)
      ? body.guardianNumbers.filter((item): item is string => typeof item === "string").map((phone) => ({ name: "", phone }))
      : [];
  const contacts = sanitizeContacts(rawContacts);
  const trip = getStore().startTrip({
    corridorId,
    routeId,
    geometry,
    position: { lng: start[0], lat: start[1] },
    callbackNumber: typeof body.callbackNumber === "string" && body.callbackNumber.trim() ? body.callbackNumber.trim() : null,
    guardianNumbers: contacts.map((item) => item.phone),
    guardianContacts: contacts,
  });
  return Response.json({
    ok: true,
    token: trip.token,
    trackPath: `/track/${trip.token}`,
    startedAt: trip.startedAt,
  });
}
