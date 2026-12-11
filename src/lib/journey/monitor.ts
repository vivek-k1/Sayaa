import distance from "@turf/distance";
import { lineString, point } from "@turf/helpers";
import nearestPointOnLine from "@turf/nearest-point-on-line";
import pointToLineDistance from "@turf/point-to-line-distance";
import type { JourneyPhase, LngLat } from "../geo/types";

export interface MonitorFix {
  lat: number;
  lng: number;
  accuracyM: number;
  timestampMs: number;
}

export type MonitorEvent =
  | { type: "ignored"; reason: "accuracy" | "locked" | "no-route" }
  | { type: "on_route"; deviationM: number; snapped: LngLat }
  | { type: "off_route"; deviationM: number; snapped: LngLat; sustained: boolean }
  | { type: "check_in"; reason: "deviation" | "immobility" | "interval"; deviationM: number; snapped: LngLat };

const ACCURACY_MAX_M = 35;
const DEVIATION_M = 55;
const SUSTAIN_MS = 20_000;
const CONSECUTIVE_TICKS = 3;
const IMMOBILITY_MS = 120_000;
const INTERVAL_MS = 10 * 60 * 1000;
const LOW_HEX_SCORE = 45;
const MOVE_RESET_M = 8;

function snap(route: LngLat[], fix: MonitorFix): { deviationM: number; snapped: LngLat } {
  const line = lineString(route);
  const here = point([fix.lng, fix.lat]);
  const deviationM = pointToLineDistance(here, line, { units: "meters" });
  const nearest = nearestPointOnLine(line, here, { units: "meters" });
  const coords = nearest.geometry.coordinates;
  return { deviationM, snapped: [coords[0] ?? fix.lng, coords[1] ?? fix.lat] };
}

/**
 * Cross-track monitor. Fixes worse than 35 m are ignored.
 * Off-route is > 55 m for 20 s or 3 ticks. Immobility is 120 s inside a hex under 45.
 * A quiet check-in also fires after 10 minutes on the line.
 */
export class JourneyMonitor {
  phase: JourneyPhase = "IDLE";
  private offSince: number | null = null;
  private offTicks = 0;
  private stillSince: number | null = null;
  private last: { lat: number; lng: number } | null = null;
  private intervalAnchor: number | null = null;

  setPhase(phase: JourneyPhase): void {
    this.phase = phase;
    if (phase === "IDLE" || phase === "MONITORING") {
      this.offSince = null;
      this.offTicks = 0;
      this.stillSince = null;
      this.last = null;
      this.intervalAnchor = null;
    }
  }

  /** Demo: the next ingest should see a long stationary interval. */
  armImmobility(fix: MonitorFix): void {
    this.last = { lat: fix.lat, lng: fix.lng };
    this.stillSince = fix.timestampMs - IMMOBILITY_MS - 1000;
  }

  ingest(fix: MonitorFix, route: LngLat[], hexScore100: number): MonitorEvent {
    if (this.phase === "ESCALATED" || this.phase === "COVERT_ESCALATED" || this.phase === "CHECK_IN") {
      return { type: "ignored", reason: "locked" };
    }
    if (fix.accuracyM > ACCURACY_MAX_M) return { type: "ignored", reason: "accuracy" };
    if (route.length < 2) return { type: "ignored", reason: "no-route" };

    if (!this.last) {
      this.stillSince = fix.timestampMs;
    } else {
      const moved = distance(point([this.last.lng, this.last.lat]), point([fix.lng, fix.lat]), { units: "meters" });
      if (moved > MOVE_RESET_M) this.stillSince = fix.timestampMs;
    }
    this.last = { lat: fix.lat, lng: fix.lng };

    const { deviationM, snapped } = snap(route, fix);
    const stillFor = fix.timestampMs - (this.stillSince ?? fix.timestampMs);
    if (this.phase === "MONITORING" && stillFor >= IMMOBILITY_MS && hexScore100 < LOW_HEX_SCORE) {
      this.phase = "CHECK_IN";
      return { type: "check_in", reason: "immobility", deviationM, snapped };
    }

    if (deviationM > DEVIATION_M) {
      this.offTicks += 1;
      if (this.offSince == null) this.offSince = fix.timestampMs;
      const sustained = this.offTicks >= CONSECUTIVE_TICKS || fix.timestampMs - this.offSince >= SUSTAIN_MS;
      if (sustained && this.phase === "MONITORING") {
        this.phase = "CHECK_IN";
        return { type: "check_in", reason: "deviation", deviationM, snapped };
      }
      return { type: "off_route", deviationM, snapped, sustained };
    }

    this.offTicks = 0;
    this.offSince = null;
    if (this.phase === "MONITORING") {
      if (this.intervalAnchor == null) this.intervalAnchor = fix.timestampMs;
      else if (fix.timestampMs - this.intervalAnchor >= INTERVAL_MS) {
        this.phase = "CHECK_IN";
        this.intervalAnchor = fix.timestampMs;
        return { type: "check_in", reason: "interval", deviationM, snapped };
      }
    }
    return { type: "on_route", deviationM, snapped };
  }
}

export const MONITOR_LIMITS = {
  accuracyMaxM: ACCURACY_MAX_M,
  deviationM: DEVIATION_M,
  sustainMs: SUSTAIN_MS,
  consecutiveTicks: CONSECUTIVE_TICKS,
  immobilityMs: IMMOBILITY_MS,
  intervalMs: INTERVAL_MS,
  lowHexScore: LOW_HEX_SCORE,
};
