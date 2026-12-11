"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { subscribeTrip, type TripBroadcast } from "@/lib/realtime/channel";
import type { LatLng, LngLat, SafeHaven } from "@/lib/geo/types";

const GuardianMap = dynamic(() => import("@/components/track/GuardianMap"), { ssr: false });

interface LiveTrip {
  status: "live" | "ended" | "missing";
  message?: string;
  corridorLabel?: string;
  geometry?: LngLat[];
  position?: LatLng | null;
  trail?: LngLat[];
  batteryPct?: number | null;
  signal?: string | null;
  deviationM?: number | null;
  callbackNumber?: string | null;
  covertDuress?: boolean;
  clearedAlert?: { at: number; message: string } | null;
  escalation?: {
    covertDuress?: boolean;
    situationBrief: string;
    mode: string;
    model: string;
    latencyMs: number;
    cacheReadInputTokens: number;
    inputTokens: number;
    havens: Array<{ name: string; kind: string; distanceM: number; compass: string; position?: LatLng }>;
    dispatches: Array<{ channel: string; mode: string; status: string; to: string }>;
    cad: { packet: unknown; script: string };
    toolLog: Array<{ name: string; ok: boolean; latencyMs: number; detail: string }>;
  } | null;
  havens?: SafeHaven[];
}

export function GuardianView({ token }: { token: string }) {
  const [trip, setTrip] = useState<LiveTrip | null>(null);
  const [coach, setCoach] = useState<{ headline: string; detail: string } | null>(null);

  useEffect(() => {
    if (!token) return;
    let stop = subscribeTrip(token, (event: TripBroadcast) => {
      const payload = event.payload as LiveTrip;
      if (payload && typeof payload === "object" && "status" in payload) setTrip(payload);
    });
    void fetch(`/api/journey/${token}`)
      .then((response) => response.json())
      .then((payload: LiveTrip) => setTrip(payload))
      .catch(() => setTrip({ status: "missing", message: "Could not reach the trip." }));
    return () => stop();
  }, [token]);

  useEffect(() => {
    if (!token || trip?.status !== "live" || !trip.position) return;
    void fetch("/api/agent/aide", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ moment: "guardian", token, locale: "en" }),
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((payload: { headline?: string; detail?: string } | null) => {
        if (payload?.headline && payload.detail) setCoach({ headline: payload.headline, detail: payload.detail });
      })
      .catch(() => undefined);
  }, [token, trip?.status, trip?.position?.lat, trip?.position?.lng, trip?.covertDuress]);

  if (!trip) return <main className="app"><p style={{ padding: 24 }}>Opening the live link…</p></main>;
  if (trip.status !== "live") {
    return (
      <main className="lock">
        <p className="muted">Sayaa</p>
        <h1>{trip.message ?? "Trip Ended Safely — Live Location Revoked"}</h1>
      </main>
    );
  }

  const escalation = trip.escalation;
  return (
    <main className="app">
      <header className="topbar">
        <div className="brand">Sayaa</div>
        <p style={{ margin: 0 }}>{trip.corridorLabel}</p>
      </header>
      <div className="stage">
        <div className="map-stage">
          <GuardianMap
            geometry={trip.geometry ?? []}
            trail={trip.trail ?? []}
            position={trip.position ?? null}
            havens={trip.havens ?? []}
          />
        </div>
        <section className="sheet" style={{ ["--sheet-h" as string]: "46dvh" }}>
          <div className="sheet-scroll">
            <h1 className="sheet-title">{trip.clearedAlert ? "Traveler is continuing" : escalation?.covertDuress || trip.covertDuress ? "Quiet check-in" : escalation ? "Help requested" : "Live walk"}</h1>
            <p className="mono">Battery {trip.batteryPct == null ? "—" : `${trip.batteryPct}%`} · Signal {trip.signal ?? "—"} · Off line {trip.deviationM == null ? "—" : `${Math.round(trip.deviationM)} m`}</p>
            {coach && !trip.clearedAlert && (
              <>
                <p>{coach.headline}</p>
                <p className="muted">{coach.detail}</p>
              </>
            )}
            {trip.clearedAlert && <p>{trip.clearedAlert.message}</p>}
            {escalation && !trip.clearedAlert && <p>{escalation.situationBrief}</p>}
            {escalation?.havens?.[0] && <p>{escalation.havens[0].name} · {escalation.havens[0].distanceM} m {escalation.havens[0].compass}</p>}
            <div className="thumb">
              {trip.callbackNumber ? <a className="primary" href={`tel:${trip.callbackNumber}`}>Call Traveler</a> : <button className="ghost" type="button" disabled>No callback number shared</button>}
              <a className="danger" href="tel:112">Call 112</a>
            </div>
            {escalation && (
              <>
                <details>
                  <summary>ERSS 2.0 CAD packet</summary>
                  <p>{escalation.cad.script}</p>
                  <pre>{JSON.stringify(escalation.cad.packet, null, 2)}</pre>
                </details>
                <details>
                  <summary>Agent tool log · {escalation.model} · {escalation.latencyMs} ms</summary>
                  <p className="mono">cache_read_input_tokens {escalation.cacheReadInputTokens} · input_tokens {escalation.inputTokens}</p>
                  <ul>
                    {escalation.toolLog.map((entry, index) => (
                      <li key={`${entry.name}-${index}`}>{entry.name} · {entry.ok ? "ok" : "failed"} · {entry.latencyMs} ms</li>
                    ))}
                  </ul>
                </details>
              </>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
