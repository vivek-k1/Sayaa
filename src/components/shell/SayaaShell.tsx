"use client";

import dynamic from "next/dynamic";
import { DemoTelemetryDrawer } from "@/components/demo/DemoTelemetryDrawer";
import { TopBar } from "@/components/chrome/TopBar";
import { FakeCallOverlay } from "@/components/modals/FakeCallOverlay";
import { HowSayaaWorksModal } from "@/components/modals/HowSayaaWorksModal";
import { ReportModal } from "@/components/modals/ReportModal";
import { SettingsDrawer } from "@/components/modals/SettingsDrawer";
import { JourneySheet, PinPad } from "@/components/sheet/JourneySheet";
import { useSayaa } from "@/components/state/SayaaProvider";
import { t } from "@/lib/i18n";

const SayaaMap = dynamic(() => import("@/components/map/SayaaMap"), { ssr: false });

function CovertScreen() {
  const { openSafePin, pinGate, settings } = useSayaa();
  return (
    <section className="covert-screen" role="status">
      <p className="muted">{t(settings.locale, "nav")}</p>
      <h1 style={{ margin: 0, fontSize: 36, letterSpacing: "-0.04em" }}>{t(settings.locale, "paused")}</h1>
      <p>{t(settings.locale, "resumeHint")}</p>
      <button className="primary" type="button" onClick={openSafePin}>{t(settings.locale, "resume")}</button>
      {pinGate && <PinPad />}
    </section>
  );
}

export function SayaaShell() {
  const { phase, status } = useSayaa();
  if (phase === "COVERT_ESCALATED") {
    return (
      <div className="app">
        <CovertScreen />
        <p className="sr-only" aria-live="polite">{phase}. {status}</p>
      </div>
    );
  }
  return (
    <div className="app">
      <TopBar />
      <div className="stage">
        <div className="map-stage">
          <SayaaMap />
        </div>
        <JourneySheet />
        <DemoTelemetryDrawer />
        <ReportModal />
        <SettingsDrawer />
        <HowSayaaWorksModal />
        <FakeCallOverlay />
      </div>
      <p className="sr-only" aria-live="polite">{phase}. {status}</p>
    </div>
  );
}
