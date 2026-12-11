import { cellsToMultiPolygon, latLngToCell } from "h3-js";
import distance from "@turf/distance";
import { point } from "@turf/helpers";
import { getCorridor } from "./seed-corridor";
import { cuesFromParameters, lightingCrowdWeight, scoreHexCell, scoreRouteSegments } from "./safety-engine";
import { decodePolyline } from "./polyline";
import type {
  CommunityReport,
  CorridorId,
  CorridorPreset,
  LngLat,
  RouteSource,
  ScoredRoute,
  SegmentScoreInput,
} from "./types";

const VALHALLA_URL = "https://valhalla1.openstreetmap.de/route";
const OSRM_URL = "https://routing.openstreetmap.de/routed-foot/route/v1/foot";

interface LivePath {
  geometry: LngLat[];
  durationSec: number;
  distanceM: number;
  source: RouteSource;
}

function closeRing(ring: LngLat[]): LngLat[] {
  if (ring.length === 0) return ring;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (!first || !last) return ring;
  if (first[0] === last[0] && first[1] === last[1]) return ring;
  return [...ring, [first[0], first[1]]];
}

export function excludeRingsForDarkCells(cells: string[]): LngLat[][] {
  if (cells.length === 0) return [];
  const multi = cellsToMultiPolygon(cells.slice(0, 12), true) as unknown as LngLat[][][];
  return multi
    .map((poly) => closeRing(poly[0] ?? []))
    .filter((ring) => ring.length >= 4);
}

async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(7000),
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  if (!response.ok) throw new Error(`Routing HTTP ${response.status}`);
  return response.json();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function parseValhalla(payload: unknown): LivePath[] {
  const root = asRecord(payload);
  if (!root) return [];
  const trips: unknown[] = [];
  if (root.trip) trips.push(root.trip);
  if (Array.isArray(root.alternates)) {
    for (const alternate of root.alternates) {
      const record = asRecord(alternate);
      if (record?.trip) trips.push(record.trip);
    }
  }
  const paths: LivePath[] = [];
  for (const tripValue of trips) {
    const trip = asRecord(tripValue);
    const legs = trip && Array.isArray(trip.legs) ? trip.legs : [];
    const geometry: LngLat[] = [];
    for (const legValue of legs) {
      const leg = asRecord(legValue);
      const shape = leg && typeof leg.shape === "string" ? leg.shape : "";
      if (shape) geometry.push(...decodePolyline(shape, 6));
    }
    const summary = asRecord(trip?.summary);
    if (geometry.length < 2) continue;
    paths.push({
      geometry,
      durationSec: Number(summary?.time ?? 0),
      distanceM: Number(summary?.length ?? 0) * 1000,
      source: "valhalla",
    });
  }
  return paths;
}

function parseOsrm(payload: unknown): LivePath[] {
  const root = asRecord(payload);
  const routes = root && Array.isArray(root.routes) ? root.routes : [];
  const paths: LivePath[] = [];
  for (const routeValue of routes) {
    const route = asRecord(routeValue);
    const geometry = asRecord(route?.geometry);
    const coordinates = geometry && Array.isArray(geometry.coordinates) ? geometry.coordinates : [];
    const line: LngLat[] = [];
    for (const pair of coordinates) {
      if (Array.isArray(pair) && pair.length >= 2) line.push([Number(pair[0]), Number(pair[1])]);
    }
    if (line.length < 2) continue;
    paths.push({
      geometry: line,
      durationSec: Number(route?.duration ?? 0),
      distanceM: Number(route?.distance ?? 0),
      source: "osrm",
    });
  }
  return paths;
}

async function valhalla(origin: LngLat, destination: LngLat, exclude: LngLat[][]): Promise<LivePath[]> {
  const body: Record<string, unknown> = {
    locations: [
      { lon: origin[0], lat: origin[1], type: "break" },
      { lon: destination[0], lat: destination[1], type: "break" },
    ],
    costing: "pedestrian",
    costing_options: { pedestrian: { use_lit: 0.9 } },
    alternates: 2,
    units: "kilometers",
  };
  if (exclude.length > 0) body.exclude_polygons = exclude;
  const payload = await fetchJson(VALHALLA_URL, { method: "POST", body: JSON.stringify(body) });
  return parseValhalla(payload);
}

