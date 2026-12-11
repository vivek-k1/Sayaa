import { runEscalation } from "../ai/escalate-agent";
import { getStore } from "../geo/store";

const globalSweep = globalThis as typeof globalThis & { __sayaaSweep?: boolean };

async function sweep(): Promise<void> {
  const store = getStore();
  const due = store.claimDueLapses();
  const origin = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || "http://localhost:3000";
  for (const trip of due) {
    if (!trip.position) continue;
    try {
      const escalation = await runEscalation({
        token: trip.token,
        corridorId: trip.corridorId,
        lat: trip.position.lat,
        lng: trip.position.lng,
        accuracyM: trip.accuracyM ?? 30,
        batteryPct: trip.batteryPct,
        signal: trip.signal,
        covertDuress: false,
        reason: "No heartbeat for 90 seconds.",
        guardianNumbers: trip.guardianNumbers,
        trackUrl: `${origin}/track/${trip.token}`,
      });
      store.setEscalation(trip.token, escalation, false);
    } catch {
      store.releaseLapseClaim(trip.token);
    }
  }
}

/** Background dead-man. Guardian page reads never send the alert. */
export function startLapseSweeper(): void {
  if (globalSweep.__sayaaSweep) return;
  globalSweep.__sayaaSweep = true;
  const timer = setInterval(() => {
    void sweep();
  }, 20_000);
  timer.unref?.();
}
