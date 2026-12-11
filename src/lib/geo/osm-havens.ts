import type { CorridorId, LatLng, SafeHaven } from "./types";

interface OverpassElement {
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
}

const cache = new Map<CorridorId, { at: number; havens: SafeHaven[] }>();
const TEN_MINUTES = 10 * 60 * 1000;

function isAlwaysOpen(tags: Record<string, string>): boolean {
  const hours = (tags.opening_hours ?? "").toLowerCase();
  if (hours.includes("24/7") || hours.includes("24/7") || hours.includes("00:00-24:00") || hours === "24 hours") return true;
  if (tags.emergency === "yes") return true;
  return false;
}

function toHaven(element: OverpassElement, corridorId: CorridorId): SafeHaven | null {
  const tags = element.tags ?? {};
  if (element.lat == null || element.lon == null || !isAlwaysOpen(tags)) return null;
  const amenity = tags.amenity;
  let kind: SafeHaven["kind"] | null = null;
  if (amenity === "pharmacy") kind = "24h Pharmacy";
  else if (amenity === "hospital") kind = "Hospital ER";
  else if (amenity === "police") kind = "Police Booth";
  if (!kind) return null;
  const name = tags.name?.trim() || kind;
  return {
    id: `osm-${element.lat.toFixed(5)}-${element.lon.toFixed(5)}`,
    corridorId,
    name,
    kind,
    position: { lat: element.lat, lng: element.lon },
    open24x7: true,
    note: "OpenStreetMap opening hours",
  };
}

export function cachedOsmHavens(corridorId: CorridorId): SafeHaven[] {
  const hit = cache.get(corridorId);
  if (!hit || Date.now() - hit.at > TEN_MINUTES) return [];
  return hit.havens;
}

export function mergeHavens(primary: SafeHaven[], extra: SafeHaven[]): SafeHaven[] {
  const seen = new Set<string>();
  const merged: SafeHaven[] = [];
  for (const haven of [...primary, ...extra]) {
    if (seen.has(haven.id)) continue;
    seen.add(haven.id);
    merged.push(haven);
  }
  return merged;
}

/** 24/7 pharmacies, emergency hospitals, and police from OpenStreetMap. Failure returns the last cache or []. */
export async function refreshOsmHavens(origin: LatLng, corridorId: CorridorId): Promise<SafeHaven[]> {
  const hit = cache.get(corridorId);
  if (hit && Date.now() - hit.at < TEN_MINUTES) return hit.havens;
  const query = `[out:json][timeout:6];(node["amenity"="pharmacy"]["opening_hours"~"24"](around:900,${origin.lat},${origin.lng});node["amenity"="hospital"]["emergency"="yes"](around:1500,${origin.lat},${origin.lng});node["amenity"="police"]["opening_hours"~"24"](around:900,${origin.lat},${origin.lng}););out body 12;`;
  try {
    const response = await fetch("https://overpass-api.de/api/interpreter", {
      method: "POST",
      body: new URLSearchParams({ data: query }),
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) throw new Error(`Overpass HTTP ${response.status}`);
    const payload = (await response.json()) as { elements?: OverpassElement[] };
    const havens = (payload.elements ?? []).map((element) => toHaven(element, corridorId)).filter((item): item is SafeHaven => item != null);
    cache.set(corridorId, { at: Date.now(), havens });
    return havens;
  } catch {
    return hit?.havens ?? [];
  }
}
