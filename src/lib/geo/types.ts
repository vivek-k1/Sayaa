/** GeoJSON / MapLibre / Turf / Valhalla / OSRM order. */
export type LngLat = [number, number];

/** Browser geolocation and h3.latLngToCell(lat, lng, res) order. */
export type LatLng = { lat: number; lng: number };

export type CorridorId = "south-delhi" | "bengaluru";

export type DecayCategory = "transient_threat" | "infrastructure" | "positive_checkin";

export type ConfidenceTier = "High Confidence" | "Moderate" | "Limited OSM Data";

export type SafetipinKey =
  | "lighting"
  | "openness"
  | "visibility"
  | "crowd"
  | "security"
  | "walkpath"
  | "publicTransport"
  | "genderDiversity"
  | "feeling";

/** Nine Safetipin parameters, each normalized to 0–1. */
export interface SafetipinBreakdown {
  lighting: number;
  openness: number;
  visibility: number;
  crowd: number;
  security: number;
  walkpath: number;
  publicTransport: number;
  genderDiversity: number;
  feeling: number;
}

export interface HexCellRecord {
  index: string;
  res: 9 | 10;
  parentRes9: string;
  center: LatLng;
  parameters: SafetipinBreakdown;
  /** OSM completeness prior, 0–1. Sparse lanes sit near 0.15. */
  cOsm: number;
  character: "lit-arterial" | "dark-cut" | "sparse-osm" | "mixed";
}

export type HavenKind =
  | "24h Pharmacy"
  | "Metro Gate"
  | "Hospital ER"
  | "Police Booth"
  | "Late-Night Market";

export interface SafeHaven {
  id: string;
  corridorId: CorridorId;
  name: string;
  kind: HavenKind;
  position: LatLng;
  open24x7: boolean;
  note: string;
}

export interface CommunityReport {
  id: string;
  corridorId: CorridorId;
  h3Res9: string;
  h3Res10: string;
  text: string;
  category: DecayCategory;
  dimension: SafetipinKey;
  polarity: -1 | 1;
  ageHours: number;
  reportedAt: string;
}

export interface SegmentScoreInput {
  lengthM: number;
  /** 0–1 safety index. */
  score: number;
  cOsm: number;
  h3Res10?: string;
  label?: string;
}

export interface RouteScore {
  lengthWeightedMean: number;
  cvar15: number;
  minSegmentScore: number;
  confidenceTier: ConfidenceTier;
  compositeScore: number;
  meanCOsm: number;
  totalLengthM: number;
}

export type RouteSource = "valhalla" | "osrm" | "offline-corridor";

export interface ScoredRoute {
  id: "safest" | "fastest";
  label: string;
  source: RouteSource;
  geometry: LngLat[];
  durationSec: number;
  distanceM: number;
  segments: SegmentScoreInput[];
  score: RouteScore;
  cues: string[];
  darkStretchM: number;
}

export interface FallbackRoute {
  id: "safest" | "fastest";
  label: string;
  geometry: LngLat[];
  durationSec: number;
  distanceM: number;
  segments: SegmentScoreInput[];
  darkStretchM: number;
  cues: string[];
}

export interface CorridorPreset {
  id: CorridorId;
  label: string;
  timeLabel: string;
  hour24: number;
  origin: LatLng;
  destination: LatLng;
  originName: string;
  destinationName: string;
  cells: HexCellRecord[];
  havens: SafeHaven[];
  reports: CommunityReport[];
  fallbackRoutes: { safest: FallbackRoute; fastest: FallbackRoute };
  darkStretch: LngLat[];
}

export type JourneyPhase =
  | "IDLE"
  | "ROUTING"
  | "MONITORING"
  | "CHECK_IN"
  | "ESCALATED"
  | "COVERT_ESCALATED";

export interface TravelerFix {
  lat: number;
  lng: number;
  accuracyM: number;
  timestampMs: number;
  batteryPct: number | null;
  signal: string | null;
}

export type HeatCollection = {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    geometry: { type: "Polygon"; coordinates: LngLat[][] };
    properties: {
      h3: string;
      score100: number;
      confidenceTier: ConfidenceTier;
      limited: boolean;
      reportCount: number;
    };
  }>;
};

export function lngLatToLatLng(coord: LngLat): LatLng {
  return { lng: coord[0], lat: coord[1] };
}

export function latLngToLngLat(coord: LatLng): LngLat {
  return [coord.lng, coord.lat];
}

export function clamp01(value: number): number {
  if (Number.isNaN(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

export const SAFETIPIN_KEYS: SafetipinKey[] = [
  "lighting",
  "openness",
  "visibility",
  "crowd",
  "security",
  "walkpath",
  "publicTransport",
  "genderDiversity",
  "feeling",
];
