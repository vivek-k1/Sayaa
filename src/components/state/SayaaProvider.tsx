"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import distance from "@turf/distance";
import { point } from "@turf/helpers";
import { demoEnabled } from "@/lib/demo";
import { destinationPoint } from "@/lib/geo/bearing";
import { JourneyMonitor } from "@/lib/journey/monitor";
import { pointInRing } from "@/lib/geo/point-in-ring";
import { guardianPhones, sanitizeContacts, type GuardianContact } from "@/lib/guardians";
import { t, type Locale } from "@/lib/i18n";
import { broadcastTrip } from "@/lib/realtime/channel";
import type { CorridorId, HeatCollection, JourneyPhase, LatLng, LngLat, SafeHaven, ScoredRoute } from "@/lib/geo/types";
import { VoiceGuard, type VoiceStatus } from "@/lib/voice/listener";
import { matchTranscript } from "@/lib/voice/match";

export interface BriefView {
  mode: "claude" | "local-fallback";
  model: string;
  safestRationale: string;
  fastestRationale: string;
  tradeoff: string;
  factorHighlights: Array<{ factor: string; note: string }>;
  cacheReadInputTokens: number;
  inputTokens: number;
}

export interface AideView {
  headline: string;
  detail: string;
  action: "none" | "add_guardian" | "open_haven" | "stay_on_route" | "check_in";
  havenName: string | null;
  mode: string;
  model: string;
}

export interface OvertView {
  situationBrief: string;
  havens: Array<{ name: string; kind: string; distanceM: number; compass: string; note?: string }>;
  dispatches: Array<{ channel: string; mode: string; status: string; to: string }>;
  cad: { packet: unknown; script: string } | null;
  mode: string;
  model: string;
  latencyMs: number;
  cacheReadInputTokens: number;
  inputTokens: number;
}

export interface Settings {
  safetyPin: string;
  duressPin: string;
  covertPhrase: string;
  callerName: string;
  callbackNumber: string;
  guardians: GuardianContact[];
  riskPreference: number;
  locale: Locale;
}

interface HeatResponse {
  heat: HeatCollection;
  havens: SafeHaven[];
  origin: LatLng;
  destination: LatLng;
  darkPoint: LatLng;
  label: string;
}

interface SayaaValue {
  corridorId: CorridorId;
  corridorLabel: string;
  phase: JourneyPhase;
  routes: ScoredRoute[];
  brief: BriefView | null;
  heat: HeatCollection | null;
  havens: SafeHaven[];
  showHeat: boolean;
  selectedRouteId: "safest" | "fastest";
  position: LatLng | null;
  trail: LngLat[];
  deviationTrail: LngLat[];
  deviationM: number | null;
  batteryPct: number | null;
  signal: string;
  gpsNote: string;
  token: string | null;
  checkLeft: number;
  pinGate: "arm" | "safe" | "resume" | null;
  pinLeft: number;
  pinBuffer: string;
  pinError: string;
  voiceStatus: VoiceStatus;
  settings: Settings;
  overt: OvertView | null;
  selectedHaven: SafeHaven | null;
  demoOpen: boolean;
  reportOpen: boolean;
  settingsOpen: boolean;
  howOpen: boolean;
  fakeCall: boolean;
  simOn: boolean;
  status: string;
  preparedOnly: boolean;
  aide: AideView | null;
  toolLatencyMs: number | null;
  requestAide: (moment: "depart" | "walking" | "check_in", reason?: string) => void;
  setCorridor: (id: CorridorId) => void;
  setShowHeat: (value: boolean) => void;
  selectRoute: (id: "safest" | "fastest") => void;
  startWalk: (id?: "safest" | "fastest") => Promise<void>;
  endWalk: () => Promise<void>;
  armHold: () => void;
  openSafePin: () => void;
  needHelp: () => void;
  pressPin: (key: string) => void;
  updateSettings: (patch: Partial<Settings>) => void;
  setSelectedHaven: (haven: SafeHaven | null) => void;
  setReportOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  setHowOpen: (open: boolean) => void;
  setFakeCall: (open: boolean) => void;
  setDemoOpen: (open: boolean) => void;
  toggleVoice: () => void;
  reload: () => void;
  refreshHeat: () => Promise<void>;
  usePreparedCorridor: (on: boolean) => void;
  startSim: () => void;
  injectDeviation: () => void;
  injectImmobility: () => void;
  injectBattery: () => void;
  injectPhrase: () => void;
  injectDuress: () => void;
  openGuardian: () => void;
}

