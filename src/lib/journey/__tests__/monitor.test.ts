import { describe, expect, it } from "vitest";
import type { LngLat } from "../../geo/types";
import { JourneyMonitor, MONITOR_LIMITS } from "../monitor";

const route: LngLat[] = [
  [77.2, 28.55],
  [77.21, 28.55],
];

describe("JourneyMonitor interval", () => {
  it("asks for a check-in after 10 minutes on the line", () => {
    const monitor = new JourneyMonitor();
    monitor.setPhase("MONITORING");
    const first = monitor.ingest({ lat: 28.55, lng: 77.2, accuracyM: 5, timestampMs: 1_000 }, route, 80);
    expect(first.type).toBe("on_route");
    const later = monitor.ingest(
      { lat: 28.55, lng: 77.205, accuracyM: 5, timestampMs: 1_000 + MONITOR_LIMITS.intervalMs + 1 },
      route,
      80,
    );
    expect(later.type).toBe("check_in");
    if (later.type === "check_in") expect(later.reason).toBe("interval");
  });
});
