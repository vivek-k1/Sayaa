import { cellToBoundary, latLngToCell } from "h3-js";
import {
  SAFETIPIN_KEYS,
  clamp01,
  type CommunityReport,
  type ConfidenceTier,
  type DecayCategory,
  type HeatCollection,
  type HexCellRecord,
  type LngLat,
  type RouteScore,
  type SafetipinBreakdown,
  type SegmentScoreInput,
} from "./types";

const HALF_LIFE_HOURS: Record<DecayCategory, number> = {
  transient_threat: 6,
  infrastructure: 168,
  positive_checkin: 4,
};

/** Exponential half-life. Weight is 1 at age 0 and 0.5 at the category half-life. */
export function temporalDecayWeight(ageHours: number, category: DecayCategory): number {
  const halfLife = HALF_LIFE_HOURS[category];
  const age = Math.max(0, ageHours);
  return 0.5 ** (age / halfLife);
}

/**
 * Night risk multiplier.
 * Peak 22:00–04:00 → 1.15, day 07:00–18:00 → 0.15,
 * twilight 05–07 and 18–20 → 0.65, other night hours → 1.00.
 */
export function timeOfDayMultiplier(hour24: number): number {
  const hour = ((Math.floor(hour24) % 24) + 24) % 24;
  if (hour >= 22 || hour < 4) return 1.15;
  if (hour >= 7 && hour < 18) return 0.15;
  if ((hour >= 5 && hour < 7) || (hour >= 18 && hour < 20)) return 0.65;
  return 1;
}

/** Maps the lighting/crowd slider onto a weight. 50 is even. 70 and above raises lighting and crowd. */
export function lightingCrowdWeight(preference: number): number {
  const pref = Math.max(0, Math.min(100, preference));
  if (pref >= 70) return 1 + (pref - 50) / 100;
  if (pref <= 30) return Math.max(0.5, 1 - (50 - pref) / 100);
  return 1;
}

export function parameterMean(parameters: SafetipinBreakdown, lightingCrowd = 1): number {
  const boost = Math.max(0.5, Math.min(1.6, lightingCrowd));
  let total = 0;
  let weight = 0;
  for (const key of SAFETIPIN_KEYS) {
    const itemWeight = key === "lighting" || key === "crowd" ? boost : 1;
    total += parameters[key] * itemWeight;
    weight += itemWeight;
  }
  return weight === 0 ? 0 : total / weight;
}

export interface ReportInfluence {
  ageHours: number;
  category: DecayCategory;
  polarity: -1 | 1;
}

export interface HexScoreInput {
  parameters: SafetipinBreakdown;
  cOsm: number;
  reports: ReportInfluence[];
  hour24: number;
  /** 1 leaves the nine parameters even. Above 1 raises lighting and crowd. */
  lightingCrowdWeight?: number;
}

export interface HexScore {
  raw: number;
  shrunk: number;
  totalEffectiveReports: number;
  corroboration: number;
  timeOfDay: number;
  score: number;
  score100: number;
}

/**
 * Safetipin mean → Bayesian OSM shrinkage toward 0.50 →
 * corroboration-damped report pull. One fresh report swings the score by
 * `1 - exp(-0.48)` ≈ 38% of the unit interval, not the full distance.
 */
export function computeHexSafetyScore(input: HexScoreInput): HexScore {
  const raw = clamp01(parameterMean(input.parameters, input.lightingCrowdWeight ?? 1));
  const cOsm = clamp01(input.cOsm);
  const shrunk = cOsm * raw + (1 - cOsm) * 0.5;
  let totalEffectiveReports = 0;
  let signedMass = 0;
  for (const report of input.reports) {
    const weight = temporalDecayWeight(report.ageHours, report.category);
    totalEffectiveReports += weight;
    signedMass += report.polarity * weight;
  }
  const corroboration =
    totalEffectiveReports <= 0 ? 0 : 1 - Math.exp(-0.48 * totalEffectiveReports);
  const signed = totalEffectiveReports <= 0 ? 0 : signedMass / totalEffectiveReports;
  const timeOfDay = timeOfDayMultiplier(input.hour24);
  const pull = Math.max(-1, Math.min(1, signed * timeOfDay));
  const score = clamp01(shrunk + corroboration * pull);
  return {
    raw,
    shrunk,
    totalEffectiveReports,
    corroboration,
    timeOfDay,
    score,
    score100: Math.round(score * 100),
  };
}

export function confidenceTierFromOsm(meanCOsm: number): ConfidenceTier {
  if (meanCOsm >= 0.72) return "High Confidence";
  if (meanCOsm >= 0.4) return "Moderate";
  return "Limited OSM Data";
}