const SayaaContext = createContext<SayaaValue | null>(null);

const DEFAULT_SETTINGS: Settings = {
  safetyPin: "1234",
  duressPin: "9999",
  covertPhrase: "I left the blue keys at reception",
  callerName: "Mom",
  callbackNumber: "",
  guardians: [],
  riskPreference: 70,
  locale: "en",
};

function readDeviceSettings(): Partial<Settings> {
  if (typeof window === "undefined") return {};
  try {
    const locale = window.localStorage.getItem("sayaa.locale");
    const preference = window.localStorage.getItem("sayaa.preference");
    const callback = window.localStorage.getItem("sayaa.callback");
    const contacts = sanitizeContacts(JSON.parse(window.localStorage.getItem("sayaa.contacts.v1") ?? "null"));
    return {
      locale: locale === "hi" ? "hi" : "en",
      riskPreference: preference == null ? 70 : Number(preference),
      callbackNumber: callback ?? "",
      guardians: contacts,
    };
  } catch {
    return {};
  }
}

function writeDeviceSettings(settings: Settings): void {
  window.localStorage.setItem("sayaa.contacts.v1", JSON.stringify(settings.guardians));
  window.localStorage.setItem("sayaa.locale", settings.locale);
  window.localStorage.setItem("sayaa.preference", String(settings.riskPreference));
  window.localStorage.setItem("sayaa.callback", settings.callbackNumber);
}

function hexScoreAt(position: LatLng, heat: HeatCollection | null): number {
  if (!heat) return 70;
  const pt: LngLat = [position.lng, position.lat];
  for (const feature of heat.features) {
    const ring = feature.geometry.coordinates[0];
    if (ring && pointInRing(pt, ring)) return feature.properties.score100;
  }
  return 70;
}

function advance(line: LngLat[], cursorM: number, stepM: number): { cursor: number; point: LatLng; done: boolean } {
  let remaining = cursorM + stepM;
  for (let index = 1; index < line.length; index += 1) {
    const start = line[index - 1];
    const end = line[index];
    if (!start || !end) continue;
    const segment = distance(point(start), point(end), { units: "meters" });
    if (remaining <= segment) {
      const t = segment === 0 ? 0 : remaining / segment;
      return {
        cursor: cursorM + stepM,
        done: false,
        point: { lng: start[0] + (end[0] - start[0]) * t, lat: start[1] + (end[1] - start[1]) * t },
      };
    }
    remaining -= segment;
  }
  const last = line[line.length - 1] ?? [0, 0];
  return { cursor: cursorM + stepM, done: true, point: { lng: last[0], lat: last[1] } };
}

