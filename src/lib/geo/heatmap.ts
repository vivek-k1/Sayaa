import { cellToBoundary } from "h3-js";
import { scoreHexCell } from "./safety-engine";
import type { CommunityReport, CorridorPreset, HeatCollection, LngLat } from "./types";

function closeRing(ring: LngLat[]): LngLat[] {
  if (ring.length === 0) return ring;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (!first || !last) return ring;
  if (first[0] === last[0] && first[1] === last[1]) return ring;
  return [...ring, first];
}

/** Corridor model painted at H3 res 9. Report counts under 3 are withheld. */
export function buildCorridorHeatmap(corridor: CorridorPreset, reports: CommunityReport[]): HeatCollection {
  const groups = new Map<string, typeof corridor.cells>();
  for (const cell of corridor.cells) {
    const key = cell.res === 9 ? cell.index : cell.parentRes9;
    const list = groups.get(key) ?? [];
    list.push(cell);
    groups.set(key, list);
  }

  const features: HeatCollection["features"] = [];
  for (const [h3, group] of groups) {
    const children = group.filter((cell) => cell.res === 10);
    const basis = children.length > 0 ? children : group;
    const scored = basis.map((cell) => scoreHexCell(cell, reports, corridor.hour24));
    const score = scored.reduce((sum, item) => sum + item.score, 0) / scored.length;
    const cOsm = basis.reduce((sum, cell) => sum + cell.cOsm, 0) / basis.length;
    const rawCount = reports.filter((report) => report.h3Res9 === h3).length;
    const boundary = closeRing(cellToBoundary(h3, true) as LngLat[]);
    const limited = cOsm < 0.4 || basis.some((cell) => cell.character === "sparse-osm");
    features.push({
      type: "Feature",
      geometry: { type: "Polygon", coordinates: [boundary] },
      properties: {
        h3,
        score100: Math.round(score * 100),
        confidenceTier: limited ? "Limited OSM Data" : cOsm >= 0.72 ? "High Confidence" : "Moderate",
        limited,
        reportCount: rawCount >= 3 ? rawCount : 0,
      },
    });
  }

  return { type: "FeatureCollection", features };
}
