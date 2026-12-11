import { describe, expect, it } from "vitest";
import { CORRIDORS } from "../seed-corridor";
import {
  buildPublicH3Res9GeoJSON,
  computeHexSafetyScore,
  lightingCrowdWeight,
  parameterMean,
  scoreRouteSegments,
  temporalDecayWeight,
  timeOfDayMultiplier,
} from "../safety-engine";
import { latLngToLngLat, lngLatToLatLng, type SafetipinBreakdown } from "../types";

function params(value: number): SafetipinBreakdown {
  return {
    lighting: value,
    openness: value,
    visibility: value,
    crowd: value,
    security: value,
    walkpath: value,
    publicTransport: value,
    genderDiversity: value,
    feeling: value,
  };
}

describe("temporal decay half-lives", () => {
  it("is 1 at age 0 and 0.5 at 6h / 168h / 4h", () => {
    expect(temporalDecayWeight(0, "transient_threat")).toBe(1);
    expect(temporalDecayWeight(6, "transient_threat")).toBeCloseTo(0.5, 8);
    expect(temporalDecayWeight(12, "transient_threat")).toBeCloseTo(0.25, 8);
    expect(temporalDecayWeight(168, "infrastructure")).toBeCloseTo(0.5, 8);
    expect(temporalDecayWeight(336, "infrastructure")).toBeCloseTo(0.25, 8);
    expect(temporalDecayWeight(4, "positive_checkin")).toBeCloseTo(0.5, 8);
    expect(temporalDecayWeight(8, "positive_checkin")).toBeCloseTo(0.25, 8);
  });
});

describe("time of day", () => {
  it("uses day, twilight, night, and peak bands", () => {
    expect(timeOfDayMultiplier(12)).toBe(0.15);
    expect(timeOfDayMultiplier(7)).toBe(0.15);
    expect(timeOfDayMultiplier(18)).toBe(0.65);
    expect(timeOfDayMultiplier(6)).toBe(0.65);
    expect(timeOfDayMultiplier(21)).toBe(1);
    expect(timeOfDayMultiplier(4)).toBe(1);
    expect(timeOfDayMultiplier(23)).toBe(1.15);
    expect(timeOfDayMultiplier(2)).toBe(1.15);
    expect(timeOfDayMultiplier(22)).toBe(1.15);
  });
});

describe("Bayesian OSM shrinkage", () => {
  it("pulls a sparse high raw score toward 0.50", () => {
    const scored = computeHexSafetyScore({
      parameters: params(0.95),
      cOsm: 0.1,
      reports: [],
      hour24: 12,
    });
    const expected = 0.1 * 0.95 + 0.9 * 0.5;
    expect(scored.raw).toBeCloseTo(0.95, 8);
    expect(scored.shrunk).toBeCloseTo(expected, 8);
    expect(scored.shrunk).toBeLessThan(0.6);
    expect(scored.shrunk).toBeGreaterThan(0.5);
    expect(scored.score).toBeCloseTo(scored.shrunk, 8);
  });
});

describe("corroboration damping", () => {
  it("caps one fresh unverified report near a 38% swing", () => {
    const baseline = computeHexSafetyScore({
      parameters: params(0.7),
      cOsm: 1,
      reports: [],
      hour24: 21,
    });
    const single = computeHexSafetyScore({
      parameters: params(0.7),
      cOsm: 1,
      reports: [{ ageHours: 0, category: "transient_threat", polarity: -1 }],
      hour24: 21,
    });
    const expected = 1 - Math.exp(-0.48);
    expect(single.corroboration).toBeCloseTo(expected, 8);
    expect(single.totalEffectiveReports).toBeCloseTo(1, 8);
    const swing = baseline.score - single.score;
    expect(swing).toBeCloseTo(expected, 5);
    expect(swing).toBeGreaterThan(0.36);
    expect(swing).toBeLessThan(0.4);
  });

  it("lets a second fresh report move the score further without doubling", () => {
    const one = 1 - Math.exp(-0.48);
    const two = 1 - Math.exp(-0.96);
    const doubled = computeHexSafetyScore({
      parameters: params(0.7),
      cOsm: 1,
      reports: [
        { ageHours: 0, category: "transient_threat", polarity: -1 },
        { ageHours: 0, category: "transient_threat", polarity: -1 },
      ],
      hour24: 21,
    });
    expect(doubled.corroboration).toBeCloseTo(two, 8);
    expect(two).toBeGreaterThan(one);
    expect(two).toBeLessThan(one * 2);
  });
});