export function SayaaProvider({ children }: { children: ReactNode }) {
  const [corridorId, setCorridorId] = useState<CorridorId>("south-delhi");
  const [corridorLabel, setCorridorLabel] = useState("Hauz Khas Metro → Safdarjung Enclave · 11:15 PM");
  const [phase, setPhase] = useState<JourneyPhase>("ROUTING");
  const [routes, setRoutes] = useState<ScoredRoute[]>([]);
  const [brief, setBrief] = useState<BriefView | null>(null);
  const [heat, setHeat] = useState<HeatCollection | null>(null);
  const [havens, setHavens] = useState<SafeHaven[]>([]);
  const [showHeat, setShowHeat] = useState(true);
  const [selectedRouteId, setSelectedRouteId] = useState<"safest" | "fastest">("safest");
  const [position, setPosition] = useState<LatLng | null>(null);
  const [trail, setTrail] = useState<LngLat[]>([]);
  const [deviationTrail, setDeviationTrail] = useState<LngLat[]>([]);
  const [deviationM, setDeviationM] = useState<number | null>(null);
  const [batteryPct, setBatteryPct] = useState<number | null>(null);
  const [signal, setSignal] = useState("—");
  const [gpsNote, setGpsNote] = useState("Waiting for a walk");
  const [token, setToken] = useState<string | null>(null);
  const [checkLeft, setCheckLeft] = useState(45);
  const [pinGate, setPinGate] = useState<SayaaValue["pinGate"]>(null);
  const [pinLeft, setPinLeft] = useState(10);
  const [pinBuffer, setPinBuffer] = useState("");
  const [pinError, setPinError] = useState("");
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus>("off");
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [overt, setOvert] = useState<OvertView | null>(null);
  const [selectedHaven, setSelectedHaven] = useState<SafeHaven | null>(null);
  const [demoOpen, setDemoOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [howOpen, setHowOpen] = useState(false);
  const [fakeCall, setFakeCall] = useState(false);
  const [simOn, setSimOn] = useState(false);
  const [status, setStatus] = useState("Scoring both corridors");
  const [toolLatencyMs, setToolLatencyMs] = useState<number | null>(null);
  const [origin, setOrigin] = useState<LatLng | null>(null);
  const [darkPoint, setDarkPoint] = useState<LatLng | null>(null);
  const [loadKey, setLoadKey] = useState(0);
  const [preparedOnly, setPreparedOnly] = useState(false);
  const [aide, setAide] = useState<AideView | null>(null);
  const [hydrated, setHydrated] = useState(false);

  const monitorRef = useRef(new JourneyMonitor());
  const phaseRef = useRef(phase);
  const tokenRef = useRef(token);
  const positionRef = useRef(position);
  const routesRef = useRef(routes);
  const selectedRef = useRef(selectedRouteId);
  const heatRef = useRef(heat);
  const settingsRef = useRef(settings);
  const batteryRef = useRef(batteryPct);
  const signalRef = useRef(signal);
  const deviationRef = useRef(deviationM);
  const pinGateRef = useRef(pinGate);
  const escalating = useRef(false);
  const checkFired = useRef(false);
  const voiceRef = useRef<VoiceGuard | null>(null);
  const lastVoice = useRef("");
  const simCursor = useRef(0);
  const simTimer = useRef<number | null>(null);
  const originRef = useRef(origin);
  const darkRef = useRef(darkPoint);
  const preparedRef = useRef(false);

  useEffect(() => { phaseRef.current = phase; }, [phase]);
  useEffect(() => { tokenRef.current = token; }, [token]);
  useEffect(() => { positionRef.current = position; }, [position]);
  useEffect(() => { routesRef.current = routes; }, [routes]);
  useEffect(() => { selectedRef.current = selectedRouteId; }, [selectedRouteId]);
  useEffect(() => { heatRef.current = heat; }, [heat]);
  useEffect(() => { settingsRef.current = settings; }, [settings]);
  useEffect(() => { batteryRef.current = batteryPct; }, [batteryPct]);
  useEffect(() => { signalRef.current = signal; }, [signal]);
  useEffect(() => { deviationRef.current = deviationM; }, [deviationM]);
  useEffect(() => { pinGateRef.current = pinGate; }, [pinGate]);
  useEffect(() => { originRef.current = origin; }, [origin]);
  useEffect(() => { darkRef.current = darkPoint; }, [darkPoint]);

  const postAide = useCallback((moment: "depart" | "walking" | "check_in", reason = "") => {
    const here = positionRef.current ?? originRef.current;
    if (!here) return;
    const route = routesRef.current.find((item) => item.id === selectedRef.current) ?? routesRef.current[0];
    const guardians = settingsRef.current.guardians.filter((item) => item.phone.trim());
    void fetch("/api/agent/aide", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        moment,
        locale: settingsRef.current.locale,
        corridorId,
        lat: here.lat,
        lng: here.lng,
        deviationM: deviationRef.current,
        guardianCount: guardians.length,
        hasCallback: Boolean(settingsRef.current.callbackNumber.trim()),
        reason,
        route: route
          ? {
              label: route.label,
              durationSec: route.durationSec,
              distanceM: route.distanceM,
              darkStretchM: route.darkStretchM,
              confidence: route.score.confidenceTier,
              mean: route.score.lengthWeightedMean,
              cvar15: route.score.cvar15,
              source: route.source,
            }
          : null,
      }),
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((payload: AideView | null) => {
        if (payload?.headline) setAide(payload);
      })
      .catch(() => undefined);
  }, [corridorId]);
  const postAideRef = useRef(postAide);
  useEffect(() => { postAideRef.current = postAide; }, [postAide]);

  const applyFix = useCallback((fix: { lat: number; lng: number; accuracyM: number; timestampMs: number }, forceScore?: number) => {
    setPosition({ lat: fix.lat, lng: fix.lng });
    if (monitorRef.current.phase !== "MONITORING") return;
    const route = routesRef.current.find((item) => item.id === selectedRef.current) ?? routesRef.current[0];
    if (!route) return;
    const event = monitorRef.current.ingest(
      fix,
      route.geometry,
      forceScore ?? hexScoreAt({ lat: fix.lat, lng: fix.lng }, heatRef.current),
    );
    setTrail((items) => [...items, [fix.lng, fix.lat] as LngLat].slice(-200));
    if (event.type !== "ignored") setDeviationM(event.deviationM);
    if (event.type === "off_route" || (event.type === "check_in" && event.reason === "deviation")) {
      setDeviationTrail((items) => [...items, [fix.lng, fix.lat] as LngLat].slice(-120));
    }
    if (event.type === "check_in") {
      checkFired.current = false;
      monitorRef.current.setPhase("CHECK_IN");
      setPhase("CHECK_IN");
      setCheckLeft(45);
      const locale = settingsRef.current.locale;
      const note = event.reason === "interval" ? t(locale, "timedCheck") : event.reason === "immobility" ? t(locale, "still") : t(locale, "offRoute");
      setStatus(note);
      postAideRef.current("check_in", note);
    }
  }, []);

  const escalate = useCallback(async (covert: boolean, reason: string) => {
    const current = phaseRef.current;
    if (escalating.current) return;
    if (current === "ESCALATED" || current === "COVERT_ESCALATED") return;
    const liveToken = tokenRef.current;
    const here = positionRef.current;
    if (!liveToken || !here) {
      setStatus("Start a walk before escalating.");
      return;
    }
    escalating.current = true;
    const started = Date.now();
    try {
      const response = await fetch("/api/agent/escalate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          token: liveToken,
          corridorId,
          covertDuress: covert,
          reason,
          lat: here.lat,
          lng: here.lng,
          accuracyM: 8,
          batteryPct: batteryRef.current,
          guardianNumbers: guardianPhones(settingsRef.current.guardians),
        }),
      });
      const payload = (await response.json()) as OvertView & {
        travelerMessage?: string;
        ok?: boolean;
        latencyMs?: number;
        publicAlarm?: boolean;
      };
      setToolLatencyMs(typeof payload.latencyMs === "number" ? payload.latencyMs : Date.now() - started);
      if (payload.cacheReadInputTokens != null && brief) {
        setBrief({ ...brief, cacheReadInputTokens: payload.cacheReadInputTokens, inputTokens: payload.inputTokens ?? brief.inputTokens, mode: payload.mode === "claude" ? "claude" : brief.mode, model: payload.model || brief.model });
      }
      if (covert || payload.publicAlarm === false) {
        monitorRef.current.setPhase("COVERT_ESCALATED");
        setPhase("COVERT_ESCALATED");
        setPinGate(null);
        setStatus("Journey Paused — You're Safe");
      } else {
        monitorRef.current.setPhase("ESCALATED");
        setPhase("ESCALATED");
        setPinGate(null);
        setOvert({
          situationBrief: payload.situationBrief ?? reason,
          havens: payload.havens ?? [],
          dispatches: payload.dispatches ?? [],
          cad: payload.cad ?? null,
          mode: payload.mode ?? "local-fallback",
          model: payload.model ?? "deterministic",
          latencyMs: payload.latencyMs ?? Date.now() - started,
          cacheReadInputTokens: payload.cacheReadInputTokens ?? 0,
          inputTokens: payload.inputTokens ?? 0,
        });
        setStatus("Guardians notified");
      }
      await broadcastTrip({ type: "escalation", token: liveToken, payload: { covert } });
    } finally {
      escalating.current = false;
    }
  }, [brief, corridorId]);

  const escalateRef = useRef(escalate);
  useEffect(() => { escalateRef.current = escalate; }, [escalate]);

  const load = useCallback(async () => {
    if (phaseRef.current === "MONITORING" || phaseRef.current === "CHECK_IN" || phaseRef.current === "ESCALATED" || phaseRef.current === "COVERT_ESCALATED") return;
    const locale = settingsRef.current.locale;
    setPhase("ROUTING");
    setRoutes([]);
    setStatus(t(locale, "scoring"));
    try {
      const [routeRes, heatRes] = await Promise.all([
        fetch("/api/routes/recommend", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            corridorId,
            riskPreference: settingsRef.current.riskPreference,
            locale,
            prepared: preparedRef.current,
          }),
        }),
        fetch(`/api/heatmap?corridor=${corridorId}`),
      ]);
      if (!routeRes.ok || !heatRes.ok) throw new Error("route");
      const routeJson = (await routeRes.json()) as {
        routes: ScoredRoute[];
        brief: BriefView;
        liveAttempt?: "valhalla" | "osrm" | "offline-corridor";
        corridor: { label: string; origin: LatLng };
      };
      const heatJson = (await heatRes.json()) as HeatResponse;
      if (!Array.isArray(routeJson.routes) || routeJson.routes.length === 0) throw new Error("route");
      setRoutes(routeJson.routes);
      routesRef.current = routeJson.routes;
      setBrief(routeJson.brief);
      setCorridorLabel(routeJson.corridor?.label ?? heatJson.label);
      setHeat(heatJson.heat);
      setHavens(heatJson.havens);
      setOrigin(heatJson.origin);
      setDarkPoint(heatJson.darkPoint);
      const preferFast = settingsRef.current.riskPreference <= 30 && routeJson.routes.some((route) => route.id === "fastest");
      const chosen = preferFast ? "fastest" : "safest";
      selectedRef.current = chosen;
      setSelectedRouteId(chosen);
      const start = routeJson.routes.find((route) => route.id === chosen)?.geometry[0];
      if (start) {
        positionRef.current = { lng: start[0], lat: start[1] };
        setPosition(positionRef.current);
      }
      originRef.current = heatJson.origin;
      setPhase("IDLE");
      const source = routeJson.liveAttempt === "valhalla"
        ? t(locale, "valhalla")
        : routeJson.liveAttempt === "osrm"
          ? t(locale, "osrm")
          : t(locale, "preparedNote");
      setStatus(routeJson.brief.mode === "claude" ? `${source} · Claude` : source);
      postAideRef.current("depart");
    } catch {
      setRoutes([]);
      setPhase("IDLE");
      setStatus(t(locale, "noRoute"));
    }
  }, [corridorId]);

  const refreshHeat = useCallback(async () => {
    const heatRes = await fetch(`/api/heatmap?corridor=${corridorId}`);
    if (!heatRes.ok) return;
    const heatJson = (await heatRes.json()) as HeatResponse;
    setHeat(heatJson.heat);
    setHavens(heatJson.havens);
  }, [corridorId]);

  useEffect(() => {
    const stored = readDeviceSettings();
    setSettings((current) => {
      const next = { ...current, ...stored };
      settingsRef.current = next;
      return next;
    });
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    void load();
  }, [load, loadKey, hydrated]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!demoEnabled()) return;
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "d") {
        event.preventDefault();
        setDemoOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const nav = navigator as Navigator & { connection?: { effectiveType?: string } };
    if (nav.connection?.effectiveType) setSignal(nav.connection.effectiveType);
    const batteryNav = navigator as Navigator & { getBattery?: () => Promise<{ level: number }> };
    if (!batteryNav.getBattery) return;
    void batteryNav.getBattery().then((battery) => setBatteryPct(Math.round(battery.level * 100))).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!token || (phase !== "MONITORING" && phase !== "CHECK_IN" && phase !== "ESCALATED" && phase !== "COVERT_ESCALATED")) return;
    const send = () => {
      const here = positionRef.current;
      const live = tokenRef.current;
      if (!here || !live) return;
      void fetch("/api/journey/heartbeat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          token: live,
          lat: here.lat,
          lng: here.lng,
          accuracyM: 8,
          batteryPct: batteryRef.current,
          signal: signalRef.current,
          deviationM: deviationRef.current,
          phase: phaseRef.current,
        }),
      })
        .then((response) => response.json())
        .then((payload: { escalated?: boolean; publicAlarm?: boolean; escalation?: OvertView }) => {
          void broadcastTrip({ type: "heartbeat", token: live, payload });
          if (payload.escalated && payload.publicAlarm && phaseRef.current === "MONITORING") {
            monitorRef.current.setPhase("ESCALATED");
            setPhase("ESCALATED");
            if (payload.escalation) setOvert(payload.escalation);
          }
        })
        .catch(() => undefined);
    };
    send();
    const id = window.setInterval(send, 15000);
    return () => window.clearInterval(id);
  }, [token, phase]);

  useEffect(() => {
    if (phase !== "CHECK_IN") return;
    checkFired.current = false;
    setCheckLeft(45);
    const id = window.setInterval(() => setCheckLeft((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(id);
  }, [phase]);

  useEffect(() => {
    if (phase === "CHECK_IN" && checkLeft <= 0 && !checkFired.current) {
      checkFired.current = true;
      void escalateRef.current(false, "Check-in timer ran out.");
    }
  }, [checkLeft, phase]);

  useEffect(() => {
    if (!pinGate) return;
    setPinLeft(10);
    const id = window.setInterval(() => {
      setPinLeft((value) => {
        if (value <= 1) {
          const purpose = pinGateRef.current;
          setPinGate(null);
          if (purpose === "arm") void escalateRef.current(false, "Hold to Arm was not cancelled.");
          return 0;
        }
        return value - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [pinGate]);

  useEffect(() => {
    if (phase !== "MONITORING" || simOn) return;
    if (!navigator.geolocation) return;
    const watch = navigator.geolocation.watchPosition(
      (pos) => {
        const here = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        const start = originRef.current;
        if (start) {
          const away = distance(point([start.lng, start.lat]), point([here.lng, here.lat]), { units: "meters" });
          if (away > 1500) {
            setGpsNote("Phone is outside this corridor.");
            return;
          }
        }
        setGpsNote("Live GPS");
        applyFix({ ...here, accuracyM: pos.coords.accuracy, timestampMs: pos.timestamp });
      },
      () => setGpsNote("GPS unavailable"),
      { enableHighAccuracy: true, maximumAge: 5000 },
    );
    return () => navigator.geolocation.clearWatch(watch);
  }, [phase, simOn, applyFix]);

  const stopSim = useCallback(() => {
    if (simTimer.current != null) window.clearInterval(simTimer.current);
    simTimer.current = null;
    setSimOn(false);
  }, []);

  const startWalk = useCallback(async (id?: "safest" | "fastest") => {
    const routeId = id ?? selectedRef.current;
    const route = routesRef.current.find((item) => item.id === routeId) ?? routesRef.current[0];
    if (!route) return;
    setSelectedRouteId(route.id);
    const response = await fetch("/api/journey/start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        corridorId,
        routeId: route.id,
        geometry: route.geometry,
        callbackNumber: settingsRef.current.callbackNumber,
        guardianContacts: settingsRef.current.guardians,
      }),
    });
    const payload = (await response.json()) as { token?: string };
    if (!payload.token) {
      setStatus("Could not start the walk.");
      return;
    }
    setToken(payload.token);
    tokenRef.current = payload.token;
    const start = route.geometry[0];
    if (start) {
      setPosition({ lng: start[0], lat: start[1] });
      setTrail([[start[0], start[1]]]);
    }
    setDeviationTrail([]);
    setDeviationM(0);
    setOvert(null);
    monitorRef.current.setPhase("MONITORING");
    setPhase("MONITORING");
    setStatus("Walk in progress");
    postAideRef.current("walking");
    setGpsNote("Ready for GPS or a simulated walk");
  }, [corridorId]);

  const endWalk = useCallback(async () => {
    stopSim();
    const live = tokenRef.current;
    if (live) {
      await fetch("/api/journey/end", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: live }),
      });
      await broadcastTrip({ type: "ended", token: live, payload: { revoked: true } });
    }
    monitorRef.current.setPhase("IDLE");
    setPhase("IDLE");
    setToken(null);
    setTrail([]);
    setDeviationTrail([]);
    setPinGate(null);
    setOvert(null);
    setStatus("Trip ended. Live link revoked.");
  }, [stopSim]);

  const acceptPin = useCallback((pin: string) => {
    const current = settingsRef.current;
    if (pin === current.duressPin) {
      setPinGate(null);
      setPinBuffer("");
      void escalateRef.current(true, "Duress PIN entered.");
      return;
    }
    if (pin !== current.safetyPin) {
      setPinError("Code not recognized.");
      setPinBuffer("");
      return;
    }
    setPinError("");
    setPinBuffer("");
    setPinGate(null);
    checkFired.current = true;
    const clearing = phaseRef.current === "ESCALATED" || phaseRef.current === "COVERT_ESCALATED";
    const live = tokenRef.current;
    if (clearing && live) {
      void fetch("/api/journey/cancel", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: live }),
      });
    }
    monitorRef.current.setPhase("MONITORING");
    setPhase("MONITORING");
    setStatus(clearing ? "Alert cleared. Walk continues." : "Check-in cleared");
  }, []);

  const pressPin = useCallback((key: string) => {
    if (key === "clear") {
      setPinBuffer("");
      return;
    }
    setPinBuffer((value) => {
      const next = (value + key).slice(0, 4);
      if (next.length === 4) window.setTimeout(() => acceptPin(next), 0);
      return next;
    });
  }, [acceptPin]);

  const startSim = useCallback(() => {
    const route = routesRef.current.find((item) => item.id === selectedRef.current) ?? routesRef.current[0];
    if (!route) return;
    if (phaseRef.current === "IDLE" || phaseRef.current === "ROUTING") {
      void startWalk(route.id).then(() => {
        simCursor.current = 0;
        if (simTimer.current != null) window.clearInterval(simTimer.current);
        setSimOn(true);
        simTimer.current = window.setInterval(() => {
          const active = routesRef.current.find((item) => item.id === selectedRef.current);
          if (!active) return;
          const moved = advance(active.geometry, simCursor.current, 18);
          simCursor.current = moved.cursor;
          applyFix({ ...moved.point, accuracyM: 8, timestampMs: Date.now() });
          if (moved.done && simTimer.current != null) {
            window.clearInterval(simTimer.current);
            simTimer.current = null;
            setSimOn(false);
          }
        }, 1000);
      });
      return;
    }
    if (simTimer.current != null) window.clearInterval(simTimer.current);
    setSimOn(true);
    simTimer.current = window.setInterval(() => {
      const active = routesRef.current.find((item) => item.id === selectedRef.current);
      if (!active) return;
      const moved = advance(active.geometry, simCursor.current, 18);
      simCursor.current = moved.cursor;
      applyFix({ ...moved.point, accuracyM: 8, timestampMs: Date.now() });
    }, 1000);
  }, [applyFix, startWalk]);

  const ensureWalk = useCallback(async () => {
    if (tokenRef.current) return;
    await startWalk("safest");
  }, [startWalk]);

  const injectDeviation = useCallback(() => {
    void ensureWalk().then(() => {
      const anchor = darkRef.current ?? originRef.current;
      if (!anchor) return;
      const shifted = destinationPoint(anchor, 90, 120);
      const now = Date.now();
      monitorRef.current.setPhase("MONITORING");
      setPhase("MONITORING");
      for (let index = 0; index < 3; index += 1) {
        applyFix({ ...shifted, accuracyM: 8, timestampMs: now + index * 1000 });
      }
    });
  }, [applyFix, ensureWalk]);

  const injectImmobility = useCallback(() => {
    void ensureWalk().then(() => {
      const anchor = darkRef.current ?? originRef.current;
      if (!anchor) return;
      const fix = { ...anchor, accuracyM: 8, timestampMs: Date.now() };
      monitorRef.current.setPhase("MONITORING");
      setPhase("MONITORING");
      monitorRef.current.armImmobility(fix);
      applyFix(fix, 20);
    });
  }, [applyFix, ensureWalk]);

  const injectBattery = useCallback(() => {
    void ensureWalk().then(() => {
      setBatteryPct(8);
      batteryRef.current = 8;
      const here = positionRef.current;
      const live = tokenRef.current;
      if (!here || !live) return;
      void fetch("/api/journey/heartbeat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: live, lat: here.lat, lng: here.lng, accuracyM: 8, batteryPct: 8, signal: signalRef.current, deviationM: deviationRef.current }),
      })
        .then((response) => response.json())
        .then((payload: { escalation?: OvertView; escalated?: boolean }) => {
          if (payload.escalated) {
            monitorRef.current.setPhase("ESCALATED");
            setPhase("ESCALATED");
            if (payload.escalation) {
              setOvert(payload.escalation);
              setToolLatencyMs(payload.escalation.latencyMs);
            }
          }
        });
    });
  }, [ensureWalk]);

  const injectPhrase = useCallback(() => {
    const phrase = settingsRef.current.covertPhrase;
    void fetch("/api/voice/classify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ transcript: phrase, covertPhrase: phrase }),
    })
      .then((response) => response.json())
      .then((payload: { recommendedAction?: string; mode?: string; model?: string; cacheReadInputTokens?: number; inputTokens?: number }) => {
        setBrief((current) => current ? { ...current, mode: payload.mode === "claude" ? "claude" : current.mode, model: payload.model || current.model, cacheReadInputTokens: payload.cacheReadInputTokens ?? current.cacheReadInputTokens, inputTokens: payload.inputTokens ?? current.inputTokens } : current);
        if (payload.recommendedAction === "covert_escalate" || payload.recommendedAction === "overt_escalate") {
          void ensureWalk().then(() => escalateRef.current(payload.recommendedAction === "covert_escalate", "Covert voice phrase."));
        }
      });
  }, [ensureWalk]);

  const openGuardian = useCallback(() => {
    void ensureWalk().then(() => {
      const live = tokenRef.current;
      if (live) window.open(`/track/${live}`, "_blank", "noopener");
    });
  }, [ensureWalk]);

  useEffect(() => {
    if (voiceStatus === "off" || voiceStatus === "error") return;
    const id = window.setInterval(() => {
      const transcript = voiceRef.current?.rollingTranscript() ?? "";
      if (!transcript || transcript === lastVoice.current) return;
      lastVoice.current = transcript;
      const match = matchTranscript(transcript, settingsRef.current.covertPhrase);
      if (match.recommendedAction === "covert_escalate") void escalateRef.current(true, "Covert voice phrase.");
      if (match.recommendedAction === "overt_escalate") void escalateRef.current(false, "Explicit voice SOS.");
      if (match.recommendedAction === "offer_check_in" && phaseRef.current === "MONITORING") {
        monitorRef.current.setPhase("CHECK_IN");
        setPhase("CHECK_IN");
        setStatus(t(settingsRef.current.locale, "checkIn"));
      }
    }, 4000);
    return () => window.clearInterval(id);
  }, [voiceStatus]);

  useEffect(() => () => {
    if (simTimer.current != null) window.clearInterval(simTimer.current);
    voiceRef.current?.stop();
  }, []);

  const value = useMemo<SayaaValue>(() => ({
    corridorId,
    corridorLabel,
    phase,
    routes,
    brief,
    heat,
    havens,
    showHeat,
    selectedRouteId,
    position,
    trail,
    deviationTrail,
    deviationM,
    batteryPct,
    signal,
    gpsNote,
    token,
    checkLeft,
    pinGate,
    pinLeft,
    pinBuffer,
    pinError,
    voiceStatus,
    settings,
    overt,
    selectedHaven,
    demoOpen,
    reportOpen,
    settingsOpen,
    howOpen,
    fakeCall,
    simOn,
    status,
    preparedOnly,
    aide,
    toolLatencyMs,
    requestAide: postAide,
    setCorridor: (id) => {
      if (phaseRef.current !== "IDLE" && phaseRef.current !== "ROUTING") return;
      setCorridorId(id);
    },
    setShowHeat,
    selectRoute: (id) => setSelectedRouteId(id),
    startWalk,
    endWalk,
    armHold: () => setPinGate("arm"),
    openSafePin: () => setPinGate(phaseRef.current === "COVERT_ESCALATED" ? "resume" : "safe"),
    needHelp: () => void escalateRef.current(false, "Traveler pressed Need Help Now."),
    pressPin,
    updateSettings: (patch) => setSettings((current) => {
      const next = { ...current, ...patch };
      settingsRef.current = next;
      writeDeviceSettings(next);
      return next;
    }),
    setSelectedHaven,
    setReportOpen,
    setSettingsOpen,
    setHowOpen,
    setFakeCall,
    setDemoOpen,
    toggleVoice: () => {
      if (voiceRef.current && voiceStatus !== "off") {
        voiceRef.current.stop();
        voiceRef.current = null;
        setVoiceStatus("off");
        return;
      }
      const guard = new VoiceGuard(setVoiceStatus);
      voiceRef.current = guard;
      void guard.start();
    },
    reload: () => setLoadKey((value) => value + 1),
    refreshHeat,
    usePreparedCorridor: (on) => {
      preparedRef.current = on;
      setPreparedOnly(on);
      setLoadKey((value) => value + 1);
    },
    startSim,
    injectDeviation,
    injectImmobility,
    injectBattery,
    injectPhrase,
    injectDuress: () => {
      void ensureWalk().then(() => {
        setPinGate("arm");
        window.setTimeout(() => acceptPin(settingsRef.current.duressPin), 0);
      });
    },
    openGuardian,
  }), [
    corridorId, corridorLabel, phase, routes, brief, heat, havens, showHeat, selectedRouteId, position, trail,
    deviationTrail, deviationM, batteryPct, signal, gpsNote, token, checkLeft, pinGate, pinLeft, pinBuffer, pinError,
    voiceStatus, settings, overt, selectedHaven, demoOpen, reportOpen, settingsOpen, howOpen, fakeCall, simOn, status, aide, postAide,
    toolLatencyMs, startWalk, endWalk, pressPin, refreshHeat, startSim, injectDeviation, injectImmobility, injectBattery, injectPhrase,
    ensureWalk, acceptPin, openGuardian,
  ]);

  return <SayaaContext.Provider value={value}>{children}</SayaaContext.Provider>;
}

export function useSayaa(): SayaaValue {
  const value = useContext(SayaaContext);
  if (!value) throw new Error("SayaaProvider is missing");
  return value;
}
