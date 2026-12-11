import { briefRoutes } from "@/lib/ai/briefing";
import { getCorridor, isCorridorId } from "@/lib/geo/seed-corridor";
import { recommendCorridorRoutes } from "@/lib/geo/router";
import { getStore } from "@/lib/geo/store";
import { readJson } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const body = await readJson(request);
  const corridorId = typeof body.corridorId === "string" && isCorridorId(body.corridorId) ? body.corridorId : "south-delhi";
  const riskPreference = typeof body.riskPreference === "number" ? body.riskPreference : 50;
  const locale = body.locale === "hi" ? "hi" : "en";
  const corridor = getCorridor(corridorId);
  const recommendation = await recommendCorridorRoutes(corridorId, getStore().reportsFor(corridorId), {
    prepared: body.prepared === true,
    riskPreference,
  });
  const brief = await briefRoutes(corridor, recommendation.routes, riskPreference, locale);
  return Response.json({
    corridor: {
      id: corridor.id,
      label: corridor.label,
      hour24: corridor.hour24,
      origin: corridor.origin,
      destination: corridor.destination,
      originName: corridor.originName,
      destinationName: corridor.destinationName,
    },
    routes: recommendation.routes,
    brief,
    liveAttempt: recommendation.liveAttempt,
  });
}