describe("CVaR_15", () => {
  it("catches a 250 m dark alley that a naive average hides", () => {
    const scored = scoreRouteSegments([
      { lengthM: 1000, score: 0.92, cOsm: 0.9 },
      { lengthM: 250, score: 0.08, cOsm: 0.8 },
    ]);
    expect(scored.totalLengthM).toBe(1250);
    expect(scored.lengthWeightedMean).toBeCloseTo(0.752, 5);
    expect(scored.lengthWeightedMean).toBeGreaterThan(0.7);
    expect(scored.cvar15).toBeCloseTo(0.08, 5);
    expect(scored.cvar15).toBeLessThan(0.2);
    expect(scored.minSegmentScore).toBe(0.08);
    expect(scored.compositeScore).toBeCloseTo(0.6 * scored.lengthWeightedMean + 0.4 * scored.cvar15, 8);
    expect(scored.compositeScore).toBeLessThan(scored.lengthWeightedMean - 0.2);
  });
});

describe("LngLat and LatLng", () => {
  it("preserves GeoJSON order and round-trips", () => {
    const lngLat = latLngToLngLat({ lat: 28.54331, lng: 77.20666 });
    expect(lngLat).toEqual([77.20666, 28.54331]);
    expect(lngLatToLatLng(lngLat)).toEqual({ lat: 28.54331, lng: 77.20666 });
    expect(lngLat[0]).toBeGreaterThan(70);
    expect(lngLat[1]).toBeLessThan(40);
  });
});

describe("public H3 aggregation", () => {
  it("drops singleton cells and never emits the exact reporter coordinate", () => {
    const secretLat = 28.543312345;
    const secretLng = 77.206612345;
    const collection = buildPublicH3Res9GeoJSON(
      [
        { lat: secretLat, lng: secretLng, category: "transient_threat" },
        { lat: secretLat + 0.00004, lng: secretLng + 0.00003, category: "transient_threat" },
        { lat: secretLat - 0.00003, lng: secretLng + 0.00002, category: "infrastructure" },
        { lat: 12.971, lng: 77.641, category: "positive_checkin" },
      ],
      3,
    );
    const blob = JSON.stringify(collection);
    expect(collection.features).toHaveLength(1);
    expect(collection.features[0]?.geometry.type).toBe("Polygon");
    expect(collection.features[0]?.properties.reportCount).toBe(3);
    expect(blob).not.toContain(String(secretLat));
    expect(blob).not.toContain(String(secretLng));
    expect(collection.features[0]?.geometry.coordinates[0]?.length).toBeGreaterThan(3);
  });
});

describe("lighting and crowd weight", () => {
  it("raises lighting and crowd above 70 and leaves 50 even", () => {
    const mixed = params(0.4);
    mixed.lighting = 0.9;
    mixed.crowd = 0.9;
    expect(lightingCrowdWeight(50)).toBe(1);
    expect(lightingCrowdWeight(70)).toBeGreaterThan(1);
    expect(parameterMean(mixed, lightingCrowdWeight(100))).toBeGreaterThan(parameterMean(mixed, 1));
    expect(parameterMean(params(0.4), 1.5)).toBeCloseTo(0.4, 5);
  });
});

describe("seeded night corridors", () => {
  it("includes both cities, 35+ cells, 12+ havens, and 15+ reports", () => {
    expect(CORRIDORS.map((corridor) => corridor.id)).toEqual(["south-delhi", "bengaluru"]);
    const cells = CORRIDORS.flatMap((corridor) => corridor.cells);
    const havens = CORRIDORS.flatMap((corridor) => corridor.havens);
    const reports = CORRIDORS.flatMap((corridor) => corridor.reports);
    expect(cells.length).toBeGreaterThanOrEqual(35);
    expect(havens.filter((haven) => haven.open24x7).length).toBeGreaterThanOrEqual(12);
    expect(reports.length).toBeGreaterThanOrEqual(15);
    expect(new Set(havens.map((haven) => haven.kind)).size).toBeGreaterThanOrEqual(5);
    for (const corridor of CORRIDORS) {
      expect(corridor.fallbackRoutes.fastest.darkStretchM).toBe(250);
      expect(corridor.fallbackRoutes.safest.durationSec - corridor.fallbackRoutes.fastest.durationSec).toBe(210);
      const fastest = scoreRouteSegments(corridor.fallbackRoutes.fastest.segments);
      const safest = scoreRouteSegments(corridor.fallbackRoutes.safest.segments);
      expect(fastest.cvar15).toBeLessThan(0.2);
      expect(fastest.lengthWeightedMean).toBeGreaterThan(fastest.cvar15 + 0.3);
      expect(safest.compositeScore).toBeGreaterThan(fastest.compositeScore + 0.2);
      expect(fastest.confidenceTier).toBe("Limited OSM Data");
      expect(safest.confidenceTier).toBe("High Confidence");
      expect(reports.filter((report) => report.corridorId === corridor.id).every((report) => report.h3Res9 && report.h3Res10)).toBe(true);
    }
  });
});
