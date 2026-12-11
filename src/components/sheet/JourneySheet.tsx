"use client";

import { useEffect, useRef, useState } from "react";
import { useSayaa } from "@/components/state/SayaaProvider";
import { formatMeters, formatMinutes, formatScore100, formatClock } from "@/lib/format";
import { sourceLabel, t } from "@/lib/i18n";
import type { ScoredRoute } from "@/lib/geo/types";

const SNAPS = ["34dvh", "52dvh", "86dvh"];

function confidenceClass(tier: string): string {
  if (tier === "High Confidence") return "confidence high";
  if (tier === "Moderate") return "confidence mid";
  return "confidence low";
}

export function PinPad() {
  const { pinBuffer, pinError, pinLeft, pressPin, pinGate, settings } = useSayaa();
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "clear", "0"];
  return (
    <div>
      <p className="muted">{pinGate === "arm" ? `${t(settings.locale, "confirm")} ${pinLeft}s` : t(settings.locale, "enterCode")}</p>
      <p className="mono" aria-live="polite">{pinBuffer.padEnd(4, "·")}</p>
      {pinError && <p>{pinError}</p>}
      <div className="keypad">
        {keys.map((key) => (
          <button key={key} className="key" type="button" onClick={() => pressPin(key === "clear" ? "clear" : key)}>
            {key === "clear" ? t(settings.locale, "clear") : key}
          </button>
        ))}
      </div>
    </div>
  );
}