async function osrm(origin: LngLat, destination: LngLat): Promise<LivePath[]> {
  const path = `${origin[0]},${origin[1]};${destination[0]},${destination[1]}`;
  const url = `${OSRM_URL}/${path}?overview=full&geometries=geojson&alternatives=true&steps=false`;
  const payload = await fetchJson(url, { method: "GET" });
  return parseOsrm(payload);
}

export function segmentsAlongGeometry(
  geometry: LngLat[],
  corridor: CorridorPreset,
  reports: CommunityReport[],
  lightingCrowd = 1,
): SegmentScoreInput[] {
  const lengths = new Map<string, number>();
  const order: string[] = [];
  for (let index = 1; index < geometry.length; index += 1) {
    const start = geometry[index - 1];
    const end = geometry[index];
    if (!start || !end) continue;
    const meters = distance(point(start), point(end), { units: "meters" });
    const cell = latLngToCell((start[1] + end[1]) / 2, (start[0] + end[0]) / 2, 10);
    if (!lengths.has(cell)) order.push(cell);
    lengths.set(cell, (lengths.get(cell) ?? 0) + meters);
  }
  return order.map((cell) => {
    const record = corridor.cells.find((item) => item.index === cell);
    if (!record) {
      return { lengthM: lengths.get(cell) ?? 0, score: 0.5, cOsm: 0.18, h3Res10: cell, label: "unmapped" };
    }
    const scored = scoreHexCell(record, reports, corridor.hour24, lightingCrowd);
    return {
      lengthM: lengths.get(cell) ?? 0,
      score: scored.score,
      cOsm: record.cOsm,
      h3Res10: cell,
      label: record.character,
    };
  });
}

function cuesForSegments(segments: SegmentScoreInput[], corridor: CorridorPreset): string[] {
  const worst = [...segments].sort((a, b) => a.score - b.score)[0];
  const cell = worst?.h3Res10 ? corridor.cells.find((item) => item.index === worst.h3Res10) : undefined;
  const cues = cell ? cuesFromParameters(cell.parameters) : ["Mixed street conditions"];
  if (worst && worst.score < 0.25 && worst.lengthM >= 80) {
    cues.unshift(`Unlit stretch about ${Math.round(worst.lengthM)} m`);
  }
  if (segments.some((segment) => segment.cOsm < 0.4)) cues.push("Part of this line has limited OSM data");
  return [...new Set(cues)].slice(0, 3);
}

function toScored(
  id: "safest" | "fastest",
  label: string,
  source: RouteSource,
  geometry: LngLat[],
  durationSec: number,
  distanceM: number,
  segments: SegmentScoreInput[],
  corridor: CorridorPreset,
  darkStretchM: number,
  cues?: string[],
): ScoredRoute {
  return {
    id,
    label,
    source,
    geometry,
    durationSec,
    distanceM,
    segments,
    score: scoreRouteSegments(segments),
    cues: cues ?? cuesForSegments(segments, corridor),
    darkStretchM,
  };
}

function bundled(corridor: CorridorPreset): ScoredRoute[] {
  return (["safest", "fastest"] as const).map((id) => {
    const route = corridor.fallbackRoutes[id];
    return toScored(
      id,
      route.label,
      "offline-corridor",
      route.geometry,
      route.durationSec,
      route.distanceM,
      route.segments,
      corridor,
      route.darkStretchM,
      route.cues,
    );
  });
}

function darkMeters(segments: SegmentScoreInput[]): number {
  return segments.filter((segment) => segment.score < 0.25).reduce((sum, segment) => sum + segment.lengthM, 0);
}

