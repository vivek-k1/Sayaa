import { destinationPoint } from "@/lib/geo/bearing";
import { buildCorridorHeatmap } from "@/lib/geo/heatmap";
import { mergeHavens, refreshOsmHavens } from "@/lib/geo/osm-havens";
import { getCorridor, isCorridorId } from "@/lib/geo/seed-corridor";
import { getStore } from "@/lib/geo/store";
import { lngLatToLatLng } from "@/lib/geo/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const requested = url.searchParams.get("corridor") ?? "south-delhi";
  const corridorId = isCorridorId(requested) ? requested : "south-delhi";
  const corridor = getCorridor(corridorId);
  const heat = buildCorridorHeatmap(corridor, getStore().reportsFor(corridorId));
  const osm = await refreshOsmHavens(corridor.origin, corridorId);
  const darkStart = lngLatToLatLng(corridor.darkStretch[0] ?? [corridor.origin.lng, corridor.origin.lat]);
  return Response.json({
    corridorId,
    label: corridor.label,
    origin: corridor.origin,
    destination: corridor.destination,
    heat,
    havens: mergeHavens(osm, corridor.havens),
    darkPoint: destinationPoint(darkStart, 90, 40),
    routes: corridor.fallbackRoutes,
  });
}
