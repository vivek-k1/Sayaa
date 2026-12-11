import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SafetyStore, type EscalationSnapshot } from "../store";

const dirs: string[] = [];

function tempStore(): SafetyStore {
  const dir = mkdtempSync(join(tmpdir(), "sayaa-"));
  dirs.push(dir);
  return new SafetyStore({ dir, persist: true });
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const escalation = {
  at: 1,
  covertDuress: true,
  mode: "local-fallback",
  model: "deterministic",
  latencyMs: 1,
  cacheReadInputTokens: 0,
  inputTokens: 0,
  reason: "test",
  situationBrief: "Quiet check-in",
  havens: [],
  dispatches: [],
  cad: { packet: {}, script: "" },
  toolLog: [],
  trackUrl: "http://localhost/track/x",
} as unknown as EscalationSnapshot;

describe("SafetyStore", () => {
  it("reloads a live trip after a new process and drops coordinates when the trip ends", async () => {
    const first = tempStore();
    const trip = first.startTrip({
      corridorId: "south-delhi",
      routeId: "safest",
      geometry: [[77.2, 28.55], [77.21, 28.56]],
      position: { lat: 28.55, lng: 77.2 },
      callbackNumber: null,
      guardianNumbers: [],
      guardianContacts: [{ name: "Asha", phone: "+919800000000" }],
    });
    await first.flushed();
    const second = new SafetyStore({ dir: dirs[0], persist: true });
    const restored = second.getTrip(trip.token);
    expect(restored?.position).toEqual({ lat: 28.55, lng: 77.2 });
    expect(restored?.guardianContacts[0]?.name).toBe("Asha");
    second.endTrip(trip.token);
    await second.flushed();
    const third = new SafetyStore({ dir: dirs[0], persist: true });
    const ended = third.getTrip(trip.token);
    expect(ended?.revoked).toBe(true);
    expect(ended?.position).toBeNull();
    expect(ended?.geometry).toEqual([]);
  });

  it("keeps an active alert until the traveler clears it", () => {
    const store = tempStore();
    const trip = store.startTrip({
      corridorId: "south-delhi",
      routeId: "safest",
      geometry: [[77.2, 28.55], [77.21, 28.56]],
      position: { lat: 28.55, lng: 77.2 },
      callbackNumber: null,
      guardianNumbers: ["+919800000000"],
    });
    store.setEscalation(trip.token, escalation, true);
    store.heartbeat({
      token: trip.token,
      lat: 28.55,
      lng: 77.2,
      accuracyM: 8,
      batteryPct: 80,
      signal: "good",
      deviationM: 0,
      phase: "MONITORING",
    });
    expect(store.getTrip(trip.token)?.phase).toBe("COVERT_ESCALATED");
    expect(store.getTrip(trip.token)?.covertDuress).toBe(true);
    const cleared = store.clearAlert(trip.token);
    expect(cleared?.phase).toBe("MONITORING");
    expect(cleared?.covertDuress).toBe(false);
    expect(cleared?.clearedAlert?.message).toContain("continuing");
    expect(cleared?.escalation?.reason).toBe("test");
  });
});
