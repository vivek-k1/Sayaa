"use client";

import { useSayaa } from "@/components/state/SayaaProvider";
import { demoEnabled } from "@/lib/demo";

export function DemoTelemetryDrawer() {
  const { demoOpen, setDemoOpen, brief, overt, toolLatencyMs, phase, token, preparedOnly, usePreparedCorridor, startSim, injectDeviation, injectImmobility, injectBattery, injectPhrase, injectDuress, openGuardian } = useSayaa();
  if (!demoEnabled() || !demoOpen) return null;
  const model = overt?.model ?? brief?.model ?? "—";
  const haiku = model.includes("haiku") ? "Haiku 5.5" : null;
  const sonnet = model.includes("sonnet") || brief?.mode === "claude" ? "Sonnet 5.5" : "local fallback";
  return (
    <aside className="demo" aria-label="Demo telemetry">
      <div className="kicker">
        <strong>Demo</strong>
        <button className="ghost" type="button" onClick={() => setDemoOpen(false)}>Hide</button>
      </div>
      <p className="mono">cache_read_input_tokens {brief?.cacheReadInputTokens ?? overt?.cacheReadInputTokens ?? 0}</p>
      <p className="mono">input_tokens {brief?.inputTokens ?? overt?.inputTokens ?? 0}</p>
      <p className="mono">Routing {haiku ? `${haiku} + ` : ""}{sonnet}</p>
      <p className="mono">toolRunner {toolLatencyMs == null ? "—" : `${toolLatencyMs} ms`}</p>
      <p className="muted">{phase}{token ? ` · ${token.slice(0, 8)}` : ""}</p>
      <button type="button" onClick={() => usePreparedCorridor(!preparedOnly)}>{preparedOnly ? "Use live streets" : "Use prepared night corridor"}</button>
      <button type="button" onClick={startSim}>Start Simulated Walk</button>
      <button type="button" onClick={injectDeviation}>Inject 120m Deviation into Dark Alley</button>
      <button type="button" onClick={injectImmobility}>Simulate Immobility in Low-Score Hex</button>
      <button type="button" onClick={injectBattery}>Simulate Low Battery (8%)</button>
      <button type="button" onClick={injectPhrase}>Simulate Covert Voice Phrase</button>
      <button type="button" onClick={injectDuress}>Test Duress PIN (9999)</button>
      <button type="button" onClick={openGuardian}>Open Live Guardian Tab</button>
    </aside>
  );
}
