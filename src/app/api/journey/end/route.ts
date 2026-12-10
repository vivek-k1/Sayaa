import { getStore } from "@/lib/geo/store";
import { readJson } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const body = await readJson(request);
  const token = typeof body.token === "string" ? body.token : "";
  if (!token) return Response.json({ ok: false, error: "Token is required." }, { status: 400 });
  const trip = getStore().endTrip(token);
  if (!trip) return Response.json({ ok: false, error: "Unknown trip." }, { status: 404 });
  return Response.json({
    ok: true,
    revoked: true,
    message: "Trip Ended Safely — Live Location Revoked",
    endedAt: trip.endedAt,
  });
}
