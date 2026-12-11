import distance from "@turf/distance";
import { point } from "@turf/helpers";
import { compassLabel, initialBearing } from "./bearing";
import type { HavenKind, LatLng, SafeHaven } from "./types";

/** Hospitals stay reachable farther than a corner pharmacy. */
export function havenReachM(kind: HavenKind): number {
  if (kind === "Hospital ER") return 1500;
  if (kind === "Metro Gate") return 900;
  return 800;
}

export interface RankedHaven {
  id: string;
  name: string;
  kind: SafeHaven["kind"];
  distanceM: number;
  bearingDeg: number;
  compass: string;
  open24x7: boolean;
  note: string;
  position: LatLng;
}

export function rankSafeHavens(
  origin: LatLng,
  havens: SafeHaven[],
  limit = 3,
  maxMeters?: number,
): RankedHaven[] {
  return havens
    .filter((haven) => haven.open24x7)
    .map((haven) => {
      const distanceM = distance(point([origin.lng, origin.lat]), point([haven.position.lng, haven.position.lat]), {
        units: "meters",
      });
      const bearingDeg = initialBearing(origin, haven.position);
      return {
        id: haven.id,
        name: haven.name,
        kind: haven.kind,
        distanceM,
        bearingDeg,
        compass: compassLabel(bearingDeg),
        open24x7: haven.open24x7,
        note: haven.note,
        position: haven.position,
      };
    })
    .filter((haven) => haven.distanceM <= (maxMeters ?? havenReachM(haven.kind)))
    .sort((a, b) => a.distanceM - b.distanceM)
    .slice(0, limit);
}
