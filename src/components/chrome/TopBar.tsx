"use client";

import { useSayaa } from "@/components/state/SayaaProvider";
import type { CorridorId } from "@/lib/geo/types";

export function TopBar() {
  const { corridorId, corridorLabel, setCorridor, showHeat, setShowHeat, voiceStatus, toggleVoice, setHowOpen, setSettingsOpen, phase } = useSayaa();
  const locked = phase !== "IDLE" && phase !== "ROUTING";
  const voiceLabel = voiceStatus === "listening-deepgram" ? "Voice Guard · Deepgram" : voiceStatus === "listening-webspeech" ? "Voice Guard · Speech" : voiceStatus === "error" ? "Voice Guard unavailable" : "Voice Guard off";

  return (
    <header className="topbar">
      <div className="brand">Sayaa</div>
      <div className="cluster">
        <label className="sr-only" htmlFor="corridor">Corridor</label>
        <select
          id="corridor"
          className="select"
          value={corridorId}
          disabled={locked}
          onChange={(event) => setCorridor(event.target.value as CorridorId)}
        >
          <option value="south-delhi">Hauz Khas Metro → Safdarjung Enclave · 11:15 PM</option>
          <option value="bengaluru">Indiranagar 100ft Rd → Domlur · 11:30 PM</option>
        </select>
        <button className={showHeat ? "pill on" : "pill"} type="button" onClick={() => setShowHeat(!showHeat)} aria-pressed={showHeat}>
          Safety Layer
        </button>
        <button className={voiceStatus.startsWith("listening") ? "pill on" : "pill"} type="button" onClick={toggleVoice}>
          <span className={voiceStatus.startsWith("listening") ? "dot live" : "dot"} />
          {voiceLabel}
        </button>
        <button className="text-btn" type="button" onClick={() => setHowOpen(true)}>How Sayaa Works</button>
        <button className="text-btn" type="button" onClick={() => setSettingsOpen(true)}>Settings</button>
      </div>
      <span className="sr-only">{corridorLabel}</span>
    </header>
  );
}