/** Length-weighted mean, worst-15% tail (CVaR_15), and 60/40 composite. */
export function scoreRouteSegments(segments: SegmentScoreInput[]): RouteScore {
  const totalLengthM = segments.reduce((sum, segment) => sum + Math.max(0, segment.lengthM), 0);
  if (totalLengthM <= 0 || segments.length === 0) {
    return {
      lengthWeightedMean: 0,
      cvar15: 0,
      minSegmentScore: 0,
      confidenceTier: "Limited OSM Data",
      compositeScore: 0,
      meanCOsm: 0,
      totalLengthM: 0,
    };
  }

  const lengthWeightedMean =
    segments.reduce((sum, segment) => sum + segment.lengthM * segment.score, 0) / totalLengthM;
  const meanCOsm =
    segments.reduce((sum, segment) => sum + segment.lengthM * segment.cOsm, 0) / totalLengthM;
  const sorted = [...segments].sort((a, b) => a.score - b.score);
  const target = totalLengthM * 0.15;
  let consumed = 0;
  let tailWeighted = 0;
  for (const segment of sorted) {
    if (consumed >= target) break;
    const take = Math.min(segment.lengthM, target - consumed);
    tailWeighted += take * segment.score;
    consumed += take;
  }
  const cvar15 = consumed <= 0 ? lengthWeightedMean : tailWeighted / consumed;
  const minSegmentScore = segments.reduce((min, segment) => Math.min(min, segment.score), 1);
  const compositeScore = 0.6 * lengthWeightedMean + 0.4 * cvar15;

  return {
    lengthWeightedMean,
    cvar15,
    minSegmentScore,
    confidenceTier: confidenceTierFromOsm(meanCOsm),
    compositeScore,
    meanCOsm,
    totalLengthM,
  };
}

export function cuesFromParameters(parameters: SafetipinBreakdown): string[] {
  const cues: string[] = [];
  if (parameters.lighting >= 0.65) cues.push("Working street lighting");
  else cues.push("Weak or missing lighting");
  if (parameters.crowd >= 0.55 || parameters.feeling >= 0.6) cues.push("Open venues with footfall");
  else cues.push("Little active frontage");
  if (parameters.publicTransport >= 0.6) cues.push("Transit gate nearby");
  if (parameters.walkpath >= 0.65) cues.push("Continuous walkpath");
  if (parameters.security < 0.35) cues.push("No staffed booth on this stretch");
  return cues.slice(0, 3);
}

export interface PublicReportPoint {
  lat: number;
  lng: number;
  category: DecayCategory;
}

function closeRing(ring: LngLat[]): LngLat[] {
  if (ring.length === 0) return ring;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) return ring;
  return [...ring, first];
}

/**
 * Aggregate exact pins to H3 resolution 9. Cells under the k-anonymity floor
 * are dropped. Output geometry is the hex boundary only.
 */
export function buildPublicH3Res9GeoJSON(
  points: PublicReportPoint[],
  kAnonymity = 3,
): HeatCollection {
  const buckets = new Map<string, { count: number; categories: DecayCategory[] }>();
  for (const point of points) {
    const cell = latLngToCell(point.lat, point.lng, 9);
    const bucket = buckets.get(cell) ?? { count: 0, categories: [] };
    bucket.count += 1;
    bucket.categories.push(point.category);
    buckets.set(cell, bucket);
  }

  const features: HeatCollection["features"] = [];
  for (const [cell, bucket] of buckets) {
    if (bucket.count < kAnonymity) continue;
    const boundary = cellToBoundary(cell, true) as LngLat[];
    features.push({
      type: "Feature",
      geometry: { type: "Polygon", coordinates: [closeRing(boundary)] },
      properties: {
        h3: cell,
        score100: 0,
        confidenceTier: "Moderate",
        limited: false,
        reportCount: bucket.count,
      },
    });
  }

  return { type: "FeatureCollection", features };
}

export function scoreHexCell(
  cell: HexCellRecord,
  reports: CommunityReport[],
  hour24: number,
  lightingCrowd = 1,
): HexScore {
  const local = reports.filter((report) => report.h3Res10 === cell.index || report.h3Res9 === cell.index);
  return computeHexSafetyScore({
    parameters: cell.parameters,
    cOsm: cell.cOsm,
    hour24,
    lightingCrowdWeight: lightingCrowd,
    reports: local.map((report) => ({
      ageHours: report.ageHours,
      category: report.category,
      polarity: report.polarity,
    })),
  });
}