function HoldBar() {
  const { armHold, settings } = useSayaa();
  const progress = useRef(0);
  const frame = useRef<number | null>(null);
  const [width, setWidth] = useState(0);

  const start = () => {
    const began = performance.now();
    const tick = (now: number) => {
      progress.current = Math.min(1, (now - began) / 700);
      setWidth(progress.current);
      if (progress.current < 1) frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  };
  const release = () => {
    if (frame.current != null) cancelAnimationFrame(frame.current);
    if (progress.current >= 1) armHold();
    progress.current = 0;
    setWidth(0);
  };

  return (
    <button className="hold" type="button" onPointerDown={start} onPointerUp={release} onPointerLeave={release} onContextMenu={(event) => event.preventDefault()}>
      <span className="hold-fill" style={{ width: `${width * 100}%` }} />
      <span>{t(settings.locale, "hold")}</span>
    </button>
  );
}

function AideLine() {
  const { aide, requestAide, setSettingsOpen, settings, phase } = useSayaa();
  if (!aide && phase !== "MONITORING") return null;
  return (
    <div>
      {aide && <p>{aide.headline}</p>}
      {aide && <p className="muted">{aide.detail}</p>}
      {aide?.action === "add_guardian" && phase === "IDLE" && (
        <button className="ghost" type="button" onClick={() => setSettingsOpen(true)}>{t(settings.locale, "addGuardian")}</button>
      )}
      {phase === "MONITORING" && (
        <button className="ghost" type="button" onClick={() => requestAide("walking")}>{t(settings.locale, "guidance")}</button>
      )}
    </div>
  );
}

function RouteCard({ route }: { route: ScoredRoute }) {
  const { brief, selectedRouteId, selectRoute, startWalk, settings } = useSayaa();
  const [open, setOpen] = useState(false);
  const rationale = route.id === "fastest" ? brief?.fastestRationale : brief?.safestRationale;
  return (
    <article className={selectedRouteId === route.id ? "route-card selected" : "route-card"}>
      <div className="kicker">
        <h3 style={{ margin: 0 }}>{route.label}</h3>
        <span className={confidenceClass(route.score.confidenceTier)}>{route.score.confidenceTier}</span>
      </div>
      <p className="mono">{formatMinutes(route.durationSec)} · {formatMeters(route.distanceM)}</p>
      <p className="muted">{sourceLabel(settings.locale, route.source)}</p>
      <p>{rationale}</p>
      <p className="muted">{route.cues.join(" · ")}</p>
      <button className="why" type="button" onClick={() => { selectRoute(route.id); setOpen((value) => !value); }}>
        {open ? t(settings.locale, "hideNumbers") : t(settings.locale, "why")}
      </button>
      {open && (
        <div>
          <p className="mono">{t(settings.locale, "meanTail")} {formatScore100(route.score.lengthWeightedMean)} · {formatScore100(route.score.cvar15)}. {t(settings.locale, "higherSafer")}</p>
          <ul>
            {(brief?.factorHighlights ?? []).map((item) => (
              <li key={item.factor}><strong>{item.factor}.</strong> {item.note}</li>
            ))}
          </ul>
          {route.darkStretchM > 0 && <p>Unlit stretch about {route.darkStretchM} m.</p>}
        </div>
      )}
      <button className="primary" type="button" onClick={() => void startWalk(route.id)}>{t(settings.locale, "startWalk")}</button>
    </article>
  );
}

export function JourneySheet() {
  const {
    phase, routes, brief, status, batteryPct, signal, deviationM, gpsNote, checkLeft, pinGate,
    overt, endWalk, openSafePin, needHelp, setReportOpen, setFakeCall, settings, reload,
  } = useSayaa();
  const [snap, setSnap] = useState(0);
  const [sirenOn, setSirenOn] = useState(false);
  const dragY = useRef<number | null>(null);
  const locale = settings.locale;

  return (
    <section className="sheet" style={{ ["--sheet-h" as string]: SNAPS[snap] }} aria-label="Journey">
      <button
        className="handle"
        type="button"
        aria-label="Cycle sheet height"
        onPointerDown={(event) => {
          dragY.current = event.clientY;
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerUp={(event) => {
          if (dragY.current == null) return;
          const dy = event.clientY - dragY.current;
          dragY.current = null;
          if (dy > 36) setSnap((value) => Math.max(0, value - 1));
          else if (dy < -36) setSnap((value) => Math.min(SNAPS.length - 1, value + 1));
          else setSnap((value) => (value + 1) % SNAPS.length);
        }}
      >
        <span />
      </button>
      <div className="sheet-scroll">
        {phase === "ROUTING" && <p>{status}</p>}
        {phase === "IDLE" && routes.length === 0 && (
          <>
            <p>{status}</p>
            <button className="primary" type="button" onClick={reload}>{t(locale, "retry")}</button>
          </>
        )}
        {(phase === "IDLE" || phase === "ROUTING") && routes.length > 0 && (
          <>
            <h2 className="sheet-title">{routes.length > 1 ? t(locale, "twoWays") : t(locale, "oneWay")}</h2>
            {brief && <p>{brief.tradeoff}</p>}
            <AideLine />
            {routes.slice(0, 2).map((route) => <RouteCard key={route.id} route={route} />)}
          </>
        )}

        {phase === "MONITORING" && (
          <>
            <h2 className="sheet-title">{t(locale, "onWalk")}</h2>
            <AideLine />
            <p className="mono">{gpsNote}{deviationM != null ? ` · ${Math.round(deviationM)} m off line` : ""}</p>
            <p className="mono">Battery {batteryPct == null ? "—" : `${batteryPct}%`} · Signal {signal}</p>
            <button className="ghost" type="button" onClick={() => setReportOpen(true)}>{t(locale, "report")}</button>
            <button className="ghost" type="button" onClick={() => void endWalk()}>{t(locale, "endTrip")}</button>
            <div className="thumb">
              <HoldBar />
              <button className="ghost" type="button" onClick={() => setFakeCall(true)}>{t(locale, "fakeCall")}</button>
            </div>
            {pinGate && <PinPad />}
          </>
        )}

        {phase === "CHECK_IN" && (
          <>
            <h2 className="sheet-title">{t(locale, "checkIn")}</h2>
            <AideLine />
            <p className="muted">{status}</p>
            <p className="timer mono" aria-live="assertive">{formatClock(checkLeft)}</p>
            <div className="thumb">
              <button className="primary" type="button" onClick={openSafePin}>{t(locale, "imSafe")}</button>
              <button className="danger" type="button" onClick={needHelp}>{t(locale, "needHelp")}</button>
            </div>
            {pinGate && <PinPad />}
          </>
        )}

        {phase === "ESCALATED" && overt && (
          <>
            <h2 className="sheet-title">{t(locale, "helpMoving")}</h2>
            <p>{overt.situationBrief}</p>
            <p className="muted">{overt.dispatches.length} {t(locale, "guardiansUpdated")}</p>
            {overt.havens[0] && (
              <p>{overt.havens[0].name} · {overt.havens[0].distanceM} m {overt.havens[0].compass}</p>
            )}
            <a className="danger" href="tel:112" style={{ display: "flex", alignItems: "center", justifyContent: "center", textDecoration: "none" }}>{t(locale, "call112")}</a>
            <button className="ghost" type="button" onClick={() => setSirenOn((value) => !value)} aria-pressed={sirenOn}>
              {sirenOn ? t(locale, "sirenOn") : t(locale, "sirenOff")}
            </button>
            {sirenOn && <Siren />}
            <button className="primary" type="button" onClick={openSafePin}>{t(locale, "cancelAlert")}</button>
            {pinGate && <PinPad />}
          </>
        )}
      </div>
    </section>
  );
}

function Siren() {
  useEffect(() => {
    const ctx = new AudioContext();
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = "square";
    oscillator.frequency.value = 740;
    gain.gain.value = 0.03;
    oscillator.connect(gain).connect(ctx.destination);
    oscillator.start();
    const timer = window.setInterval(() => {
      oscillator.frequency.value = oscillator.frequency.value > 800 ? 620 : 880;
    }, 280);
    return () => {
      window.clearInterval(timer);
      oscillator.stop();
      void ctx.close();
    };
  }, []);
  return <span className="sr-only">Deterrent tone playing</span>;
}
