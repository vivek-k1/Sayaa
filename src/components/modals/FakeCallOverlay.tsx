"use client";

import { useEffect } from "react";
import { useSayaa } from "@/components/state/SayaaProvider";

export function FakeCallOverlay() {
  const { fakeCall, setFakeCall, settings } = useSayaa();

  useEffect(() => {
    if (!fakeCall) return;
    const ctx = new AudioContext();
    let stopped = false;
    const ring = () => {
      if (stopped) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = 480;
      gain.gain.value = 0.04;
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.35);
      window.setTimeout(() => {
        if (stopped) return;
        const second = ctx.createOscillator();
        const gain2 = ctx.createGain();
        second.frequency.value = 620;
        gain2.gain.value = 0.04;
        second.connect(gain2).connect(ctx.destination);
        second.start();
        second.stop(ctx.currentTime + 0.35);
      }, 400);
    };
    ring();
    const timer = window.setInterval(ring, 2200);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      void ctx.close();
    };
  }, [fakeCall]);

  if (!fakeCall) return null;
  return (
    <section className="call" role="dialog" aria-label="Incoming call">
      <div>
        <p className="muted">mobile</p>
        <h2>{settings.callerName}</h2>
        <p className="muted">Incoming call</p>
      </div>
      <div className="thumb">
        <button className="danger" type="button" onClick={() => setFakeCall(false)}>Decline</button>
        <button className="primary" type="button" onClick={() => setFakeCall(false)}>Accept</button>
      </div>
    </section>
  );
}