function pathKey(path: LivePath): string {
  return path.geometry
    .filter((_, index) => index % 8 === 0)
    .map((point) => `${point[0].toFixed(4)},${point[1].toFixed(4)}`)
    .join("|");
}

function dedupePaths(paths: LivePath[]): LivePath[] {
  const seen = new Set<string>();
  const unique: LivePath[] = [];
  for (const path of paths) {
    const key = pathKey(path);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(path);
  }
  return unique;
}

function sameLine(a: ScoredRoute, b: ScoredRoute): boolean {
  if (a.geometry.length < 2 || b.geometry.length < 2) return false;
  if (Math.abs(a.distanceM - b.distanceM) > 25) return false;
  const aLast = a.geometry[a.geometry.length - 1];
  const bLast = b.geometry[b.geometry.length - 1];
  const aFirst = a.geometry[0];
  const bFirst = b.geometry[0];
  if (!aLast || !bLast || !aFirst || !bFirst) return false;
  return Math.abs(aFirst[0] - bFirst[0]) < 0.0002 && Math.abs(aLast[0] - bLast[0]) < 0.0002 && Math.abs(aLast[1] - bLast[1]) < 0.0002;
}

export interface RouteRecommendation {
  routes: ScoredRoute[];
  liveAttempt: "valhalla" | "osrm" | "offline-corridor";
}

export interface RecommendOptions {
  /** Demo only. Skips Valhalla and OSRM and returns the authored night story. */
  prepared?: boolean;
  riskPreference?: number;
}

export async function recommendCorridorRoutes(
  corridorId: CorridorId,
  reports: CommunityReport[],
  options: RecommendOptions = {},
): Promise<RouteRecommendation> {
  const corridor = getCorridor(corridorId);
  if (options.prepared) return { liveAttempt: "offline-corridor", routes: bundled(corridor) };

  const origin = latLngToLngLat(corridor.origin);
  const destination = latLngToLngLat(corridor.destination);
  const darkCells = corridor.cells
    .filter((cell) => cell.res === 10 && cell.character === "dark-cut")
    .map((cell) => cell.index);
  const exclude = excludeRingsForDarkCells(darkCells);
  const weight = lightingCrowdWeight(options.riskPreference ?? 50);

  const [lit, direct] = await Promise.all([
    valhalla(origin, destination, exclude).catch(() => [] as LivePath[]),
    valhalla(origin, destination, []).catch(() => [] as LivePath[]),
  ]);
  let live = dedupePaths([...lit, ...direct]);
  let liveAttempt: RouteRecommendation["liveAttempt"] = live.length > 0 ? "valhalla" : "offline-corridor";
  if (live.length === 0) {
    try {
      live = dedupePaths(await osrm(origin, destination));
      if (live.length > 0) liveAttempt = "osrm";
    } catch {
      live = [];
    }
  }
  if (live.length === 0) return { liveAttempt: "offline-corridor", routes: bundled(corridor) };

  const scored = live.map((path) => {
    const segments = segmentsAlongGeometry(path.geometry, corridor, reports, weight);
    return toScored(
      "fastest",
      "Live alternative",
      path.source,
      path.geometry,
      path.durationSec || 1,
      path.distanceM || 1,
      segments,
      corridor,
      darkMeters(segments),
    );
  });
  const safest = [...scored].sort((a, b) => b.score.compositeScore - a.score.compositeScore)[0];
  const fastest = [...scored].sort((a, b) => a.durationSec - b.durationSec)[0];
  if (!safest) return { liveAttempt: "offline-corridor", routes: bundled(corridor) };
  if (!fastest || safest === fastest || sameLine(safest, fastest)) {
    return { liveAttempt, routes: [{ ...safest, id: "safest", label: "Safest" }] };
  }
  return {
    liveAttempt,
    routes: [
      { ...safest, id: "safest", label: "Safest" },
      { ...fastest, id: "fastest", label: "Fastest" },
    ],
  };
}

function latLngToLngLat(coord: { lat: number; lng: number }): LngLat {
  return [coord.lng, coord.lat];
}
